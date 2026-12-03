/**
 * Checkout rules shared by the subscription page, server actions and the
 * payment webhook. Pure functions, safe on client and server.
 */
import { PLANS } from "./plans";

export type BillingInterval = "monthly" | "yearly";

/**
 * How a subscription payment was started (stored in payments.metadata.mode):
 * - trial:     1 ₽ card check, 7-day trial, then the billing cron charges the card
 * - pay_now:   full price on the T-Bank page, paid period starts today
 * - end_trial: full price charged to the saved card during a trial (no T-Bank page)
 */
export type CheckoutMode = "trial" | "pay_now" | "end_trial";

export const TRIAL_DAYS = 7;

export function addBillingPeriod(from: Date, interval: BillingInterval): Date {
  const end = new Date(from);
  if (interval === "yearly") end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  return end;
}

export function parseCheckoutMode(value: unknown): CheckoutMode {
  return value === "pay_now" || value === "end_trial" ? value : "trial";
}

/** Dates to store when a subscription payment is confirmed. */
export function activationDates(mode: CheckoutMode, interval: BillingInterval, now: Date) {
  if (mode === "trial") {
    const trialEndsAt = new Date(now);
    trialEndsAt.setDate(trialEndsAt.getDate() + TRIAL_DAYS);
    return { trialEndsAt, periodEnd: trialEndsAt };
  }
  // Paid now: no trial left, the first paid period starts today.
  return { trialEndsAt: mode === "end_trial" ? now : null, periodEnd: addBillingPeriod(now, interval) };
}

/** Whether "pay now" should be offered to an account that already has access. */
export function canPayNow(
  business: { subscriptionStatus: string; trialEndsAt: Date | string | null; cardMask?: string | null; rebillId?: string | null },
  now: Date = new Date(),
): boolean {
  if (business.subscriptionStatus !== "ACTIVE") return false;
  const inTrial = !!business.trialEndsAt && new Date(business.trialEndsAt) > now;
  const hasCard = !!(business.rebillId ?? business.cardMask);
  return inTrial || !hasCard;
}

// ─── Plan carried through onboarding (?plan=…&interval=…) ────────────────────

export interface CheckoutIntent {
  plan: string;
  interval: BillingInterval;
}

export function readCheckoutIntent(params: { get(name: string): string | null } | null | undefined): CheckoutIntent | null {
  const plan = params?.get("plan");
  if (!plan || !(plan in PLANS)) return null;
  return { plan, interval: params?.get("interval") === "yearly" ? "yearly" : "monthly" };
}

export function checkoutHref(path: string, intent: CheckoutIntent | null | undefined): string {
  if (!intent) return path;
  const q = new URLSearchParams({ plan: intent.plan, interval: intent.interval });
  return `${path}?${q.toString()}`;
}
