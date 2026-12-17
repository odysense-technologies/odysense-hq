// An agent working one task (BD in Phase 3). Same guarded loop as the CEO; the context is the task, not the owner thread.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ModelMessage } from "ai";
import type { Db } from "../db";
import { approvals, emailMessages, emailThreads, followUps, taskComments, taskLinks, tasks } from "../db/schema";
import { getSystemState } from "../runtime/control";
import { logEvent } from "../runtime/events";
import { createRun, finishRun, markRunning } from "../runtime/runs";
import { activePrompt, qatarStamp } from "./loop";
import { modelAvailable } from "./model-provider";

// Agents that pick up their own tasks automatically.
export const AUTONOMOUS_AGENTS = ["bd", "marketing", "website", "sales", "delivery"];
export const MAX_RUNS_PER_TASK = 3;

export type TaskPrepared = { ok: true; runId: string; system: string; messages: ModelMessage[] } | { ok: false; reason: string };

export async function prepareTaskRun(db: Db, agentId: string, taskId: string): Promise<TaskPrepared> {
  if (!modelAvailable()) return { ok: false, reason: "No model key" };
  const [t] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!t || !["open", "in_progress"].includes(t.status)) return { ok: false, reason: "Task isn't open" };
  const r = await createRun(db, { agentId, trigger: "task", input: { taskId } });
  if (!r.ok) return { ok: false, reason: r.verdict.reason };
  await markRunning(db, r.runId);
  await db
    .insert(taskLinks)
    .values({ taskId, lastRunAt: new Date(), runCount: 1 })
    .onConflictDoUpdate({ target: taskLinks.taskId, set: { lastRunAt: new Date(), runCount: sql`${taskLinks.runCount} + 1` } });
  const [link] = await db.select().from(taskLinks).where(eq(taskLinks.taskId, taskId));
  const decisions = await db
    .select({ code: approvals.code, title: approvals.title, status: approvals.status, reason: approvals.reason })
    .from(approvals)
    .where(and(eq(approvals.agentId, agentId), inArray(approvals.status, ["rejected", "sent"])))
    .orderBy(desc(approvals.updatedAt))
    .limit(5);
  const state = await getSystemState(db);
  const lines = [
    `[Task] ${t.title}`,
    t.detail ? `Details: ${t.detail}` : "",
    `Task id: ${t.id} · priority ${t.priority === 1 ? "high" : t.priority === 3 ? "low" : "normal"}`,
    link?.threadId ? `Linked thread: ${link.threadId} (read it with get_thread)` : "",
    link?.leadId ? `Linked lead: ${link.leadId} (read it with get_lead)` : "",
    link?.followUpId ? "This is a planned follow-up: they haven't replied since our last email." : "",
    decisions.length
      ? `The owner's recent decisions on your drafts:\n${decisions.map((d) => `- ${d.code} ${d.status}${d.reason ? `: "${d.reason}"` : ""} (${d.title})`).join("\n")}`
      : "",
    `<hq_context>Now: ${qatarStamp(new Date())} (Qatar). STOP ALL: ${state.paused ? "ACTIVE" : "off"}.</hq_context>`,
    "When you're done, update the task (update_task): done with a one-line comment, or blocked with what the owner should do.",
  ].filter(Boolean);
  const prompt = await activePrompt(db, agentId);
  return { ok: true, runId: r.runId, system: prompt.systemPrompt, messages: [{ role: "user", content: lines.join("\n\n") }] };
}

export async function finishTaskRun(db: Db, x: { agentId: string; taskId: string; runId: string; text: string; stopped?: string; failed?: string }) {
  if (x.text.trim()) await db.insert(taskComments).values({ taskId: x.taskId, author: x.agentId, body: x.text.trim().slice(0, 4000) });
  await db.update(tasks).set({ status: "in_progress" }).where(and(eq(tasks.id, x.taskId), eq(tasks.status, "open")));
  await finishRun(db, x.runId, x.failed ? "failed" : x.stopped ? "stopped" : "completed", x.failed ?? x.stopped);
}

/** Starts an agent on a task (once per new task; at most MAX_RUNS_PER_TASK). Safe to call from steps and routes. */
export async function startAgentTask(db: Db, agentId: string, taskId: string) {
  if (!AUTONOMOUS_AGENTS.includes(agentId) || !modelAvailable()) return false;
  if ((await getSystemState(db)).paused) return false;
  const [link] = await db.select().from(taskLinks).where(eq(taskLinks.taskId, taskId));
  if ((link?.runCount ?? 0) >= MAX_RUNS_PER_TASK) return false;
  const { start } = await import("workflow/api");
  const { agentTask } = await import("@/workflows/agent-task");
  await start(agentTask, [{ agentId, taskId }]);
  return true;
}

/** Creates a task with its links and, for autonomous agents, starts the run. */
export async function assignTask(
  db: Db,
  x: { title: string; detail?: string | null; assignee: string; createdBy: string; priority?: number; threadId?: string | null; leadId?: string | null; followUpId?: string | null },
  opts: { start?: boolean } = {},
) {
  const [t] = await db
    .insert(tasks)
    .values({ title: x.title.slice(0, 200), detail: x.detail ?? null, assigneeAgentId: x.assignee, createdByAgentId: x.createdBy, priority: x.priority ?? 2 })
    .returning();
  if (x.threadId || x.leadId || x.followUpId) {
    await db.insert(taskLinks).values({ taskId: t.id, threadId: x.threadId ?? null, leadId: x.leadId ?? null, followUpId: x.followUpId ?? null, runCount: 0 });
  }
  if (opts.start !== false) {
    try {
      await startAgentTask(db, x.assignee, t.id);
    } catch (e) {
      await logEvent(db, { agentId: x.assignee, level: "warn", type: "task.start_failed", message: `Couldn't start ${x.assignee} on "${t.title}": ${String(e).slice(0, 200)}` });
    }
  }
  return t;
}

/** Due follow-ups: cancelled if they replied since; otherwise a BD task to draft the follow-up. */
export async function processFollowUps(db: Db, now = new Date()) {
  const due = await db.select().from(followUps).where(and(eq(followUps.status, "scheduled"), sql`${followUps.dueAt} <= ${now}`));
  let drafted = 0;
  for (const f of due) {
    const [reply] = await db
      .select({ id: emailMessages.id })
      .from(emailMessages)
      .where(and(eq(emailMessages.threadId, f.threadId), eq(emailMessages.direction, "in"), sql`${emailMessages.sentAt} > ${f.createdAt}`))
      .limit(1);
    if (reply) {
      await db.update(followUps).set({ status: "cancelled", reason: "They replied" }).where(eq(followUps.id, f.id));
      continue;
    }
    const [t] = await db.select({ subject: emailThreads.subject }).from(emailThreads).where(eq(emailThreads.id, f.threadId));
    await db.update(followUps).set({ status: "drafted" }).where(eq(followUps.id, f.id));
    await assignTask(db, { title: `Follow up: ${t?.subject ?? "thread"}`, detail: f.note, assignee: "bd", createdBy: "bd", threadId: f.threadId, followUpId: f.id });
    drafted++;
  }
  return drafted;
}
