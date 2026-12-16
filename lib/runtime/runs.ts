import { eq, sql } from "drizzle-orm";
import type { Db } from "../db";
import { runSteps, runs } from "../db/schema";
import { logEvent } from "./events";
import { checkRunnable, type GuardVerdict } from "./guard";

export async function createRun(
  db: Db,
  x: { agentId: string; trigger: string; input?: unknown },
): Promise<{ ok: true; runId: string } | { ok: false; verdict: Exclude<GuardVerdict, { ok: true }> }> {
  const v = await checkRunnable(db, { agentId: x.agentId, phase: "start" });
  if (!v.ok) {
    await logEvent(db, { agentId: x.agentId, level: "warn", type: "run.refused", message: v.reason, data: { code: v.code } });
    return { ok: false, verdict: v };
  }
  const [r] = await db.insert(runs).values({ agentId: x.agentId, trigger: x.trigger, input: x.input ?? null }).returning({ id: runs.id });
  await logEvent(db, { agentId: x.agentId, runId: r.id, type: "run.queued", message: `Run queued (${x.trigger})` });
  return { ok: true, runId: r.id };
}

export async function attachWorkflowRun(db: Db, runId: string, workflowRunId: string) {
  await db.update(runs).set({ workflowRunId }).where(eq(runs.id, runId));
}

/** Marks a run running, unless it was already stopped. */
export async function markRunning(db: Db, runId: string) {
  await db.update(runs).set({ status: "running", startedAt: new Date() }).where(sql`${runs.id} = ${runId} and ${runs.status} = 'queued'`);
}

export async function finishRun(db: Db, runId: string, status: "completed" | "failed" | "stopped", detail?: string) {
  // Never overwrite a stop recorded by STOP ALL.
  const [r] = await db
    .update(runs)
    .set({ status, finishedAt: new Date(), ...(status === "failed" ? { error: detail } : status === "stopped" ? { stopReason: detail } : {}) })
    .where(sql`${runs.id} = ${runId} and ${runs.status} in ('queued','running')`)
    .returning({ agentId: runs.agentId });
  if (r) {
    await logEvent(db, {
      agentId: r.agentId,
      runId,
      level: status === "completed" ? "info" : "warn",
      type: `run.${status}`,
      message: `Run ${status}${detail ? `: ${detail}` : ""}`,
    });
  }
}

export async function beginStep(db: Db, runId: string, name: string) {
  const [r] = await db
    .update(runs)
    .set({ stepCount: sql`${runs.stepCount} + 1` })
    .where(eq(runs.id, runId))
    .returning({ seq: runs.stepCount });
  const [s] = await db.insert(runSteps).values({ runId, seq: r.seq, name }).returning({ id: runSteps.id, seq: runSteps.seq });
  return s;
}

export async function endStep(db: Db, stepId: string, status: "completed" | "failed" | "refused", detail?: unknown) {
  await db.update(runSteps).set({ status, finishedAt: new Date(), detail: detail ?? null }).where(eq(runSteps.id, stepId));
}
