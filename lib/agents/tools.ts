// Tool registry. The database allowlist decides which tools an agent is offered and may run;
// every input is validated here, so a model can't call a tool with arguments it wasn't given.
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db";
import { agentEvents, agentNotes, agents, approvals, taskComments, tasks } from "../db/schema";
import { createApproval } from "../approvals";
import { getSystemState } from "../runtime/control";
import { agentOverview, totals } from "../portal-data";

import { def, type ToolContext, type ToolDef } from "./tool-def";
import { BD_TOOLS } from "./tools-bd";
import { MARKETING_TOOLS } from "./tools-marketing";
import { WEBSITE_TOOLS } from "./tools-website";
import { SALES_TOOLS } from "./tools-sales";
import { DELIVERY_TOOLS } from "./tools-delivery";

export type { ToolContext, ToolDef };

const AGENT_IDS = ["ceo", "sales", "marketing", "bd", "delivery", "website"] as const;
const TASK_STATUS = ["open", "in_progress", "blocked", "done", "cancelled"] as const;


const taskView = (t: typeof tasks.$inferSelect) => ({
  id: t.id,
  title: t.title,
  detail: t.detail,
  assignee: t.assigneeAgentId,
  status: t.status,
  priority: t.priority === 1 ? "high" : t.priority === 3 ? "low" : "normal",
  due: t.dueAt?.toISOString().slice(0, 10) ?? null,
  updated: t.updatedAt.toISOString(),
});

export const TOOLS: ToolDef[] = [
  def({
    name: "get_kpis",
    description:
      "Every agent's KPIs, counted from HQ's records (no estimates), with the owner's targets where set and last week's value for weekly ones. " +
      "Give a date (YYYY-MM-DD, Qatar) for the window ending that day; default today.",
    input: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
    execute: async ({ db }, i) => {
      const { kpiDigest } = await import("../kpis");
      const { qatarDay } = await import("../scheduler");
      const day = i.day ?? qatarDay();
      return { day, kpis: (await kpiDigest(db, day)).text };
    },
  }),
  def({
    name: "get_status",
    description:
      "Current state of HQ: whether STOP ALL is active, each agent's status, spend against its monthly budget and active runs, open task counts and total AI spend this month.",
    input: z.object({}),
    execute: async ({ db }) => {
      const [state, overview, t, counts] = await Promise.all([
        getSystemState(db),
        agentOverview(db),
        totals(db),
        db.select({ status: tasks.status, n: sql<number>`count(*)::int` }).from(tasks).groupBy(tasks.status),
      ]);
      return {
        stopAll: state.paused,
        agents: overview.map((a) => ({
          id: a.id,
          role: a.role,
          paused: a.paused,
          activeRuns: a.activeRuns,
          monthSpendUsd: Number(a.monthSpend.toFixed(4)),
          monthlyCapUsd: a.monthlyCap,
          lastActivity: a.lastEvent ? `${a.lastEvent.at.toISOString()} ${a.lastEvent.message}` : null,
        })),
        tasksByStatus: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        aiSpendThisMonthUsd: Number(t.monthSpend.toFixed(4)),
        aiBudgetThisMonthUsd: t.monthlyCap,
      };
    },
  }),
  def({
    name: "list_tasks",
    description: "List tasks, newest first. Filter by status and/or assignee.",
    input: z.object({
      status: z.array(z.enum(TASK_STATUS)).optional().describe("Defaults to open, in_progress and blocked"),
      assignee: z.enum(AGENT_IDS).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    execute: async ({ db }, i) => {
      const statuses = i.status?.length ? i.status : ["open", "in_progress", "blocked"];
      const rows = await db
        .select()
        .from(tasks)
        .where(and(inArray(tasks.status, statuses), i.assignee ? eq(tasks.assigneeAgentId, i.assignee) : undefined))
        .orderBy(desc(tasks.updatedAt))
        .limit(i.limit ?? 20);
      return { tasks: rows.map(taskView) };
    },
  }),
  def({
    name: "create_task",
    description: "Create a task and assign it to an agent. Give a clear title, the outcome wanted and any deadline.",
    input: z.object({
      title: z.string().min(3).max(200),
      detail: z.string().max(4000).optional(),
      assignee: z.enum(AGENT_IDS),
      priority: z.enum(["high", "normal", "low"]).optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, Qatar time"),
    }),
    execute: async ({ db, agentId }, i) => {
      const { assignTask } = await import("./task-run");
      const t = await assignTask(db, {
        title: i.title,
        detail: i.detail ?? null,
        assignee: i.assignee,
        createdBy: agentId,
        priority: i.priority === "high" ? 1 : i.priority === "low" ? 3 : 2,
      });
      if (i.due_date) await db.update(tasks).set({ dueAt: new Date(`${i.due_date}T17:00:00+03:00`) }).where(eq(tasks.id, t.id));
      return { created: taskView(t) };
    },
  }),
  def({
    name: "update_task",
    description: "Change a task's status, priority or assignee, and/or add a comment to it.",
    input: z.object({
      task_id: z.string().uuid(),
      status: z.enum(TASK_STATUS).optional(),
      priority: z.enum(["high", "normal", "low"]).optional(),
      assignee: z.enum(AGENT_IDS).optional(),
      comment: z.string().max(2000).optional(),
    }),
    execute: async ({ db, agentId }, i) => {
      const set: Partial<typeof tasks.$inferInsert> = {};
      if (i.status) set.status = i.status;
      if (i.priority) set.priority = i.priority === "high" ? 1 : i.priority === "low" ? 3 : 2;
      if (i.assignee) set.assigneeAgentId = i.assignee;
      const [t] = Object.keys(set).length
        ? await db.update(tasks).set(set).where(eq(tasks.id, i.task_id)).returning()
        : await db.select().from(tasks).where(eq(tasks.id, i.task_id));
      if (!t) return { error: "No task with that id" };
      if (i.comment) await db.insert(taskComments).values({ taskId: i.task_id, author: agentId, body: i.comment });
      return { updated: taskView(t), commented: Boolean(i.comment) };
    },
  }),
  def({
    name: "get_activity",
    description: "Recent activity log entries (runs, steps, controls), newest first, optionally for one agent.",
    input: z.object({ agent: z.enum(AGENT_IDS).optional(), limit: z.number().int().min(1).max(50).optional() }),
    execute: async ({ db }, i) => {
      const rows = await db
        .select()
        .from(agentEvents)
        .where(i.agent ? eq(agentEvents.agentId, i.agent) : undefined)
        .orderBy(desc(agentEvents.id))
        .limit(i.limit ?? 20);
      return { events: rows.map((e) => ({ at: e.createdAt.toISOString(), agent: e.agentId, type: e.type, message: e.message })) };
    },
  }),
  def({
    name: "save_note",
    description: "Save a note for later: owner preferences, decisions, standing instructions. Same title replaces the old note.",
    input: z.object({ title: z.string().min(2).max(120), body: z.string().min(1).max(4000) }),
    execute: async ({ db, agentId }, i) => {
      const [existing] = await db.select().from(agentNotes).where(and(eq(agentNotes.agentId, agentId), eq(agentNotes.title, i.title)));
      if (existing) {
        await db.update(agentNotes).set({ body: i.body }).where(eq(agentNotes.id, existing.id));
        return { saved: i.title, replaced: true };
      }
      await db.insert(agentNotes).values({ agentId, title: i.title, body: i.body });
      return { saved: i.title, replaced: false };
    },
  }),
  def({
    name: "list_notes",
    description: "Read your saved notes, optionally only those whose title or text contains a word.",
    input: z.object({ query: z.string().max(100).optional() }),
    execute: async ({ db, agentId }, i) => {
      const q = i.query ? `%${i.query.replace(/[%_]/g, "")}%` : null;
      const rows = await db
        .select()
        .from(agentNotes)
        .where(and(eq(agentNotes.agentId, agentId), q ? or(ilike(agentNotes.title, q), ilike(agentNotes.body, q)) : undefined))
        .orderBy(desc(agentNotes.updatedAt))
        .limit(30);
      return { notes: rows.map((n) => ({ title: n.title, body: n.body, updated: n.updatedAt.toISOString() })) };
    },
  }),
];

TOOLS.push(
  def({
    name: "request_approval",
    description:
      "Ask the owner to decide something internal (a priority, a plan, an agent setting, a report sign-off). The owner gets a WhatsApp " +
      "message with a code and can reply APPROVE/REJECT. Not for emails or anything sent outside Odysense: those go through email cases.",
    input: z.object({
      title: z.string().min(5).max(120).describe("Short, e.g. 'Focus Marketing on QFlow this week'"),
      summary: z.string().min(10).max(800).describe("What exactly will happen if approved"),
      why: z.string().max(800).optional(),
      risk: z.enum(["low", "medium", "high"]),
    }),
    execute: async ({ db, agentId, runId }, i) => {
      const a = await createApproval(db, { kind: "internal", title: i.title, summary: i.summary, why: i.why, risk: i.risk, agentId, runId });
      return { created: { code: a.code, status: a.status, expires: a.expiresAt.toISOString() } };
    },
  }),
  def({
    name: "list_approvals",
    description: "Approvals waiting for the owner, and recent decisions with the owner's reasons (read these before re-proposing).",
    input: z.object({ status: z.enum(["pending", "decided"]).optional() }),
    execute: async ({ db }, i) => {
      const rows = await db
        .select()
        .from(approvals)
        .where(i.status === "decided" ? inArray(approvals.status, ["approved", "sent", "rejected", "expired", "failed"]) : eq(approvals.status, "pending"))
        .orderBy(desc(approvals.updatedAt))
        .limit(20);
      return {
        approvals: rows.map((a) => ({ code: a.code, kind: a.kind, title: a.title, status: a.status, reason: a.reason, decidedVia: a.decidedVia, created: a.createdAt.toISOString() })),
      };
    },
  }),
);

TOOLS.push(...BD_TOOLS, ...MARKETING_TOOLS, ...WEBSITE_TOOLS, ...SALES_TOOLS, ...DELIVERY_TOOLS);

export function toolByName(name: string) {
  return TOOLS.find((t) => t.name === name);
}

/** Tools an agent is offered: registered AND on its allowlist. */
export async function allowedTools(db: Db, agentId: string) {
  const [a] = await db.select({ allow: agents.toolAllowlist }).from(agents).where(eq(agents.id, agentId));
  const allow = new Set(a?.allow ?? []);
  return TOOLS.filter((t) => allow.has(t.name));
}

// Anthropic's own web tools run on Anthropic's side; they're offered only to agents whose allowlist names them.
export const PROVIDER_TOOLS = ["web_search", "web_fetch"] as const;
export const WEB_MAX_USES = 5;

export async function allowedProviderTools(db: Db, agentId: string) {
  const [a] = await db.select({ allow: agents.toolAllowlist }).from(agents).where(eq(agents.id, agentId));
  return PROVIDER_TOOLS.filter((t) => (a?.allow ?? []).includes(t));
}
