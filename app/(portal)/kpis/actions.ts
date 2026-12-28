"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, requireOwner } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { kpiTargets } from "@/lib/db/schema";
import { kpiDef } from "@/lib/kpis";

const Row = z.object({ key: z.string().max(60), target: z.union([z.literal(""), z.coerce.number().min(0).max(1_000_000)]) });

/** The owner's target for a KPI; empty clears it. */
export async function saveTarget(formData: FormData) {
  const owner = await requireOwner();
  const r = Row.parse({ key: formData.get("key"), target: formData.get("target") ?? "" });
  if (!kpiDef(r.key)) throw new Error("Unknown KPI");
  const d = db();
  if (r.target === "") await d.delete(kpiTargets).where(eq(kpiTargets.key, r.key));
  else
    await d
      .insert(kpiTargets)
      .values({ key: r.key, target: String(r.target) })
      .onConflictDoUpdate({ target: kpiTargets.key, set: { target: String(r.target) } });
  await audit(d, auditCtx(owner), "kpi.target", r.key, { target: r.target === "" ? null : r.target });
  revalidatePath("/kpis");
}
