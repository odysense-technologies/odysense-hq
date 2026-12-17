import { readFileSync } from "node:fs";
import path from "node:path";
import { and, desc, eq, isNull } from "drizzle-orm";
import { AGENTS, MODEL_PRICES, PLACEHOLDER_PROMPT, DEFAULT_MODEL, TOOLS_VERSION, TOTAL_MONTHLY_BUDGET_USD } from "../agents/registry";
import type { Db } from "./index";
import { seedKb } from "../kb";
import { agentPromptVersions, agents, budgets, modelPrices, systemState } from "./schema";

/** Idempotent: inserts what's missing, never overwrites owner edits. */
export async function seed(db: Db) {
  await db.insert(systemState).values({ id: 1, paused: false }).onConflictDoNothing();

  for (const [i, a] of AGENTS.entries()) {
    await db
      .insert(agents)
      .values({
        id: a.id,
        name: a.name,
        role: a.role,
        description: a.description,
        model: DEFAULT_MODEL,
        effort: a.effort,
        toolAllowlist: a.tools,
        sortOrder: i,
      })
      .onConflictDoNothing();
    await db
      .insert(agentPromptVersions)
      .values({ agentId: a.id, version: 1, systemPrompt: PLACEHOLDER_PROMPT(a), note: "Phase 1 placeholder", active: true, createdBy: "seed" })
      .onConflictDoNothing();
    const existing = await db.select({ id: budgets.id }).from(budgets).where(eq(budgets.agentId, a.id));
    if (existing.length === 0) {
      await db.insert(budgets).values({ agentId: a.id, monthlyUsd: String(a.monthlyBudgetUsd), ...(a.id === "ceo" || a.id === "bd" ? { maxRunsPerDay: 100 } : {}) });
    }
  }

  await upgradeTools(db);
  await upgradePrompts(db);
  await seedKb(db);

  const total = await db.select({ id: budgets.id }).from(budgets).where(isNull(budgets.agentId));
  if (total.length === 0) {
    await db.insert(budgets).values({ agentId: null, monthlyUsd: String(TOTAL_MONTHLY_BUDGET_USD) });
  }

  for (const p of MODEL_PRICES) {
    await db
      .insert(modelPrices)
      .values({
        model: p.model,
        inputPerMtok: String(p.input),
        outputPerMtok: String(p.output),
        cacheReadPerMtok: String(p.cacheRead),
        cacheWritePerMtok: String(p.cacheWrite),
      })
      .onConflictDoNothing();
  }
}

/** Adds tools introduced by a newer registry version to each agent's allowlist, once, keeping owner changes. */
async function upgradeTools(db: Db) {
  for (const a of AGENTS) {
    const [row] = await db.select().from(agents).where(eq(agents.id, a.id));
    if (!row || row.toolsVersion >= TOOLS_VERSION) continue;
    const merged = Array.from(new Set([...row.toolAllowlist, ...a.tools]));
    await db.update(agents).set({ toolAllowlist: merged, toolsVersion: TOOLS_VERSION }).where(eq(agents.id, a.id));
  }
}

/**
 * Prompt files in agents/<id>/prompt.md become a new version when their text differs from every stored version.
 * The new version is activated only if the active one was written by the seed (never over an owner edit).
 */
async function upgradePrompts(db: Db) {
  for (const a of AGENTS) {
    const file = path.join(process.cwd(), "agents", a.id, "prompt.md");
    let text: string;
    try {
      text = readFileSync(file, "utf8").trim();
    } catch {
      continue;
    }
    const versions = await db.select().from(agentPromptVersions).where(eq(agentPromptVersions.agentId, a.id)).orderBy(desc(agentPromptVersions.version));
    if (versions.some((v) => v.systemPrompt.trim() === text)) continue;
    const active = versions.find((v) => v.active);
    const activate = !active || active.createdBy === "seed";
    const next = (versions[0]?.version ?? 0) + 1;
    await db.transaction(async (tx) => {
      if (activate) {
        await tx.update(agentPromptVersions).set({ active: false }).where(and(eq(agentPromptVersions.agentId, a.id), eq(agentPromptVersions.active, true)));
      }
      await tx.insert(agentPromptVersions).values({
        agentId: a.id,
        version: next,
        systemPrompt: text,
        note: activate ? "From agents/" + a.id + "/prompt.md" : "From agents/" + a.id + "/prompt.md (not activated: an owner edit is active)",
        active: activate,
        createdBy: "seed",
      });
    });
  }
}
