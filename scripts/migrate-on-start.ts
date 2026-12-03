/**
 * Applies pending drizzle/ migrations when the container starts, before
 * server.js. Deploys need no manual `npm run db:migrate`: only the container
 * can reach the database (its security group does not admit GitHub runners).
 *
 * Bundled by esbuild in the Dockerfile into a single file (pg, drizzle's
 * migrator and the pinned Yandex CA included), because the standalone Next.js
 * output only ships the modules the app itself traces.
 *
 * A failed migration exits non-zero, so the new revision does not start on a
 * schema it does not match. SKIP_DB_MIGRATIONS=1 skips this step.
 */
import path from "path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getSsl, stripSslParams } from "../src/db/ssl";

// Any fixed number: serialises migrations when several instances start at once.
const MIGRATION_LOCK_ID = 7_351_224_901;
const ATTEMPTS = 3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runOnce(url: string) {
  const pool = new Pool({ connectionString: stripSslParams(url), ssl: getSsl(url), connectionTimeoutMillis: 15_000, max: 1 });
  const client = await pool.connect();
  try {
    // Never wait forever behind another instance (or a lock left by a pooler).
    await client.query("SET lock_timeout = '60s'");
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    try {
      await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => undefined);
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  if (process.env.SKIP_DB_MIGRATIONS === "1") {
    console.log("[migrate] SKIP_DB_MIGRATIONS=1, skipping");
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[migrate] DATABASE_URL is not set");
    process.exit(1);
  }

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const started = Date.now();
    try {
      await runOnce(url);
      console.log(`[migrate] Schema up to date (${Date.now() - started} ms)`);
      return;
    } catch (err) {
      const e = err as { code?: string; message?: string };
      // Never log the connection string or query parameters.
      console.error(`[migrate] Attempt ${attempt}/${ATTEMPTS} failed: ${e.code ?? ""} ${e.message?.split("\n")[0] ?? String(err)}`.trim());
      // SQL errors (a bad migration) will not fix themselves: stop at once.
      if (e.code && /^[0-9A-Z]{5}$/.test(e.code) && !e.code.startsWith("08") && !e.code.startsWith("57")) break;
      if (attempt < ATTEMPTS) await sleep(2_000 * attempt);
    }
  }
  process.exit(1);
}

main();
