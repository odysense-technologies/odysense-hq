import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Public liveness check. Booleans only; no data and no secrets.
export async function GET() {
  let dbOk = false;
  try {
    await db().execute(sql`select 1`);
    dbOk = true;
  } catch {}
  return Response.json({ ok: dbOk, db: dbOk }, { status: dbOk ? 200 : 503 });
}
