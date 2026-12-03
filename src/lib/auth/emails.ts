import "server-only";

import { sendEmail } from "@/lib/email";
import { passwordResetCodeTemplate, staffInviteTemplate, verifyEmailTemplate } from "@/lib/emails/templates";

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://bizmuzik.ru").replace(/\/+$/, "");
}

export async function sendVerificationEmail(to: string, token: string) {
  const link = `${appUrl()}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
  return sendEmail({ to, ...verifyEmailTemplate(link) });
}

export async function sendPasswordResetCode(to: string, code: string) {
  return sendEmail({ to, ...passwordResetCodeTemplate(code) });
}

export async function sendInviteEmail(to: string, token: string, locationName: string) {
  const link = `${appUrl()}/accept-invite?token=${encodeURIComponent(token)}`;
  return sendEmail({ to, ...staffInviteTemplate(link, locationName) });
}
