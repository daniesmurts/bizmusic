import "server-only";

/**
 * Builds and stores licence documents (agreement + certificate, one PDF).
 *
 * Kept out of src/lib/actions/licenses.ts on purpose: every export of a
 * "use server" file can be called from the browser, and these functions do
 * no permission checks. Callers (server actions, the payment webhook) check
 * who is asking first.
 *
 * None of these functions changes a business's subscription status: only a
 * confirmed payment does that.
 */
import { db } from "@/db";
import { businesses, licenses } from "@/db/schema";
import { eq } from "drizzle-orm";
import { generateLicensePDF } from "@/lib/license-generator";
import { generateAgreementPDF } from "@/lib/agreement-generator";
import { mergePdfBuffers } from "@/lib/document-bundle";
import { uploadFileBuffer, getFilePublicUrl } from "@/lib/storage";

export interface BundleInput {
  legalName: string;
  inn: string;
  ogrn?: string;
  kpp?: string;
  regAddress: string;
  contactPerson?: string;
  signingName: string;
  acceptedAt: Date;
  licenseNumber: string;
  validFrom: Date;
  validTo: Date;
  verificationUrl: string;
}

const UPLOAD_TIMEOUT_MS = 30_000;

function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

export async function buildLicenseBundle(input: BundleInput): Promise<Buffer> {
  const agreementBuffer = await generateAgreementPDF({
    legalName: input.legalName,
    inn: input.inn,
    ogrn: input.ogrn,
    kpp: input.kpp,
    regAddress: input.regAddress,
    contactPerson: input.contactPerson,
    signingName: input.signingName,
    acceptedAt: input.acceptedAt,
  });

  const certificateBuffer = await generateLicensePDF({
    businessName: input.legalName,
    inn: input.inn,
    licenseNumber: input.licenseNumber,
    validFrom: input.validFrom.toLocaleDateString("ru-RU"),
    validTo: input.validTo.toLocaleDateString("ru-RU"),
    verificationUrl: input.verificationUrl,
    signingName: input.signingName,
  });

  return mergePdfBuffers([agreementBuffer, certificateBuffer]);
}

/** Uploads the bundle and returns its stable /api/media URL (safe to store). */
export async function uploadLicensePdf(licenseId: string, pdf: Buffer): Promise<string> {
  const uploadTimeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Upload timed out after 30 seconds")), UPLOAD_TIMEOUT_MS),
  );
  await Promise.race([uploadFileBuffer(pdf, `${licenseId}.pdf`, "licenses", "application/pdf"), uploadTimeout]);
  return getFilePublicUrl(`${licenseId}.pdf`, "licenses");
}

export async function markLicenseFailed(licenseId: string, message: string) {
  await db.update(licenses)
    .set({ documentStatus: "FAILED", generationError: message })
    .where(eq(licenses.id, licenseId));
}

/** Creates a new licence for a business from its saved details. */
export async function generateLicenseForBusiness(businessId: string) {
  let licenseId: string | null = null;
  try {
    const business = await db.query.businesses.findFirst({
      where: eq(businesses.id, businessId),
      with: { user: { columns: { termsAcceptedAt: true } } },
    });
    if (!business) {
      return { success: false as const, error: "Бизнес не найден" };
    }

    const licenseNumber = `BM-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const validFrom = new Date();
    const validTo = new Date();
    validTo.setFullYear(validTo.getFullYear() + 1);
    licenseId = crypto.randomUUID();
    const signingName = business.contactPerson || business.legalName;
    const acceptedAt = business.user?.termsAcceptedAt || new Date();

    // Recorded before generation so a failure is visible and can be retried.
    await db.insert(licenses).values({
      id: licenseId,
      businessId: business.id,
      licenseNumber,
      signingName,
      issuedAt: validFrom,
      expiresAt: validTo,
      validFrom,
      validTo,
      pdfUrl: "",
      totalCost: 0,
      documentStatus: "GENERATING",
      generationError: null,
      agreementAcceptedAt: acceptedAt,
    });

    const pdf = await buildLicenseBundle({
      legalName: business.legalName,
      inn: business.inn,
      ogrn: business.ogrn || undefined,
      kpp: business.kpp || undefined,
      regAddress: business.address,
      contactPerson: business.contactPerson || undefined,
      signingName,
      acceptedAt,
      licenseNumber,
      validFrom,
      validTo,
      verificationUrl: `${appUrl()}/verify/${licenseId}`,
    });
    const pdfUrl = await uploadLicensePdf(licenseId, pdf);

    const [license] = await db.update(licenses)
      .set({ pdfUrl, documentStatus: "READY", generationError: null })
      .where(eq(licenses.id, licenseId))
      .returning();

    await db.update(businesses).set({ updatedAt: new Date() }).where(eq(businesses.id, businessId));
    return { success: true as const, data: license };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to generate license";
    if (licenseId) await markLicenseFailed(licenseId, message);
    console.error("License generation error:", error);
    return { success: false as const, error: message };
  }
}

/** Rebuilds the PDF of an existing licence (e.g. after a failed generation). */
export async function regenerateLicenseDocument(licenseId: string) {
  try {
    const license = await db.query.licenses.findFirst({
      where: eq(licenses.id, licenseId),
      with: { business: { with: { user: { columns: { termsAcceptedAt: true } } } } },
    });
    if (!license) {
      return { success: false as const, error: "Лицензия не найдена" };
    }

    await db.update(licenses)
      .set({ documentStatus: "GENERATING", generationError: null })
      .where(eq(licenses.id, licenseId));

    const pdf = await buildLicenseBundle({
      legalName: license.business.legalName,
      inn: license.business.inn,
      ogrn: license.business.ogrn || undefined,
      kpp: license.business.kpp || undefined,
      regAddress: license.business.address,
      contactPerson: license.business.contactPerson || undefined,
      signingName: license.signingName,
      acceptedAt: license.agreementAcceptedAt || license.business.user?.termsAcceptedAt || new Date(),
      licenseNumber: license.licenseNumber,
      validFrom: license.validFrom,
      validTo: license.validTo,
      verificationUrl: `${appUrl()}/verify/${license.id}`,
    });
    const pdfUrl = await uploadLicensePdf(license.id, pdf);

    const [updated] = await db.update(licenses)
      .set({ pdfUrl, documentStatus: "READY", generationError: null })
      .where(eq(licenses.id, license.id))
      .returning();

    return { success: true as const, data: updated };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Не удалось повторно сформировать документ";
    await markLicenseFailed(licenseId, message);
    console.error("Retry license generation error:", error);
    return { success: false as const, error: message };
  }
}
