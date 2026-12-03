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

/**
 * Dates to store when a subscription payment is confirmed.
 * giftedUntil: end of a gifted period still running; a payment made during it
 * starts after the gift, so the client loses none of it.
 */
export function activationDates(
  mode: CheckoutMode,
  interval: BillingInterval,
  now: Date,
  giftedUntil?: Date | null,
) {
  if (mode === "trial") {
    const trialEndsAt = new Date(now);
    trialEndsAt.setDate(trialEndsAt.getDate() + TRIAL_DAYS);
    return { trialEndsAt, periodEnd: trialEndsAt };
  }
  // Paid now: no trial left, the first paid period starts today (or when the gift ends).
  const paidFrom = mode === "pay_now" && giftedUntil && giftedUntil > now ? giftedUntil : now;
  return { trialEndsAt: mode === "end_trial" ? now : null, periodEnd: addBillingPeriod(paidFrom, interval) };
}

/**
 * End of the first TTS/AI usage window of a period: one month, or the period
 * end if that comes sooner. After it the entitlements roll over by calendar
 * month on their own, so a yearly or multi-month period still gets a fresh
 * monthly quota every month.
 */
export function usageWindowEnd(start: Date, periodEnd: Date): Date {
  const oneMonth = addBillingPeriod(start, "monthly");
  return periodEnd < oneMonth ? periodEnd : oneMonth;
}

// ─── Gifted access (giveaways, partners), granted by an admin ────────────────

export const GIFT_MAX_MONTHS = 12;

interface GiftableBusiness {
  subscriptionStatus: string;
  subscriptionExpiresAt: Date | string | null;
  rebillId: string | null;
}

/** A paying client (saved card on an active plan) is billed, never gifted over. */
export function isPayingSubscriber(business: GiftableBusiness): boolean {
  return business.subscriptionStatus === "ACTIVE" && !!business.rebillId;
}

/** Whether the business is currently on a gifted plan. */
export function isGifted(
  business: { subscriptionStatus: string; giftedUntil: Date | string | null; rebillId?: string | null },
): boolean {
  return business.subscriptionStatus === "ACTIVE" && !!business.giftedUntil && !business.rebillId;
}

/**
 * Period of a new gift. Unpaid access that is still running (an earlier gift,
 * or a card-less period) is extended rather than cut short.
 */
export function giftPeriod(business: GiftableBusiness, months: number, now: Date) {
  const currentEnd = business.subscriptionExpiresAt ? new Date(business.subscriptionExpiresAt) : null;
  const extendsCurrent =
    business.subscriptionStatus === "ACTIVE" && !business.rebillId && !!currentEnd && currentEnd > now;
  const from = extendsCurrent ? currentEnd! : now;
  const giftedUntil = new Date(from);
  giftedUntil.setMonth(giftedUntil.getMonth() + months);
  return { giftedUntil, extendsCurrent };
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
