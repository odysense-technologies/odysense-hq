import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db";
import { agents, runs, systemState } from "../db/schema";
import { audit, type AuditContext } from "../audit";
import { logEvent } from "./events";

const ACTIVE = ["queued", "running"];

export async function getSystemState(db: Db) {
  const [row] = await db.select().from(systemState).where(eq(systemState.id, 1));
  return row ?? { id: 1, paused: false, pausedAt: null, pausedBy: null, pausedVia: null, pauseReason: null, updatedAt: new Date() };
}

/** Marks active runs stopped and asks the Workflow runtime to cancel them (best effort; the guard is the backstop). */
async function stopRuns(db: Db, where: ReturnType<typeof and>, reason: string) {
  const stopped = await db
    .update(runs)
    .set({ cancelRequested: true, status: "stopped", stopReason: reason, finishedAt: new Date() })
    .where(where)
    .returning({ id: runs.id, agentId: runs.agentId, workflowRunId: runs.workflowRunId });
  const wfIds = stopped.map((r) => r.workflowRunId).filter((v): v is string => Boolean(v));
  if (wfIds.length) {
    try {
      const { getRun } = await import("workflow/api");
      await Promise.allSettled(wfIds.map((id) => getRun(id).cancel({ cancelReason: reason.slice(0, 500) })));
    } catch (e) {
      await logEvent(db, { level: "warn", type: "control.cancel_failed", message: `Workflow cancel failed: ${String(e)}` });
    }
  }
  return stopped;
}

export async function stopAll(db: Db, ctx: AuditContext, via: "portal" | "whatsapp" | "system", reason = "STOP ALL") {
  await db
    .insert(systemState)
    .values({ id: 1, paused: true, pausedAt: new Date(), pausedBy: ctx.actor, pausedVia: via, pauseReason: reason })
    .onConflictDoUpdate({
      target: systemState.id,
      set: { paused: true, pausedAt: new Date(), pausedBy: ctx.actor, pausedVia: via, pauseReason: reason },
    });
  const stopped = await stopRuns(db, and(inArray(runs.status, ACTIVE)), reason);
  await logEvent(db, { level: "warn", type: "control.stop_all", message: `STOP ALL by ${ctx.actor} via ${via}; ${stopped.length} run(s) stopped` });
  await audit(db, ctx, "control.stop_all", null, { via, reason, runsStopped: stopped.length });
  return { runsStopped: stopped.length };
}

export async function resumeAll(db: Db, ctx: AuditContext, via: "portal" | "whatsapp") {
  await db
    .update(systemState)
    .set({ paused: false, pausedAt: null, pausedBy: null, pausedVia: null, pauseReason: null })
    .where(eq(systemState.id, 1));
  await logEvent(db, { type: "control.resume_all", message: `Resumed by ${ctx.actor} via ${via}` });
  await audit(db, ctx, "control.resume_all", null, { via });
}

export async function setAgentPaused(db: Db, ctx: AuditContext, agentId: string, paused: boolean) {
  const updated = await db.update(agents).set({ paused }).where(eq(agents.id, agentId)).returning({ id: agents.id });
  if (!updated.length) throw new Error("Unknown agent");
  let runsStopped = 0;
  if (paused) {
    runsStopped = (await stopRuns(db, and(eq(runs.agentId, agentId), inArray(runs.status, ACTIVE)), "Agent paused")).length;
  }
  await logEvent(db, {
    agentId,
    level: paused ? "warn" : "info",
    type: paused ? "control.agent_paused" : "control.agent_resumed",
    message: `${paused ? "Paused" : "Resumed"} by ${ctx.actor}${runsStopped ? `; ${runsStopped} run(s) stopped` : ""}`,
  });
  await audit(db, ctx, paused ? "control.agent_pause" : "control.agent_resume", agentId);
  return { runsStopped };
}
