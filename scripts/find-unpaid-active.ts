/**
 * Lists businesses that have access (ACTIVE) without a saved card.
 *
 * Until Dec 2026, retrying a failed licence document set the business to
 * ACTIVE with no payment and no end date; the billing cron never charges or
 * expires such accounts without an end date. Trials and gifts given by hand
 * also show up here; they have an end date, and the cron expires them then.
 *
 *   npx tsx scripts/find-unpaid-active.ts                # list only
 *   npx tsx scripts/find-unpaid-active.ts --deactivate   # set the "no end date" ones back to INACTIVE
 *
 * --deactivate only touches accounts with no end date and no confirmed
 * subscription payment. The client keeps their data and licence; they choose
 * a plan again on /dashboard/subscription.
 */
import { explainDbError, loadTargetDb } from "./lib/target-db";

async function main() {
  const deactivate = process.argv.includes("--deactivate");
  loadTargetDb();

  const { db } = await import("../src/db");
  const { businesses, payments, users } = await import("../src/db/schema");
  const { and, eq, inArray, isNull } = await import("drizzle-orm");

  const rows = await db
    .select({
      id: businesses.id,
      legalName: businesses.legalName,
      email: users.email,
      plan: businesses.currentPlanSlug,
      expiresAt: businesses.subscriptionExpiresAt,
      trialEndsAt: businesses.trialEndsAt,
      updatedAt: businesses.updatedAt,
    })
    .from(businesses)
    .leftJoin(users, eq(businesses.userId, users.id))
    .where(and(eq(businesses.subscriptionStatus, "ACTIVE"), isNull(businesses.rebillId)));

  if (rows.length === 0) {
    console.log("✅ No active accounts without a saved card.");
    process.exit(0);
  }

  const paid = await db
    .select({ businessId: payments.businessId })
    .from(payments)
    .where(
      and(
        inArray(payments.businessId, rows.map((r) => r.id)),
        eq(payments.paymentType, "subscription"),
        inArray(payments.status, ["CONFIRMED", "AUTHORIZED"]),
      ),
    );
  const hasPaid = new Set(paid.map((p) => p.businessId));
  const fmt = (d: Date | null) => (d ? d.toLocaleDateString("ru-RU") : "—");

  const noEndDate = rows.filter((r) => !r.expiresAt && !hasPaid.has(r.id));
  const others = rows.filter((r) => !noEndDate.includes(r));

  console.log(`\nActive without a saved card: ${rows.length}\n`);
  if (noEndDate.length) {
    console.log(`No end date and no confirmed payment (free access from the licence-retry bug): ${noEndDate.length}`);
    for (const r of noEndDate) {
      console.log(`  ${r.email ?? "?"}  ·  ${r.legalName}  ·  plan ${r.plan ?? "—"}  ·  updated ${fmt(r.updatedAt)}  ·  ${r.id}`);
    }
  }
  if (others.length) {
    console.log(`\nWith an end date or a past payment (manual trials etc.), left alone: ${others.length}`);
    for (const r of others) {
      console.log(
        `  ${r.email ?? "?"}  ·  ${r.legalName}  ·  until ${fmt(r.expiresAt)}${hasPaid.has(r.id) ? "  ·  has paid before" : ""}  ·  ${r.id}`,
      );
    }
  }

  if (!deactivate) {
    if (noEndDate.length) console.log("\nRun again with --deactivate to set the first group back to INACTIVE.");
    process.exit(0);
  }

  if (noEndDate.length === 0) {
    console.log("\nNothing to deactivate.");
    process.exit(0);
  }

  const updated = await db
    .update(businesses)
    .set({ subscriptionStatus: "INACTIVE", updatedAt: new Date() })
    .where(
      and(
        inArray(businesses.id, noEndDate.map((r) => r.id)),
        eq(businesses.subscriptionStatus, "ACTIVE"),
        isNull(businesses.rebillId),
        isNull(businesses.subscriptionExpiresAt),
      ),
    )
    .returning({ id: businesses.id });
  console.log(`\n✅ Set ${updated.length} account(s) back to INACTIVE.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(explainDbError(err));
  process.exit(1);
});
