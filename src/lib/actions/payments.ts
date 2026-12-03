"use server";

import { db } from "@/db";
import {
  brandVoiceModels,
  businessAnnouncementAcquisitions,
  businesses,
  payments,
  platformAnnouncementProducts,
  users,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { tbank } from "@/lib/payments/tbank";
import { getPlanBySlug, getTtsTokenPackById } from "@/lib/payments/plans";
import { getAuthUser } from "@/lib/auth/get-user";
import { sendEmail } from "@/lib/email";
import { autoRenewOffTemplate, autoRenewOnTemplate, subscriptionActivatedTemplate } from "@/lib/emails/templates";
import { activationDates, canPayNow, parseCheckoutMode, usageWindowEnd, type BillingInterval } from "@/lib/payments/checkout";
import { getLivePlanPricing } from "@/lib/payments/plans-server";
import { formatPriceRub } from "@/lib/pricing";
import { validateBusinessLegalData } from "@/lib/validation/business";

const BRAND_VOICE_TIERS = {
  starter: {
    setupKopeks: 2_500_000,
    monthlyKopeks: 390_000,
    monthlyChars: 10_000,
    overageKopeksPer1000: 9_000,
    label: "Старт",
  },
  business: {
    setupKopeks: 3_500_000,
    monthlyKopeks: 790_000,
    monthlyChars: 50_000,
    overageKopeksPer1000: 7_000,
    label: "Бизнес",
  },
  enterprise: {
    setupKopeks: 6_000_000,
    monthlyKopeks: 1_490_000,
    monthlyChars: 250_000,
    overageKopeksPer1000: 5_000,
    label: "Корпоратив",
  },
} as const;

type BrandVoiceTier = keyof typeof BRAND_VOICE_TIERS;

/**
 * Starts a subscription on the T-Bank payment page.
 * - mode "trial":   1 ₽ card check, 7 days free, then automatic charging
 * - mode "pay_now": full plan price today, no trial
 * Both save the card for renewals. The webhook activates the subscription.
 */
export async function startFreeTrial(
  businessId: string,
  planSlug: string,
  interval: BillingInterval = "monthly",
  mode: "trial" | "pay_now" = "trial",
): Promise<CheckoutResult> {
  try {
    const plan = getPlanBySlug(planSlug);
    if (!plan) return { success: false, error: "Тариф не найден" };

    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
      with: { 
        user: true,
        licenses: {
          orderBy: (l, { desc }) => [desc(l.issuedAt)],
          limit: 1,
        }
      },
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    // Strict Legal Compliance Check: Must have a signed agreement (license)
    const latestLicense = business.licenses?.[0];
    const isAgreementSigned = latestLicense?.documentStatus === "READY" || !!latestLicense?.pdfUrl;

    if (!isAgreementSigned) {
      return { 
        success: false, 
        error: "Для активации подписки необходимо сначала подписать Лицензионный договор в разделе 'Договор'" 
      };
    }

    if (business.userId !== user.id) {
      return { success: false, error: "Отказано в доступе: вы не являетесь владельцем" };
    }

    // Active without a saved card (a gift, or the card was removed): nothing
    // would ever bill a new plan, so the change goes through payment. No trial:
    // the client already has access. A payment during a gift starts after it.
    if (business.subscriptionStatus === "ACTIVE" && !business.rebillId) {
      mode = "pay_now";
    } else if (business.subscriptionStatus === "ACTIVE") {
      // If the user is already active, we just update their plan choice.
      // Card verification is already done (rebillId exists).
      // The new price will be charged at the next billing cycle by the cron.
      await db.update(businesses)
        .set({
          currentPlanSlug: planSlug,
          billingInterval: interval,
          updatedAt: new Date(),
        })
        .where(eq(businesses.id, businessId));

      return { 
        success: true, 
        message: "Тариф успешно изменен. Новые лимиты доступны сразу, оплата обновится при следующем продлении." 
      };
    }

    const legalValidation = validateBusinessLegalData(
      {
        inn: business.inn,
        legalName: business.legalName,
        address: business.address,
      },
      { requireAll: true }
    );

    if (!legalValidation.isValid) {
      return {
        success: false,
        error: `${legalValidation.error || "Перед покупкой заполните обязательные реквизиты компании"}. Перейдите в /dashboard/setup`,
      };
    }

    // Checking if TBANK API keys exist
    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      console.error("Missing T-Bank credentials in environment.");
      return { success: false, error: "Платежный шлюз не настроен (Отсутствуют ключи T-Bank)" };
    }

    const amount = mode === "pay_now" ? await planPriceKopecks(planSlug, interval) : CARD_CHECK_KOPECKS;
    const result = await createSubscriptionPaymentPage({
      businessId,
      userId: business.userId,
      email: business.user?.email,
      planSlug,
      planName: plan.name,
      interval,
      mode,
      amount,
    });
    return result;
  } catch (error: unknown) {
    console.error("Payment action error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

const CARD_CHECK_KOPECKS = 100; // 1 ₽, refunded by T-Bank

/** paymentUrl: send the client to T-Bank; otherwise the change is already done. */
export type CheckoutResult =
  | { success: true; paymentUrl?: string; paidUntil?: string; message?: string }
  | { success: false; error: string };

async function planPriceKopecks(planSlug: string, interval: BillingInterval): Promise<number> {
  const live = (await getLivePlanPricing())[planSlug];
  const plan = getPlanBySlug(planSlug);
  const pricing = live ?? (plan ? { monthlyPrice: plan.monthlyPrice, yearlyPrice: plan.yearlyPrice } : null);
  if (!pricing) throw new Error("Тариф не найден");
  return interval === "yearly" ? pricing.yearlyPrice : pricing.monthlyPrice;
}

function periodLabel(interval: BillingInterval) {
  return interval === "yearly" ? "год" : "месяц";
}

/** Creates a T-Bank payment page for a subscription and records the pending payment. */
async function createSubscriptionPaymentPage(input: {
  businessId: string;
  userId: string;
  email: string | null | undefined;
  planSlug: string;
  planName: string;
  interval: BillingInterval;
  mode: "trial" | "pay_now";
  amount: number;
}) {
  // T-Bank requires OrderId <= 36 characters.
  const shortBizId = input.businessId.replace(/-/g, "").substring(0, 10);
  const orderId = `${input.mode === "trial" ? "TRL" : "PAY"}_${shortBizId}_${Date.now()}`;
  const safeCustomerKey = input.userId.replace(/-/g, "").substring(0, 36);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";
  const description =
    input.mode === "trial"
      ? `Верификация карты - ${input.planName}`
      : `Подписка «${input.planName}» — ${periodLabel(input.interval)}`;

  const initResult = await tbank.init({
    Amount: input.amount,
    OrderId: orderId,
    Description: description,
    // Saves the card for renewals (not supported by the DEMO terminal).
    ...(process.env.TBANK_TEST_MODE === "true" ? {} : { Recurrent: "Y" as const }),
    CustomerKey: safeCustomerKey,
    SuccessURL: `${appUrl}/dashboard/subscription/success?orderId=${orderId}`,
    FailURL: `${appUrl}/dashboard/subscription/failure?orderId=${orderId}`,
    NotificationURL: `${appUrl}/api/payments/notification`,
    Receipt: {
      Email: input.email ?? undefined,
      Taxation: "usn_income_outcome",
      Items: [
        {
          Name: description,
          Price: input.amount,
          Quantity: 1,
          Amount: input.amount,
          Tax: "none",
          PaymentMethod: "full_prepayment",
          PaymentObject: "service",
        },
      ],
    },
    DATA: { planSlug: input.planSlug, businessId: input.businessId, interval: input.interval, mode: input.mode },
  });

  if (!initResult.Success) {
    console.error("T-Bank Init Failed:", initResult);
    return { success: false as const, error: initResult.Message || initResult.Details || "Ошибка инициализации платежа" };
  }

  await db.insert(payments).values({
    businessId: input.businessId,
    amount: input.amount,
    status: "NEW",
    orderId,
    tbankPaymentId: initResult.PaymentId,
    paymentType: "subscription",
    metadata: { planSlug: input.planSlug, interval: input.interval, mode: input.mode },
    recurrent: true,
  });

  return { success: true as const, paymentUrl: initResult.PaymentURL };
}

/**
 * Pay for the plan now instead of waiting for the trial to end, or attach a
 * card to an account that has access without one. With a saved card it is
 * charged right here; otherwise the client goes to the T-Bank page.
 */
export async function payNowAction(businessId: string): Promise<CheckoutResult> {
  try {
    const user = await getAuthUser();
    if (!user) return { success: false as const, error: "Авторизация обязательна" };

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
      with: { user: { columns: { email: true } } },
    });
    if (!business || business.userId !== user.id) {
      return { success: false as const, error: "Бизнес не найден" };
    }
    if (!canPayNow(business)) {
      return { success: false as const, error: "Подписка уже оплачена" };
    }

    const planSlug = business.currentPlanSlug;
    const plan = planSlug ? getPlanBySlug(planSlug) : undefined;
    if (!planSlug || !plan) {
      return { success: false as const, error: "Сначала выберите тариф" };
    }
    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false as const, error: "Платёжный шлюз не настроен" };
    }

    const interval: BillingInterval = business.billingInterval === "yearly" ? "yearly" : "monthly";
    const amount = await planPriceKopecks(planSlug, interval);

    if (!business.rebillId) {
      return createSubscriptionPaymentPage({
        businessId,
        userId: business.userId,
        email: business.user?.email,
        planSlug,
        planName: plan.name,
        interval,
        mode: "pay_now",
        amount,
      });
    }

    // Saved card: charge it now (same calls as the billing cron).
    const shortBizId = businessId.replace(/-/g, "").substring(0, 10);
    const orderId = `END_${shortBizId}_${Date.now()}`;
    const description = `Подписка «${plan.name}» — ${periodLabel(interval)}`;
    const initResult = await tbank.init({
      Amount: amount,
      OrderId: orderId,
      Description: description,
      Recurrent: "Y",
      CustomerKey: business.userId.replace(/-/g, "").substring(0, 36),
      Receipt: {
        Email: business.user?.email ?? undefined,
        Taxation: "usn_income_outcome",
        Items: [
          { Name: description, Price: amount, Quantity: 1, Amount: amount, Tax: "none", PaymentMethod: "full_prepayment", PaymentObject: "service" },
        ],
      },
    });
    if (!initResult.Success || !initResult.PaymentId) {
      console.error("[PayNow] Init failed:", initResult);
      return { success: false as const, error: "Не удалось начать оплату. Попробуйте позже." };
    }

    const charge = await tbank.charge({ PaymentId: initResult.PaymentId, RebillId: business.rebillId });
    await db.insert(payments).values({
      businessId,
      amount,
      status: charge.Success ? "CONFIRMED" : "REJECTED",
      tbankPaymentId: initResult.PaymentId,
      orderId,
      paymentType: "subscription",
      recurrent: true,
      rebillId: business.rebillId,
      errorCode: charge.ErrorCode !== "0" ? charge.ErrorCode : null,
      metadata: { planSlug, interval, mode: "end_trial" },
    });

    if (!charge.Success) {
      return { success: false as const, error: "Банк отклонил списание. Проверьте карту или оплатите другой картой." };
    }

    const now = new Date();
    const { trialEndsAt, periodEnd } = activationDates("end_trial", interval, now);
    await db.update(businesses)
      .set({
        trialEndsAt,
        subscriptionExpiresAt: periodEnd,
        cancelAtPeriodEnd: false,
        cardMask: charge.Pan || business.cardMask,
        cardExpiry: charge.ExpDate || business.cardExpiry,
        ttsMonthlyUsed: 0,
        ttsMonthlyPeriodStart: now,
        ttsMonthlyPeriodEnd: usageWindowEnd(now, periodEnd),
        aiMonthlyUsed: 0,
        aiMonthlyPeriodStart: now,
        aiMonthlyPeriodEnd: usageWindowEnd(now, periodEnd),
        updatedAt: now,
      })
      .where(eq(businesses.id, businessId));

    if (business.user?.email) {
      const paidUntil = periodEnd.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
      sendEmail({
        to: business.user.email,
        ...subscriptionActivatedTemplate({ kind: "paid", planName: plan.name, amount: formatPriceRub(amount / 100), paidUntil }),
      }).catch((err) => console.error("[PayNow] Failed to send email:", err));
    }

    return { success: true as const, paidUntil: periodEnd.toISOString() };
  } catch (error: unknown) {
    console.error("Pay now error:", error);
    return { success: false as const, error: "Не удалось провести оплату. Попробуйте позже." };
  }
}

export async function getPaymentStatus(orderId: string) {
  const user = await getAuthUser();
  if (!user) return undefined;

  const payment = await db.query.payments.findFirst({
    where: eq(payments.orderId, orderId),
    with: { business: { columns: { userId: true, trialEndsAt: true, subscriptionExpiresAt: true } } },
  });

  // Ensure the user owns the business associated with this payment
  if (!payment || payment.business.userId !== user.id) return undefined;

  return {
    status: payment.status,
    mode: parseCheckoutMode(payment.metadata?.mode),
    trialEndsAt: payment.business.trialEndsAt?.toISOString() ?? null,
    subscriptionExpiresAt: payment.business.subscriptionExpiresAt?.toISOString() ?? null,
  };
}

export async function cancelSubscription(businessId: string) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    if (business.userId !== user.id) {
      return { success: false, error: "Отказано в доступе: вы не являетесь владельцем" };
    }

    if (business.subscriptionStatus !== "ACTIVE") {
      return { success: false, error: "Нет активной подписки для отмены" };
    }

    await db.update(businesses)
      .set({ cancelAtPeriodEnd: true })
      .where(eq(businesses.id, businessId));

    // Send cancellation confirmation email
    try {
      const owner = await db.query.users.findFirst({ where: eq(users.id, business.userId) });
      if (owner?.email) {
        const expiryFormatted = business.subscriptionExpiresAt
          ? business.subscriptionExpiresAt.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })
          : "конца оплаченного периода";
        await sendEmail({ to: owner.email, ...autoRenewOffTemplate({ accessUntil: expiryFormatted }) });
      }
    } catch (emailError) {
      console.error("[CancelSub] Failed to send email:", emailError);
    }

    return { success: true };
  } catch (error: unknown) {
    console.error("Cancel subscription error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

export async function reactivateSubscription(businessId: string) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    if (business.userId !== user.id) {
      return { success: false, error: "Отказано в доступе: вы не являетесь владельцем" };
    }

    if (business.subscriptionStatus !== "ACTIVE" || !business.cancelAtPeriodEnd) {
      return { success: false, error: "Подписка не ожидает отмены" };
    }

    // Без карты продлить нечем: подписка всё равно завершится в конце периода.
    if (!business.rebillId) {
      return {
        success: false,
        error: "Карта удалена, поэтому подписку нельзя продлить автоматически. После окончания текущего периода оформите подписку заново.",
      };
    }

    await db.update(businesses)
      .set({ cancelAtPeriodEnd: false })
      .where(eq(businesses.id, businessId));

    // Send reactivation confirmation email
    try {
      const owner = await db.query.users.findFirst({ where: eq(users.id, business.userId) });
      if (owner?.email) {
        await sendEmail({ to: owner.email, ...autoRenewOnTemplate() });
      }
    } catch (emailError) {
      console.error("[ReactivateSub] Failed to send email:", emailError);
    }

    return { success: true };
  } catch (error: unknown) {
    console.error("Reactivate subscription error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

export async function removePaymentMethod(businessId: string) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    if (business.userId !== user.id) {
      return { success: false, error: "Отказано в доступе: вы не являетесь владельцем" };
    }

    // If subscription is ACTIVE, schedule cancellation at period end
    // since without a rebillId the cron billing can't charge
    const updateData: Record<string, unknown> = {
      rebillId: null,
      cardMask: null,
      cardExpiry: null,
      updatedAt: new Date(),
    };
    if (business.subscriptionStatus === "ACTIVE") {
      updateData.cancelAtPeriodEnd = true;
    }

    await db.update(businesses)
      .set(updateData)
      .where(eq(businesses.id, businessId));

    return { success: true };
  } catch (error: unknown) {
    console.error("Remove payment method error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

export async function startBrandVoiceSetupPaymentAction(modelId: string, tier: BrandVoiceTier) {
  try {
    const tierConfig = BRAND_VOICE_TIERS[tier];
    if (!tierConfig) {
      return { success: false, error: "Неизвестный тариф Brand Voice" };
    }

    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.userId, user.id),
      with: { user: true },
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    const model = await db.query.brandVoiceModels.findFirst({
      where: and(eq(brandVoiceModels.id, modelId), eq(brandVoiceModels.businessId, business.id)),
      with: { actor: true },
    });

    if (!model) {
      return { success: false, error: "Модель Brand Voice не найдена" };
    }

    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false, error: "Платежный шлюз не настроен" };
    }

    const shortBizId = business.id.replace(/-/g, "").substring(0, 10);
    const orderId = `BVS_${shortBizId}_${Date.now()}`;
    const safeCustomerKey = business.userId.replace(/-/g, "").substring(0, 36);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";

    const initResult = await tbank.init({
      Amount: tierConfig.setupKopeks,
      OrderId: orderId,
      Description: `Brand Voice setup: ${tierConfig.label}`,
      Recurrent: "N",
      CustomerKey: safeCustomerKey,
      SuccessURL: `${appUrl}/dashboard/brand-voice?setup=success`,
      FailURL: `${appUrl}/dashboard/brand-voice?setup=failed`,
      NotificationURL: `${appUrl}/api/payments/notification`,
      Receipt: {
        Email: business.user?.email,
        Taxation: "usn_income_outcome",
        Items: [
          {
            Name: `Brand Voice Setup ${tierConfig.label}`,
            Price: tierConfig.setupKopeks,
            Quantity: 1,
            Amount: tierConfig.setupKopeks,
            Tax: "none",
            PaymentMethod: "full_prepayment",
            PaymentObject: "service",
          },
        ],
      },
      DATA: {
        type: "brand_voice_setup",
        modelId,
        tier,
        monthlyChars: String(tierConfig.monthlyChars),
        businessId: business.id,
      },
    });

    if (!initResult.Success) {
      return {
        success: false,
        error: initResult.Message || initResult.Details || "Ошибка инициализации платежа",
      };
    }

    await db.insert(payments).values({
      businessId: business.id,
      amount: tierConfig.setupKopeks,
      status: "NEW",
      orderId,
      tbankPaymentId: initResult.PaymentId,
      paymentType: "brand_voice_setup",
      metadata: {
        modelId,
        tier,
        monthlyChars: tierConfig.monthlyChars,
      },
      recurrent: false,
    });

    return {
      success: true,
      paymentUrl: initResult.PaymentURL,
    };
  } catch (error: unknown) {
    console.error("Start Brand Voice setup payment error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

export async function purchaseBrandVoiceMonthlyAction(modelId: string) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.userId, user.id),
      with: { user: true },
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    const model = await db.query.brandVoiceModels.findFirst({
      where: and(eq(brandVoiceModels.id, modelId), eq(brandVoiceModels.businessId, business.id)),
    });

    if (!model || !model.subscriptionTier) {
      return { success: false, error: "Модель Brand Voice не настроена для продления" };
    }

    const tier = model.subscriptionTier as BrandVoiceTier;
    const tierConfig = BRAND_VOICE_TIERS[tier];
    if (!tierConfig) {
      return { success: false, error: "Неизвестный тариф модели" };
    }

    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false, error: "Платежный шлюз не настроен" };
    }

    const shortBizId = business.id.replace(/-/g, "").substring(0, 10);
    const orderId = `BVM_${shortBizId}_${Date.now()}`;
    const safeCustomerKey = business.userId.replace(/-/g, "").substring(0, 36);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";

    const initResult = await tbank.init({
      Amount: tierConfig.monthlyKopeks,
      OrderId: orderId,
      Description: `Brand Voice monthly: ${tierConfig.label}`,
      Recurrent: "N",
      CustomerKey: safeCustomerKey,
      SuccessURL: `${appUrl}/dashboard/brand-voice?monthly=success`,
      FailURL: `${appUrl}/dashboard/brand-voice?monthly=failed`,
      NotificationURL: `${appUrl}/api/payments/notification`,
      Receipt: {
        Email: business.user?.email,
        Taxation: "usn_income_outcome",
        Items: [
          {
            Name: `Brand Voice ${tierConfig.label} - месячный лимит`,
            Price: tierConfig.monthlyKopeks,
            Quantity: 1,
            Amount: tierConfig.monthlyKopeks,
            Tax: "none",
            PaymentMethod: "full_prepayment",
            PaymentObject: "service",
          },
        ],
      },
      DATA: {
        type: "brand_voice_monthly",
        modelId,
        tier,
        monthlyChars: String(tierConfig.monthlyChars),
        businessId: business.id,
      },
    });

    if (!initResult.Success) {
      return {
        success: false,
        error: initResult.Message || initResult.Details || "Ошибка инициализации платежа",
      };
    }

    await db.insert(payments).values({
      businessId: business.id,
      amount: tierConfig.monthlyKopeks,
      status: "NEW",
      orderId,
      tbankPaymentId: initResult.PaymentId,
      paymentType: "brand_voice_monthly",
      metadata: {
        modelId,
        tier,
        monthlyChars: tierConfig.monthlyChars,
      },
      recurrent: false,
    });

    return {
      success: true,
      paymentUrl: initResult.PaymentURL,
    };
  } catch (error: unknown) {
    console.error("Purchase Brand Voice monthly error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

/**
 * \u0414\u043e\u043f\u043e\u043b\u043d\u0438\u0442\u0435\u043b\u044c\u043d\u044b\u0435 \u0441\u0438\u043c\u0432\u043e\u043b\u044b Brand Voice \u043f\u043e\u0432\u0435\u0440\u0445 \u043c\u0435\u0441\u044f\u0447\u043d\u043e\u0433\u043e \u043b\u0438\u043c\u0438\u0442\u0430 (\u043e\u0432\u0435\u0440\u0434\u0440\u0430\u0444\u0442).
 * blocksCount \u2014 \u043a\u043e\u043b\u0438\u0447\u0435\u0441\u0442\u0432\u043e \u0431\u043b\u043e\u043a\u043e\u0432 \u043f\u043e 1000 \u0441\u0438\u043c\u0432\u043e\u043b\u043e\u0432.
 */
export async function purchaseBrandVoiceOverageAction(modelId: string, blocksCount: number) {
  try {
    if (!Number.isFinite(blocksCount) || blocksCount < 1 || blocksCount > 1000) {
      return { success: false, error: "\u041d\u0435\u043a\u043e\u0440\u0440\u0435\u043a\u0442\u043d\u043e\u0435 \u043a\u043e\u043b\u0438\u0447\u0435\u0441\u0442\u0432\u043e \u0431\u043b\u043e\u043a\u043e\u0432" };
    }

    const user = await getAuthUser();
    if (!user) return { success: false, error: "\u0410\u0432\u0442\u043e\u0440\u0438\u0437\u0430\u0446\u0438\u044f \u043e\u0431\u044f\u0437\u0430\u0442\u0435\u043b\u044c\u043d\u0430" };

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.userId, user.id),
      with: { user: true },
    });
    if (!business) return { success: false, error: "\u0411\u0438\u0437\u043d\u0435\u0441 \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d" };

    const model = await db.query.brandVoiceModels.findFirst({
      where: and(eq(brandVoiceModels.id, modelId), eq(brandVoiceModels.businessId, business.id)),
    });
    if (!model || !model.subscriptionTier) {
      return { success: false, error: "\u041c\u043e\u0434\u0435\u043b\u044c Brand Voice \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d\u0430" };
    }

    const tier = model.subscriptionTier as BrandVoiceTier;
    const tierConfig = BRAND_VOICE_TIERS[tier];
    if (!tierConfig) return { success: false, error: "\u041d\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043d\u044b\u0439 \u0442\u0430\u0440\u0438\u0444 \u043c\u043e\u0434\u0435\u043b\u0438" };

    const totalKopeks = tierConfig.overageKopeksPer1000 * blocksCount;
    const overageChars = blocksCount * 1_000;

    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false, error: "\u041f\u043b\u0430\u0442\u0435\u0436\u043d\u044b\u0439 \u0448\u043b\u044e\u0437 \u043d\u0435 \u043d\u0430\u0441\u0442\u0440\u043e\u0435\u043d" };
    }

    const shortBizId = business.id.replace(/-/g, "").substring(0, 10);
    const orderId = `BVO_${shortBizId}_${Date.now()}`;
    const safeCustomerKey = business.userId.replace(/-/g, "").substring(0, 36);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";

    const initResult = await tbank.init({
      Amount: totalKopeks,
      OrderId: orderId,
      Description: `Brand Voice \u043e\u0432\u0435\u0440\u0434\u0440\u0430\u0444\u0442: ${overageChars.toLocaleString("ru-RU")} \u0441\u0438\u043c\u0432\u043e\u043b\u043e\u0432`,
      Recurrent: "N",
      CustomerKey: safeCustomerKey,
      SuccessURL: `${appUrl}/dashboard/brand-voice?overage=success`,
      FailURL: `${appUrl}/dashboard/brand-voice?overage=failed`,
      NotificationURL: `${appUrl}/api/payments/notification`,
      Receipt: {
        Email: business.user?.email,
        Taxation: "usn_income_outcome",
        Items: [
          {
            Name: `Brand Voice \u043e\u0432\u0435\u0440\u0434\u0440\u0430\u0444\u0442 ${overageChars.toLocaleString("ru-RU")} \u0441\u0438\u043c.`,
            Price: tierConfig.overageKopeksPer1000,
            Quantity: blocksCount,
            Amount: totalKopeks,
            Tax: "none",
            PaymentMethod: "full_prepayment",
            PaymentObject: "service",
          },
        ],
      },
      DATA: {
        type: "brand_voice_overage",
        modelId,
        overageChars: String(overageChars),
        businessId: business.id,
      },
    });

    if (!initResult.Success) {
      return { success: false, error: initResult.Message || initResult.Details || "\u041e\u0448\u0438\u0431\u043a\u0430 \u0438\u043d\u0438\u0446\u0438\u0430\u043b\u0438\u0437\u0430\u0446\u0438\u0438 \u043f\u043b\u0430\u0442\u0435\u0436\u0430" };
    }

    await db.insert(payments).values({
      businessId: business.id,
      amount: totalKopeks,
      status: "NEW",
      orderId,
      tbankPaymentId: initResult.PaymentId,
      paymentType: "brand_voice_overage",
      metadata: { modelId, overageChars },
      recurrent: false,
    });

    return { success: true, paymentUrl: initResult.PaymentURL };
  } catch (error: unknown) {
    console.error("Purchase Brand Voice overage error:", error);
    return { success: false, error: error instanceof Error ? error.message : "\u0412\u043d\u0443\u0442\u0440\u0435\u043d\u043d\u044f\u044f \u043e\u0448\u0438\u0431\u043a\u0430" };
  }
}

export async function purchaseTtsTokensAction(
  packId: "pack-5" | "pack-10" | "pack-25" | "pack-50"
) {
  try {
    const pack = getTtsTokenPackById(packId);
    if (!pack) {
      return { success: false, error: "Пакет токенов не найден" };
    }

    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.userId, user.id),
      with: { user: true },
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false, error: "Платежный шлюз не настроен" };
    }

    const shortBizId = business.id.replace(/-/g, "").substring(0, 10);
    const orderId = `TOK_${shortBizId}_${Date.now()}`;
    const safeCustomerKey = business.userId.replace(/-/g, "").substring(0, 36);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";

    const initResult = await tbank.init({
      Amount: pack.price,
      OrderId: orderId,
      Description: `Пакет TTS: ${pack.label}`,
      Recurrent: "N",
      CustomerKey: safeCustomerKey,
      SuccessURL: `${appUrl}/dashboard/announcements?tokens=success`,
      FailURL: `${appUrl}/dashboard/announcements?tokens=failed`,
      NotificationURL: `${appUrl}/api/payments/notification`,
      Receipt: {
        Email: business.user?.email,
        Taxation: "usn_income_outcome",
        Items: [
          {
            Name: `Пакет TTS ${pack.label}`,
            Price: pack.price,
            Quantity: 1,
            Amount: pack.price,
            Tax: "none",
            PaymentMethod: "full_prepayment",
            PaymentObject: "service",
          },
        ],
      },
      DATA: {
        type: "token_pack",
        packId: pack.id,
        businessId: business.id,
      },
    });

    if (!initResult.Success) {
      return {
        success: false,
        error: initResult.Message || initResult.Details || "Ошибка инициализации платежа",
      };
    }

    await db.insert(payments).values({
      businessId: business.id,
      amount: pack.price,
      status: "NEW",
      orderId,
      tbankPaymentId: initResult.PaymentId,
      paymentType: "token_pack",
      metadata: {
        packId: pack.id,
      },
      recurrent: false,
    });

    return {
      success: true,
      paymentUrl: initResult.PaymentURL,
    };
  } catch (error: unknown) {
    console.error("Purchase TTS tokens error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}

export async function purchasePlatformAnnouncementAction(platformAnnouncementId: string) {
  try {
    const user = await getAuthUser();

    if (!user) {
      return { success: false, error: "Авторизация обязательна" };
    }

    const business = await db.query.businesses.findFirst({
      where: eq(businesses.userId, user.id),
      with: { user: true },
    });

    if (!business) {
      return { success: false, error: "Бизнес не найден" };
    }

    const product = await db.query.platformAnnouncementProducts.findFirst({
      where: eq(platformAnnouncementProducts.id, platformAnnouncementId),
      with: { track: true },
    });

    if (!product || !product.isPublished) {
      return { success: false, error: "Анонс недоступен" };
    }

    if (product.accessModel !== "PAID") {
      return { success: false, error: "Этот анонс доступен бесплатно" };
    }

    const existingAcquisition = await db.query.businessAnnouncementAcquisitions.findFirst({
      where: and(
        eq(businessAnnouncementAcquisitions.businessId, business.id),
        eq(businessAnnouncementAcquisitions.platformAnnouncementId, platformAnnouncementId)
      ),
      columns: { id: true },
    });

    if (existingAcquisition) {
      return { success: false, error: "Этот анонс уже есть в вашей библиотеке" };
    }

    if (!process.env.TBANK_TERMINAL_KEY || !process.env.TBANK_PASSWORD) {
      return { success: false, error: "Платежный шлюз не настроен" };
    }

    const shortBizId = business.id.replace(/-/g, "").substring(0, 10);
    const orderId = `ANN_${shortBizId}_${Date.now()}`;
    const safeCustomerKey = business.userId.replace(/-/g, "").substring(0, 36);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru";

    const initResult = await tbank.init({
      Amount: product.priceKopeks,
      OrderId: orderId,
      Description: `Готовый анонс: ${product.track.title}`,
      Recurrent: "N",
      CustomerKey: safeCustomerKey,
      SuccessURL: `${appUrl}/dashboard/announcements?announcement=success`,
      FailURL: `${appUrl}/dashboard/announcements?announcement=failed`,
      NotificationURL: `${appUrl}/api/payments/notification`,
      Receipt: {
        Email: business.user?.email,
        Taxation: "usn_income_outcome",
        Items: [
          {
            Name: `Готовый анонс ${product.track.title}`,
            Price: product.priceKopeks,
            Quantity: 1,
            Amount: product.priceKopeks,
            Tax: "none",
            PaymentMethod: "full_prepayment",
            PaymentObject: "service",
          },
        ],
      },
      DATA: {
        type: "announcement_purchase",
        platformAnnouncementId,
        businessId: business.id,
      },
    });

    if (!initResult.Success) {
      return {
        success: false,
        error: initResult.Message || initResult.Details || "Ошибка инициализации платежа",
      };
    }

    await db.insert(payments).values({
      businessId: business.id,
      amount: product.priceKopeks,
      status: "NEW",
      orderId,
      tbankPaymentId: initResult.PaymentId,
      paymentType: "announcement_purchase",
      metadata: {
        platformAnnouncementId,
      },
      recurrent: false,
    });

    return {
      success: true,
      paymentUrl: initResult.PaymentURL,
    };
  } catch (error: unknown) {
    console.error("Purchase platform announcement error:", error);
    const message = error instanceof Error ? error.message : "Внутренняя ошибка сервера";
    return { success: false, error: message };
  }
}
