import test from "node:test";
import assert from "node:assert/strict";

import {
  activationDates,
  addBillingPeriod,
  canPayNow,
  checkoutHref,
  giftPeriod,
  isGifted,
  isPayingSubscriber,
  parseCheckoutMode,
  readCheckoutIntent,
  usageWindowEnd,
} from "@/lib/payments/checkout";
import { giftEndedTemplate, giftGrantedTemplate, subscriptionActivatedTemplate } from "@/lib/emails/templates";

const NOW = new Date("2026-12-03T10:00:00Z");

test("trial activation: 7 days, period ends with the trial", () => {
  const { trialEndsAt, periodEnd } = activationDates("trial", "monthly", NOW);
  assert.equal(trialEndsAt?.toISOString(), "2026-12-10T10:00:00.000Z");
  assert.equal(periodEnd.toISOString(), "2026-12-10T10:00:00.000Z");
});

test("pay now: no trial, a full period from today", () => {
  const monthly = activationDates("pay_now", "monthly", NOW);
  assert.equal(monthly.trialEndsAt, null);
  assert.equal(monthly.periodEnd.toISOString(), "2027-01-03T10:00:00.000Z");

  const yearly = activationDates("pay_now", "yearly", NOW);
  assert.equal(yearly.periodEnd.toISOString(), "2027-12-03T10:00:00.000Z");
});

test("ending a trial early closes the trial now and starts a paid period", () => {
  const { trialEndsAt, periodEnd } = activationDates("end_trial", "monthly", NOW);
  assert.equal(trialEndsAt?.toISOString(), NOW.toISOString());
  assert.equal(periodEnd.toISOString(), addBillingPeriod(NOW, "monthly").toISOString());
});

test("unknown or missing payment mode is treated as a trial (old payments)", () => {
  assert.equal(parseCheckoutMode(undefined), "trial");
  assert.equal(parseCheckoutMode("something"), "trial");
  assert.equal(parseCheckoutMode("pay_now"), "pay_now");
  assert.equal(parseCheckoutMode("end_trial"), "end_trial");
});

test("pay now is offered during a trial or when no card is saved, never otherwise", () => {
  const future = new Date(NOW.getTime() + 86_400_000);
  const past = new Date(NOW.getTime() - 86_400_000);

  assert.equal(canPayNow({ subscriptionStatus: "ACTIVE", trialEndsAt: future, rebillId: "r1" }, NOW), true);
  assert.equal(canPayNow({ subscriptionStatus: "ACTIVE", trialEndsAt: null, rebillId: null, cardMask: null }, NOW), true);
  assert.equal(canPayNow({ subscriptionStatus: "ACTIVE", trialEndsAt: past, rebillId: "r1" }, NOW), false);
  assert.equal(canPayNow({ subscriptionStatus: "INACTIVE", trialEndsAt: null, rebillId: null }, NOW), false);
  // Client side only knows the card mask.
  assert.equal(canPayNow({ subscriptionStatus: "ACTIVE", trialEndsAt: null, cardMask: "430000******0777" }, NOW), false);
});

test("chosen plan survives the trip through setup and contract", () => {
  const intent = readCheckoutIntent(new URLSearchParams("plan=business-pro&interval=yearly"));
  assert.deepEqual(intent, { plan: "business-pro", interval: "yearly" });
  assert.equal(checkoutHref("/dashboard/contract", intent), "/dashboard/contract?plan=business-pro&interval=yearly");

  assert.equal(readCheckoutIntent(new URLSearchParams("plan=not-a-plan")), null);
  assert.deepEqual(readCheckoutIntent(new URLSearchParams("plan=business")), { plan: "business", interval: "monthly" });
  assert.equal(checkoutHref("/dashboard/subscription", null), "/dashboard/subscription");
});

test("activation email says paid or trial correctly", () => {
  const paid = subscriptionActivatedTemplate({ kind: "paid", planName: "Бизнес", amount: "1 490 ₽", paidUntil: "3 января 2027 г." });
  assert.equal(paid.subject, "Подписка оплачена — Бизмюзик");
  assert.ok(paid.text.includes("Действует до: 3 января 2027 г."));

  const trial = subscriptionActivatedTemplate({ kind: "trial", trialEndsAt: "10 декабря 2026 г." });
  assert.equal(trial.subject, "Подписка активирована — Бизмюзик");
  assert.ok(trial.text.includes("Оплатить сразу") || trial.text.includes("оплатить сразу"));
});

// ─── Gifts and usage windows ─────────────────────────────────────────────────

const GIFT_END = new Date("2027-03-03T10:00:00Z");

test("paying during a gift starts after it; an ended gift is ignored", () => {
  const during = activationDates("pay_now", "monthly", NOW, GIFT_END);
  assert.equal(during.periodEnd.toISOString(), "2027-04-03T10:00:00.000Z");

  const ended = activationDates("pay_now", "monthly", NOW, new Date("2026-12-01T00:00:00Z"));
  assert.equal(ended.periodEnd.toISOString(), "2027-01-03T10:00:00.000Z");

  // A trial or a charge of a saved card never uses the gift date.
  assert.equal(activationDates("trial", "monthly", NOW, GIFT_END).periodEnd.toISOString(), "2026-12-10T10:00:00.000Z");
});

test("usage window is one month even for a yearly period, shorter only if the period is", () => {
  assert.equal(usageWindowEnd(NOW, new Date("2027-12-03T10:00:00Z")).toISOString(), "2027-01-03T10:00:00.000Z");
  assert.equal(usageWindowEnd(NOW, GIFT_END).toISOString(), "2027-01-03T10:00:00.000Z");
  const trialEnd = new Date("2026-12-10T10:00:00Z");
  assert.equal(usageWindowEnd(NOW, trialEnd).toISOString(), trialEnd.toISOString());
});

test("a new gift starts today; running unpaid access is extended", () => {
  const fresh = giftPeriod({ subscriptionStatus: "INACTIVE", subscriptionExpiresAt: null, rebillId: null }, 3, NOW);
  assert.equal(fresh.giftedUntil.toISOString(), "2027-03-03T10:00:00.000Z");
  assert.equal(fresh.extendsCurrent, false);

  const extended = giftPeriod({ subscriptionStatus: "ACTIVE", subscriptionExpiresAt: GIFT_END, rebillId: null }, 1, NOW);
  assert.equal(extended.giftedUntil.toISOString(), "2027-04-03T10:00:00.000Z");
  assert.equal(extended.extendsCurrent, true);

  // Expired access is not extended from its old end date.
  const lapsed = giftPeriod({ subscriptionStatus: "EXPIRED", subscriptionExpiresAt: "2026-11-01T00:00:00Z", rebillId: null }, 1, NOW);
  assert.equal(lapsed.giftedUntil.toISOString(), "2027-01-03T10:00:00.000Z");
  assert.equal(lapsed.extendsCurrent, false);
});

test("gift and paying states", () => {
  assert.equal(isPayingSubscriber({ subscriptionStatus: "ACTIVE", subscriptionExpiresAt: GIFT_END, rebillId: "r1" }), true);
  assert.equal(isPayingSubscriber({ subscriptionStatus: "ACTIVE", subscriptionExpiresAt: GIFT_END, rebillId: null }), false);
  assert.equal(isPayingSubscriber({ subscriptionStatus: "EXPIRED", subscriptionExpiresAt: null, rebillId: "r1" }), false);

  assert.equal(isGifted({ subscriptionStatus: "ACTIVE", giftedUntil: GIFT_END, rebillId: null }), true);
  assert.equal(isGifted({ subscriptionStatus: "EXPIRED", giftedUntil: GIFT_END, rebillId: null }), false);
  assert.equal(isGifted({ subscriptionStatus: "ACTIVE", giftedUntil: null, rebillId: null }), false);
  assert.equal(isGifted({ subscriptionStatus: "ACTIVE", giftedUntil: GIFT_END, rebillId: "r1" }), false);
});

test("gift emails name the plan, the end date and that nothing is charged", () => {
  const granted = giftGrantedTemplate({ planName: "Бизнес Про", giftedUntil: "3 марта 2027 г.", extended: false });
  assert.equal(granted.subject, "Вам подарен доступ — Бизмюзик");
  assert.ok(granted.text.includes("Действует до: 3 марта 2027 г."));
  assert.ok(granted.text.includes("ничего не спишется"));
  assert.equal(giftGrantedTemplate({ planName: "Бизнес Про", giftedUntil: "x", extended: true }).subject, "Подарочный доступ продлён — Бизмюзик");

  assert.equal(giftEndedTemplate().subject, "Подарочный доступ завершён — Бизмюзик");
});
