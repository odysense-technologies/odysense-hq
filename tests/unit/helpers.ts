import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { seed } from "@/lib/db/seed";

export async function testDb(): Promise<Db> {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "drizzle", migrationsSchema: "hq", migrationsTable: "__drizzle_migrations" });
  const db = d as unknown as Db;
  await seed(db);
  return db;
}

/** A fetch stand-in that records calls and answers from a queue of [status, body] pairs. */
export function fakeFetch(answers: [number, unknown][]) {
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    const [status, body] = answers.length > 1 ? answers.shift()! : answers[0];
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}
