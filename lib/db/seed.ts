import { eq, isNull } from "drizzle-orm";
import { AGENTS, MODEL_PRICES, PLACEHOLDER_PROMPT, DEFAULT_MODEL, TOTAL_MONTHLY_BUDGET_USD } from "../agents/registry";
import type { Db } from "./index";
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
      await db.insert(budgets).values({ agentId: a.id, monthlyUsd: String(a.monthlyBudgetUsd) });
    }
  }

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
