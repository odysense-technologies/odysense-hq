"use server";

import { eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, requireOwner } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { budgets } from "@/lib/db/schema";

const Row = z.object({
  agentId: z.string().max(40).nullable(),
  monthlyUsd: z.coerce.number().min(0).max(10_000),
  dailyUsd: z.union([z.literal(""), z.coerce.number().min(0).max(10_000)]),
});

export async function saveBudget(formData: FormData) {
  const owner = await requireOwner();
  const agentId = (formData.get("agentId") as string) || null;
  const r = Row.parse({ agentId, monthlyUsd: formData.get("monthlyUsd"), dailyUsd: formData.get("dailyUsd") ?? "" });
  const d = db();
  const set = { monthlyUsd: r.monthlyUsd.toFixed(2), dailyUsd: r.dailyUsd === "" ? null : r.dailyUsd.toFixed(2) };
  await d.update(budgets).set(set).where(r.agentId ? eq(budgets.agentId, r.agentId) : isNull(budgets.agentId));
  await audit(d, auditCtx(owner), "budget.updated", r.agentId ?? "total", set);
  revalidatePath("/budget");
  revalidatePath("/");
}
