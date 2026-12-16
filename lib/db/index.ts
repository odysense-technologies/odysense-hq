import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema";

export { schema };

// Works with node-postgres in the app and PGlite in tests.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let instance: Db | null = null;
let pool: Pool | null = null;

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

export function db(): Db {
  if (instance) return instance;
  pool = new Pool({ connectionString: databaseUrl(), max: 5, idleTimeoutMillis: 10_000 });
  instance = drizzle(pool, { schema }) as unknown as Db;
  return instance;
}

/** Tests swap in a PGlite-backed database. */
export function setDb(next: Db | null) {
  instance = next;
}

export async function closeDb() {
  await pool?.end();
  pool = null;
  instance = null;
}
