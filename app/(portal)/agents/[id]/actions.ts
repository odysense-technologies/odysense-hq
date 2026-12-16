"use server";

import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, requireOwner } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { agentPromptVersions } from "@/lib/db/schema";

const AgentId = z.enum(["ceo", "sales", "marketing", "bd", "delivery", "website"]);

/** Saves an edited prompt as a new version and makes it active. */
export async function savePrompt(formData: FormData) {
  const owner = await requireOwner();
  const agentId = AgentId.parse(formData.get("agentId"));
  const text = z.string().trim().min(50, "The prompt is too short").max(40_000).parse(formData.get("prompt"));
  const note = z.string().trim().max(200).parse(formData.get("note") ?? "") || null;
  const d = db();
  const versions = await d.select().from(agentPromptVersions).where(eq(agentPromptVersions.agentId, agentId)).orderBy(desc(agentPromptVersions.version));
  const same = versions.find((v) => v.systemPrompt.trim() === text);
  const version = same?.version ?? (versions[0]?.version ?? 0) + 1;
  // One transaction, so there's never a moment with no active prompt.
  await d.transaction(async (tx) => {
    await tx.update(agentPromptVersions).set({ active: false }).where(and(eq(agentPromptVersions.agentId, agentId), eq(agentPromptVersions.active, true)));
    if (same) {
      // Identical to an earlier version: make that one active instead of duplicating it.
      await tx.update(agentPromptVersions).set({ active: true }).where(eq(agentPromptVersions.id, same.id));
    } else {
      await tx.insert(agentPromptVersions).values({ agentId, version, systemPrompt: text, note, active: true, createdBy: owner.email });
    }
  });
  if (same) {
    await audit(d, auditCtx(owner), "prompt.activated", agentId, { version });
    revalidatePath(`/agents/${agentId}`);
    return;
  }
  await audit(d, auditCtx(owner), "prompt.saved", agentId, { version });
  revalidatePath(`/agents/${agentId}`);
}

/** Makes an earlier version active again (rollback). */
export async function activatePrompt(formData: FormData) {
  const owner = await requireOwner();
  const agentId = AgentId.parse(formData.get("agentId"));
  const version = z.coerce.number().int().min(1).parse(formData.get("version"));
  const d = db();
  const [target] = await d.select().from(agentPromptVersions).where(and(eq(agentPromptVersions.agentId, agentId), eq(agentPromptVersions.version, version)));
  if (!target) return;
  await d.transaction(async (tx) => {
    await tx.update(agentPromptVersions).set({ active: false }).where(and(eq(agentPromptVersions.agentId, agentId), eq(agentPromptVersions.active, true)));
    await tx.update(agentPromptVersions).set({ active: true }).where(eq(agentPromptVersions.id, target.id));
  });
  await audit(d, auditCtx(owner), "prompt.activated", agentId, { version });
  revalidatePath(`/agents/${agentId}`);
}
