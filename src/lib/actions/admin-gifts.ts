"use server";

/**
 * Подарочный доступ (розыгрыши, партнёрства): администратор открывает тариф
 * без оплаты на N месяцев. Карта не привязывается, поэтому ничего не
 * списывается; по окончании срока подписку завершает cron биллинга.
 */
import { db } from "@/db";
import { businesses } from "@/db/schema";
import { getSessionUser } from "@/lib/auth/get-user";
import { sendEmail } from "@/lib/email";
import { giftGrantedTemplate } from "@/lib/emails/templates";
import { GIFT_MAX_MONTHS, giftPeriod, isGifted, isPayingSubscriber, usageWindowEnd } from "@/lib/payments/checkout";
import { getPlanBySlug } from "@/lib/payments/plans";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";

export interface GrantGiftInput {
  businessId: string;
  planSlug: string;
  months: number;
  note?: string;
}

type ActionResult = { success: true; giftedUntil: string } | { success: false; error: string };

async function isAdmin() {
  const user = await getSessionUser();
  return user?.role === "ADMIN";
}

const formatRuDate = (d: Date) =>
  d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" });

export async function grantGiftAction(input: GrantGiftInput): Promise<ActionResult> {
  try {
    if (!(await isAdmin())) return { success: false, error: "Недостаточно прав" };

    const plan = getPlanBySlug(input.planSlug);
    if (!plan) return { success: false, error: "Тариф не найден" };
    if (!Number.isInteger(input.months) || input.months < 1 || input.months > GIFT_MAX_MONTHS) {
      return { success: false, error: `Срок: от 1 до ${GIFT_MAX_MONTHS} месяцев` };
    }
    const note = input.note?.trim().slice(0, 200) || null;

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, input.businessId),
      with: {
        user: { columns: { email: true } },
        licenses: { orderBy: (l, { desc }) => [desc(l.issuedAt)], limit: 1 },
      },
    });
    if (!business) return { success: false, error: "Бизнес не найден" };

    if (isPayingSubscriber(business)) {
      return { success: false, error: "У клиента платная подписка с картой. Подарок выдаётся только без активной оплаты." };
    }

    // Как и при оплате: доступ только после подписанного договора.
    const license = business.licenses?.[0];
    if (!(license?.documentStatus === "READY" || license?.pdfUrl)) {
      return { success: false, error: "Клиент ещё не подписал лицензионный договор. Попросите его заполнить раздел «Договор»." };
    }

    const now = new Date();
    const { giftedUntil, extendsCurrent } = giftPeriod(business, input.months, now);

    // Счётчики TTS/ИИ обнуляем только при новом доступе, не при продлении.
    const counters = extendsCurrent
      ? {}
      : {
          ttsMonthlyUsed: 0,
          ttsMonthlyPeriodStart: now,
          ttsMonthlyPeriodEnd: usageWindowEnd(now, giftedUntil),
          aiMonthlyUsed: 0,
          aiMonthlyPeriodStart: now,
          aiMonthlyPeriodEnd: usageWindowEnd(now, giftedUntil),
        };

    // rebillId IS NULL в условии: если клиент только что оплатил с картой, не трогаем.
    const updated = await db.update(businesses)
      .set({
        subscriptionStatus: "ACTIVE",
        currentPlanSlug: plan.slug,
        billingInterval: "monthly",
        subscriptionExpiresAt: giftedUntil,
        giftedUntil,
        giftNote: note ?? business.giftNote,
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
        ...counters,
        updatedAt: now,
      })
      .where(and(eq(businesses.id, business.id), isNull(businesses.rebillId)))
      .returning({ id: businesses.id });
    if (updated.length === 0) {
      return { success: false, error: "Клиент только что оформил платную подписку. Обновите страницу." };
    }

    console.log(
      `[Gift] ${plan.slug} until ${giftedUntil.toISOString()} for business ${business.id}` +
        `${extendsCurrent ? " (extended)" : ""}${note ? `: ${note}` : ""}`,
    );

    if (business.user?.email) {
      sendEmail({
        to: business.user.email,
        ...giftGrantedTemplate({ planName: plan.name, giftedUntil: formatRuDate(giftedUntil), extended: extendsCurrent }),
      }).catch((err) => console.error("[Gift] Failed to send email:", err));
    }

    revalidatePath("/admin/clients");
    return { success: true, giftedUntil: giftedUntil.toISOString() };
  } catch (error: unknown) {
    console.error("[Gift] Grant error:", error);
    return { success: false, error: "Не удалось выдать подарок. Попробуйте позже." };
  }
}

/** Ends a gift now (e.g. given to the wrong client). Data and licence are kept. */
export async function revokeGiftAction(businessId: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!(await isAdmin())) return { success: false, error: "Недостаточно прав" };

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
      columns: { id: true, subscriptionStatus: true, giftedUntil: true, rebillId: true },
    });
    if (!business || !isGifted(business)) {
      return { success: false, error: "У клиента нет действующего подарка" };
    }

    const now = new Date();
    await db.update(businesses)
      .set({ subscriptionStatus: "EXPIRED", subscriptionExpiresAt: now, giftedUntil: now, updatedAt: now })
      .where(and(eq(businesses.id, businessId), isNull(businesses.rebillId)));

    console.log(`[Gift] Revoked for business ${businessId}`);
    revalidatePath("/admin/clients");
    return { success: true };
  } catch (error: unknown) {
    console.error("[Gift] Revoke error:", error);
    return { success: false, error: "Не удалось отозвать подарок" };
  }
}
