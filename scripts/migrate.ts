// Runs migrations and the idempotent seed. Used by the Vercel build
// (`npm run vercel-build`) and locally (`npm run db:migrate`).
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "../lib/db/schema";
import { seed } from "../lib/db/seed";
import type { Db } from "../lib/db";

async function main() {
  // Only production builds touch the database: a pull-request preview must never migrate it.
  if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
    console.log(`db:migrate skipped: ${process.env.VERCEL_ENV} build`);
    return;
  }
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (!url) {
    if (process.env.VERCEL) throw new Error("No database URL in this Vercel build; connect the Neon store to the project.");
    console.log("db:migrate skipped: no DATABASE_URL");
    return;
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: "drizzle", migrationsSchema: "hq", migrationsTable: "__drizzle_migrations" });
    await seed(db as unknown as Db);
    console.log("db:migrate done");
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error("db:migrate failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
