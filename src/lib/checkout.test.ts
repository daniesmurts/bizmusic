import test from "node:test";
import assert from "node:assert/strict";

import {
  activationDates,
  addBillingPeriod,
  canPayNow,
  checkoutHref,
  parseCheckoutMode,
  readCheckoutIntent,
} from "@/lib/payments/checkout";
import { subscriptionActivatedTemplate } from "@/lib/emails/templates";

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
