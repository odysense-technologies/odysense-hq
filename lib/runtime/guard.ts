import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { agents, runs, systemState } from "../db/schema";
import { budgetVerdict, loadLimits, loadSpend, type Limits, type Spend } from "./budget";
import { logEvent } from "./events";

export type GuardCode =
  | "system_paused"
  | "agent_missing"
  | "agent_disabled"
  | "agent_paused"
  | "run_missing"
  | "run_cancelled"
  | "step_limit"
  | "tool_limit"
  | "tool_not_allowed"
  | "budget_agent"
  | "budget_total"
  | "run_limit";

export type GuardVerdict = { ok: true } | { ok: false; code: GuardCode; reason: string };

export interface GuardState {
  systemPaused: boolean;
  agent: { enabled: boolean; paused: boolean; toolAllowlist: string[] } | null;
  run: { status: string; cancelRequested: boolean; stepCount: number; toolCalls?: number } | null;
  limits: Limits;
  spend: Spend;
  tool?: string;
  /** "start" checks a new run; "step" checks before each step. */
  phase: "start" | "step";
}

/** Pure decision: may this agent take its next step? Order matters: stops first, then limits. */
export function evaluateGuard(s: GuardState): GuardVerdict {
  if (s.systemPaused) return { ok: false, code: "system_paused", reason: "STOP ALL is active" };
  if (!s.agent) return { ok: false, code: "agent_missing", reason: "Unknown agent" };
  if (!s.agent.enabled) return { ok: false, code: "agent_disabled", reason: "Agent is disabled" };
  if (s.agent.paused) return { ok: false, code: "agent_paused", reason: "Agent is paused" };
  if (s.phase === "step") {
    if (!s.run) return { ok: false, code: "run_missing", reason: "Run not found" };
    if (s.run.cancelRequested || s.run.status === "stopped")
      return { ok: false, code: "run_cancelled", reason: "Run was stopped" };
    if (s.run.stepCount >= s.limits.maxStepsPerRun)
      return { ok: false, code: "step_limit", reason: `Step limit reached (${s.limits.maxStepsPerRun})` };
    if (s.tool) {
      if ((s.run.toolCalls ?? 0) >= s.limits.maxToolCallsPerRun)
        return { ok: false, code: "tool_limit", reason: `Tool-call limit reached (${s.limits.maxToolCallsPerRun})` };
      if (!s.agent.toolAllowlist.includes(s.tool))
        return { ok: false, code: "tool_not_allowed", reason: `Tool ${s.tool} is not allowed for this agent` };
    }
  } else if (s.spend.agentRunsToday >= s.limits.maxRunsPerDay) {
    return { ok: false, code: "run_limit", reason: `Daily run limit reached (${s.limits.maxRunsPerDay})` };
  }
  const b = budgetVerdict(s.limits, s.spend);
  if (!b.ok) return { ok: false, code: b.scope === "total" ? "budget_total" : "budget_agent", reason: b.reason };
  return { ok: true };
}

/**
 * Loads current state and evaluates the guard. Called at the start of every
 * step, so a STOP ALL takes effect before the agent's next step.
 * A breached agent budget auto-pauses that agent.
 */
export async function checkRunnable(
  db: Db,
  x: { agentId: string; runId?: string; tool?: string; toolCalls?: number; phase: "start" | "step" },
): Promise<GuardVerdict> {
  const [[sys], [agent], runRows, limits, spend] = await Promise.all([
    db.select().from(systemState).where(eq(systemState.id, 1)),
    db.select().from(agents).where(eq(agents.id, x.agentId)),
    x.runId ? db.select().from(runs).where(eq(runs.id, x.runId)) : Promise.resolve([]),
    loadLimits(db, x.agentId),
    loadSpend(db, x.agentId),
  ]);
  const run = runRows[0];
  const verdict = evaluateGuard({
    systemPaused: sys?.paused ?? false,
    agent: agent ? { enabled: agent.enabled, paused: agent.paused, toolAllowlist: agent.toolAllowlist } : null,
    run: run ? { status: run.status, cancelRequested: run.cancelRequested, stepCount: run.stepCount, toolCalls: x.toolCalls } : null,
    limits,
    spend,
    tool: x.tool,
    phase: x.phase,
  });
  if (!verdict.ok && verdict.code === "budget_agent" && agent && !agent.paused) {
    await db.update(agents).set({ paused: true }).where(eq(agents.id, x.agentId));
    await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "error", type: "budget.breach", message: `${verdict.reason}; agent paused` });
  }
  return verdict;
}
