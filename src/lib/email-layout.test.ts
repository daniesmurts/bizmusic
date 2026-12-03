import test from "node:test";
import assert from "node:assert/strict";

import { bold, button, facts, link, p, renderEmail, signature } from "@/lib/emails/layout";
import { getEmailTemplate } from "@/lib/email-templates";
import { subscriptionEndedTemplate, verifyEmailTemplate } from "@/lib/emails/templates";

test("renderEmail escapes user-supplied values in every block", () => {
  const evil = `<script>alert(1)</script>&"'`;
  const { html } = renderEmail({
    subject: evil,
    preheader: evil,
    heading: evil,
    blocks: [p("Компания ", bold(evil)), facts([evil, evil]), signature(evil, evil)],
    footerNote: evil,
  });

  assert.ok(!html.includes("<script>"), "raw markup must not reach the HTML");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;&#39;"));
});

test("renderEmail drops links that are not http(s) or mailto", () => {
  const { html } = renderEmail({
    subject: "s",
    preheader: "p",
    blocks: [p(link("javascript:alert(1)", "нажмите")), button("data:text/html,x", "Кнопка")],
  });

  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("data:text"));
  assert.ok(html.includes("нажмите"), "the label stays as plain text");
});

test("renderEmail builds a readable plain-text version", () => {
  const { text } = renderEmail({
    subject: "s",
    preheader: "p",
    heading: "Заголовок",
    blocks: [p("Привет, ", bold("Анна"), "!"), button("https://bizmuzik.ru/x", "Открыть"), facts(["Тариф", "Базовый"])],
  });

  assert.match(text, /^Заголовок\n\nПривет, Анна!/);
  assert.ok(text.includes("Открыть: https://bizmuzik.ru/x"));
  assert.ok(text.includes("Тариф: Базовый"));
  assert.ok(!text.includes("<"), "no HTML in the text version");
});

test("service templates use the Бизмюзик name and the right subject", () => {
  const verify = verifyEmailTemplate("https://bizmuzik.ru/api/auth/verify-email?token=abc");
  assert.equal(verify.subject, "Подтвердите email — Бизмюзик");
  assert.ok(verify.html.includes("https://bizmuzik.ru/api/auth/verify-email?token=abc"));

  // Used to say "license is about to expire" while the body said it had ended.
  assert.equal(subscriptionEndedTemplate().subject, "Подписка завершена — Бизмюзик");
});

test("CRM template includes the agent's note in both versions and escapes it", () => {
  const t = getEmailTemplate("email_1", {
    clientName: "Анна",
    businessName: "Салон",
    agentFirstName: "Иван",
    referralCode: "IVAN1",
    niche: "salon",
    customNote: "Перезвоню во вторник <b>",
    startingPrice: "1 490 ₽",
  });

  assert.ok(t.text.includes("Перезвоню во вторник <b>"), "note shows in the CRM preview text");
  assert.ok(t.html.includes("Перезвоню во вторник &lt;b&gt;"));
  assert.ok(t.html.includes("https://bizmuzik.ru/r/IVAN1"));
  assert.ok(t.text.includes("Иван"));
});

test("CRM template falls back to the default body for an unknown niche", () => {
  const t = getEmailTemplate("email_1", {
    clientName: "Анна",
    businessName: "",
    agentFirstName: "Иван",
    referralCode: "IVAN1",
    niche: "unknown" as "default",
    startingPrice: "1 490 ₽",
  });

  assert.equal(t.subject, "Проверка РАО — вы готовы? ⚠️");
  assert.ok(t.text.includes("Попробовать бесплатно"));
});
