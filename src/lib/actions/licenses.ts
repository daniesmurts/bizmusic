"use server";

import { db } from "@/db";
import { businesses, licenses, users, locations } from "@/db/schema";
import { eq, desc, inArray, and } from "drizzle-orm";
import {
  buildLicenseBundle,
  generateLicenseForBusiness,
  markLicenseFailed,
  regenerateLicenseDocument,
  uploadLicensePdf,
} from "@/lib/license-documents";
import { syncUserAndLegalAcceptance } from "@/lib/legal-acceptance";
import { revalidatePath } from "next/cache";
import { getAuthUser, getSessionUser } from "@/lib/auth/get-user";

async function getSignedInActor() {
  const user = await getSessionUser();
  return user ? { id: user.id, isAdmin: user.role === "ADMIN" } : null;
}

/** Admin only: create a licence from the business's saved details. */
export async function generateLicenseAction(businessId: string) {
  const actor = await getSignedInActor();
  if (!actor?.isAdmin) {
    return { success: false as const, error: "Недостаточно прав" };
  }

  const result = await generateLicenseForBusiness(businessId);
  if (result.success) {
    revalidatePath("/admin/clients");
    revalidatePath("/admin/logs");
  }
  return result;
}

/**
 * Rebuild the PDF of a licence whose generation failed. Allowed for the
 * business owner and admins. Never changes the subscription: access is only
 * granted by a confirmed payment.
 */
export async function retryLicenseGenerationAction(licenseId: string) {
  const actor = await getSignedInActor();
  if (!actor) {
    return { success: false as const, error: "Авторизация обязательна" };
  }

  const license = await db.query.licenses.findFirst({
    where: eq(licenses.id, licenseId),
    columns: { id: true },
    with: { business: { columns: { userId: true } } },
  });
  if (!license || (!actor.isAdmin && license.business.userId !== actor.id)) {
    return { success: false as const, error: "Лицензия не найдена" };
  }

  const result = await regenerateLicenseDocument(licenseId);
  if (!result.success) {
    // The technical reason is stored on the licence for admins.
    return {
      success: false as const,
      error: actor.isAdmin ? result.error : "Не удалось сформировать документ. Попробуйте позже или напишите в поддержку.",
    };
  }

  revalidatePath("/admin/clients");
  revalidatePath("/admin/logs");
  revalidatePath("/dashboard/contract");
  return result;
}

export async function retryFailedLicensesBatchAction(limit: number = 25) {
  try {
    const actor = await getSignedInActor();
    if (!actor?.isAdmin) {
      return { success: false, error: "Forbidden" };
    }

    const safeLimit = Math.max(1, Math.min(Math.floor(limit), 100));

    const failedLicenses = await db.query.licenses.findMany({
      where: eq(licenses.documentStatus, "FAILED"),
      orderBy: [desc(licenses.issuedAt)],
      limit: safeLimit,
      columns: { id: true },
    });

    let recovered = 0;
    const failed: string[] = [];

    for (const license of failedLicenses) {
      const result = await regenerateLicenseDocument(license.id);
      if (result.success) {
        recovered += 1;
      } else {
        failed.push(license.id);
      }
    }

    revalidatePath("/admin/clients");
    return {
      success: true,
      data: {
        scanned: failedLicenses.length,
        recovered,
        failed,
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Ошибка при пакетной повторной генерации";
    console.error("Batch retry failed licenses error:", error);
    return { success: false, error: message };
  }
}

/**
 * Public licence lookup for the inspector page /verify/[licenseId]. Returns
 * only what that page shows; anyone with the licence ID may see it.
 */
export async function getLicenseByIdAction(id: string) {
  try {
    const license = await db.query.licenses.findFirst({
      where: eq(licenses.id, id),
      columns: { id: true, licenseNumber: true, expiresAt: true, pdfUrl: true },
      with: { business: { columns: { legalName: true, inn: true } } },
    });

    if (!license) {
      return { success: false, error: "Лицензия не найдена" };
    }

    return { success: true, data: license };
  } catch (error: unknown) {
    console.error("Error fetching license:", error);
    return { success: false, error: "Ошибка при получении лицензии" };
  }
}

/**
 * Form-based contract submission: creates/updates business record and generates license PDF
 */
export interface ContractFormData {
  businessType: string;
  businessCategory: string;
  legalName: string;
  inn: string;
  ogrn: string;
  kpp: string;
  regAddress: string;
  phone: string;
  contactPerson: string;
  bankName: string;
  bik: string;
  settlementAccount: string;
  corrAccount: string;
  tradePoints: string[];
  signingName: string;
}

export async function submitContractAction(formData: ContractFormData) {
  let provisionalLicenseId: string | null = null;
  try {
    if (!formData.legalName?.trim() || !formData.inn?.trim() || !formData.regAddress?.trim() || !formData.signingName?.trim()) {
      return {
        success: false,
        error: "Заполните обязательные поля: название компании, ИНН, адрес регистрации и подписант.",
      };
    }

    // Get authenticated user
    const authUser = await getAuthUser();

    if (!authUser) {
      return { success: false, error: "Пользователь не авторизован" };
    }

    const dbUserForEmail = await db.query.users.findFirst({
      where: eq(users.id, authUser.id),
      columns: { email: true },
    });

    await syncUserAndLegalAcceptance({
      userId: authUser.id,
      email: dbUserForEmail?.email || "",
      metadata: {},
      source: "contract_submit",
    });

    const dbUser = await db.query.users.findFirst({ where: eq(users.id, authUser.id) });
    if (!dbUser) {
      return { success: false, error: "Профиль пользователя не найден" };
    }

    // Security Check: prevent hijacking an existing business by INN
    const existingInnBusiness = await db.query.businesses.findFirst({
      where: eq(businesses.inn, formData.inn)
    });

    if (existingInnBusiness && existingInnBusiness.userId !== dbUser.id) {
      return { success: false, error: "Бизнес с таким ИНН уже зарегистрирован другим пользователем." };
    }

    // Upsert business record for the verified user
    const [business] = await db.insert(businesses).values({
      userId: dbUser.id,
      inn: formData.inn,
      ogrn: formData.ogrn,
      kpp: formData.kpp,
      legalName: formData.legalName,
      address: formData.regAddress,
      subscriptionStatus: "INACTIVE",
    })
    .onConflictDoUpdate({
      target: businesses.inn,
      set: {
        ogrn: formData.ogrn,
        kpp: formData.kpp,
        legalName: formData.legalName,
        address: formData.regAddress,
        updatedAt: new Date(),
      },
    })
    .returning();

    // Save trade points as Location records
    if (formData.tradePoints && formData.tradePoints.length > 0) {
      const normalizedPoints = formData.tradePoints
        .map(p => p.trim())
        .filter(p => p !== "");
      
      if (normalizedPoints.length > 0) {
        // Fetch existing locations for this business in one go to avoid N+1
        const existingLocations = await db.query.locations.findMany({
          where: and(
            eq(locations.businessId, business.id),
            inArray(locations.address, normalizedPoints)
          ),
          columns: { address: true }
        });

        const existingAddresses = new Set(existingLocations.map(l => l.address));
        const newPoints = normalizedPoints.filter(p => !existingAddresses.has(p));

        if (newPoints.length > 0) {
          // Use batch insert
          await db.insert(locations).values(
            newPoints.map(p => ({
              businessId: business.id,
              name: p.split(',')[0].trim() || "Точка продаж",
              address: p,
            }))
          ).onConflictDoNothing();
        }
      }
    }

    // Generate license
    const licenseNumber = `BM-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const validFrom = new Date();
    const validTo = new Date();
    validTo.setFullYear(validTo.getFullYear() + 1);

    const licenseId = crypto.randomUUID();
    provisionalLicenseId = licenseId;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const verificationUrl = `${appUrl}/verify/${licenseId}`;

    await db.insert(licenses).values({
      id: licenseId,
      businessId: business.id,
      licenseNumber,
      signingName: formData.signingName,
      issuedAt: validFrom,
      expiresAt: validTo,
      validFrom,
      validTo,
      pdfUrl: "",
      totalCost: 0,
      documentStatus: "GENERATING",
      generationError: null,
      agreementAcceptedAt: dbUser.termsAcceptedAt || new Date(),
    });

    const pdfBuffer = await buildLicenseBundle({
      legalName: formData.legalName,
      inn: formData.inn,
      ogrn: formData.ogrn,
      kpp: formData.kpp,
      regAddress: formData.regAddress,
      contactPerson: formData.contactPerson,
      signingName: formData.signingName,
      acceptedAt: dbUser.termsAcceptedAt || new Date(),
      licenseNumber,
      validFrom,
      validTo,
      verificationUrl,
    });

    const publicUrl = await uploadLicensePdf(licenseId, pdfBuffer);

    await db.update(licenses)
      .set({
        pdfUrl: publicUrl,
        documentStatus: "READY",
        generationError: null,
      })
      .where(eq(licenses.id, licenseId));

    // Mark business as updated, but not active until payment
    await db.update(businesses)
      .set({ updatedAt: new Date() })
      .where(eq(businesses.id, business.id));

    revalidatePath("/dashboard/contract");
    revalidatePath("/dashboard");

    return { success: true, pdfUrl: publicUrl };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Не удалось сформировать лицензию";
    if (provisionalLicenseId) {
      await markLicenseFailed(provisionalLicenseId, message);
    }
    console.error("Contract submission error:", error);
    // The technical reason stays in licenses.generationError for admins; the
    // client gets a message they can act on.
    return {
      success: false,
      error: "Не удалось сформировать лицензионный договор. Попробуйте ещё раз через несколько минут или напишите в поддержку.",
    };
  }
}
