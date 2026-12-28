// Daily schedule (Asia/Qatar, UTC+3 all year). One Vercel cron a day starts workflows/daily-scheduler.ts,
// which sleeps until each job's time. Jobs that only read the database never call the model.
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "./db";
import { agents, messages, projects, runs, scheduledJobs, tasks, usageCosts } from "./db/schema";
import { getSystemState } from "./runtime/control";
import { logEvent } from "./runtime/events";
import { periodStart, QATAR_OFFSET_MIN } from "./runtime/budget";
import { sendWhatsAppToOwner, ownerName, TEMPLATES, type TemplateSpec } from "./wasl/owner";
import { agentOverview, totals } from "./portal-data";
import { expireOld, pendingCount } from "./approvals";

export type JobKind = "morning_brief" | "midday_check" | "end_of_day" | "weekly_report" | "seo_weekly" | "site_health" | "sales_weekly" | "deadline_alerts" | "delivery_weekly" | "kpi_snapshot" | "retention";

// Qatar's working week is Sunday to Thursday (0 = Sunday). Override with HQ_WORKDAYS="0,1,2,3,4".
export function workdays(): number[] {
  const raw = process.env.HQ_WORKDAYS;
  const parsed = raw?.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return parsed?.length ? parsed : [0, 1, 2, 3, 4];
}

const TIMES: Record<JobKind, string> = { morning_brief: "07:45", weekly_report: "08:00", seo_weekly: "09:30", site_health: "10:00", sales_weekly: "10:30", deadline_alerts: "08:30", kpi_snapshot: "23:30", retention: "23:45", delivery_weekly: "11:00", midday_check: "12:00", end_of_day: "17:30" };
// A job whose time passed more than this long ago is skipped rather than sent late.
export const LATE_LIMIT_MS = 2 * 3600_000;

/** YYYY-MM-DD for the Qatar calendar day containing `now`. */
export function qatarDay(now = new Date()) {
  return new Date(now.getTime() + QATAR_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a Qatar calendar day. */
export function weekdayOf(day: string) {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

/** The UTC instant of HH:MM Qatar time on a Qatar calendar day. */
export function qatarTime(day: string, hhmm: string) {
  return new Date(`${day}T${hhmm}:00+03:00`);
}

export function jobsForDay(day: string): { kind: JobKind; at: string }[] {
  const wd = weekdayOf(day);
  const out: { kind: JobKind; at: string }[] = [];
  if (workdays().includes(wd)) {
    out.push({ kind: "morning_brief", at: qatarTime(day, TIMES.morning_brief).toISOString() });
    out.push({ kind: "deadline_alerts", at: qatarTime(day, TIMES.deadline_alerts).toISOString() });
    out.push({ kind: "midday_check", at: qatarTime(day, TIMES.midday_check).toISOString() });
    out.push({ kind: "end_of_day", at: qatarTime(day, TIMES.end_of_day).toISOString() });
  }
  if (wd === 4) out.push({ kind: "delivery_weekly", at: qatarTime(day, TIMES.delivery_weekly).toISOString() });
  if (wd === 0) {
    out.push({ kind: "weekly_report", at: qatarTime(day, TIMES.weekly_report).toISOString() });
    out.push({ kind: "seo_weekly", at: qatarTime(day, TIMES.seo_weekly).toISOString() });
    out.push({ kind: "site_health", at: qatarTime(day, TIMES.site_health).toISOString() });
    out.push({ kind: "sales_weekly", at: qatarTime(day, TIMES.sales_weekly).toISOString() });
  }
  // Every day, weekends included: KPIs are counted from HQ's own records (no model call).
  out.push({ kind: "kpi_snapshot", at: qatarTime(day, TIMES.kpi_snapshot).toISOString() });
  out.push({ kind: "retention", at: qatarTime(day, TIMES.retention).toISOString() });
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** ISO week key, e.g. "2026-W51", for a Qatar calendar day. */
export function isoWeek(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - wd + 3); // Thursday of this ISO week
  const year = d.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export const prettyDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export const BRIEF_INSTRUCTION =
  "Write today's morning brief for the owner. Look things up first (get_status, list_tasks, get_activity). " +
  "The first line must be 'Focus: ' followed by today's single most important thing (under 100 characters). " +
  "Then, briefly: what happened yesterday, what's planned today, anything blocked or at risk, and decisions the owner needs to make. " +
  "Under 15 lines in total, plain text for WhatsApp. If there's little to report, say so in two lines.";

export const WEEKLY_INSTRUCTION =
  "Write the weekly report for the owner covering the last seven days. The KPI figures below are counted from HQ's records: use " +
  "them as they are, never round them into something they're not, and say where there's no data yet. Look things up if you need " +
  "more (get_status, list_tasks, get_activity, get_kpis). Cover, per agent: what was done and the KPIs against any targets the owner " +
  "set; then the pipeline (leads, meetings, quotes), delivery (milestones, overdue, QA), website and SEO, AI spend against budget, " +
  "risks, and the three priorities for the coming week. Under 30 lines, plain text.";

/** The weekly report's instruction with the KPI digest for the week that ended yesterday (Saturday). */
export async function weeklyInstruction(db: Db, day: string) {
  const { kpiDigest } = await import("./kpis");
  const lastDay = new Date(Date.parse(`${day}T12:00:00Z`) - 86400_000).toISOString().slice(0, 10);
  const d = await kpiDigest(db, lastDay);
  return `${WEEKLY_INSTRUCTION}\n\nKPIs for the week ending ${lastDay}:\n${d.text}`;
}

export const SEO_WEEKLY_INSTRUCTION =
  "Weekly SEO review. Snapshot the tracked keywords (if none are tracked yet, choose 10-20 buying-intent keywords from Search Console " +
  "queries with impressions at positions 5-30 and track them first). Check 3 buyer questions for AI-answer citations. Then save the " +
  "weekly SEO report and plan or hand off at most 2 pieces of content or fixes with the best expected impact.";

export const SITE_HEALTH_INSTRUCTION =
  "Weekly odysense.com health check. Run site_health_check, then pagespeed on the homepage and the e-commerce page (mobile). " +
  "Also check open website pull requests you started (check_pull_request) so none waits silently. Save a short note of what you found. " +
  "If something is broken (a key page not 200, sitemap or robots.txt missing, a 404 in the sample), propose the smallest fix or, for code, " +
  "request_code_change. Don't change anything that's fine.";

export const SALES_WEEKLY_INSTRUCTION =
  "Weekly prospecting. First list_call_outcomes and hand interested companies to BD. Then score unscored companies (find_companies " +
  "unscored: true, e.g. from a Sellbird import), research up to 10 new companies in Qatar or Saudi Arabia with a clear buying signal, " +
  "and make this week's call list of the best 5-15. No email.";

export const DELIVERY_WEEKLY_INSTRUCTION =
  "Weekly delivery review. For each active project: check github_activity and the milestones, update milestone and requirement " +
  "status from the evidence, update the risk register, and if the project has a client email, draft this week's client status " +
  "update (progress, next milestone, anything you need from them). Ask the owner for anything missing (ask_owner). Close with a " +
  "short note per project: on track, at risk or late, and why.";

/** Database-only facts used in template variables and the midday/end-of-day messages. */
export async function dayFacts(db: Db, now = new Date()) {
  const today = periodStart("day", now);
  const yesterday = new Date(today.getTime() - 86400_000);
  const [runsY, doneY, spendY, overview, t, blocked, overdue, failedToday, runsToday, tasksToday, spendToday] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(runs).where(and(gte(runs.createdAt, yesterday), lt(runs.createdAt, today))),
    db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(and(eq(tasks.status, "done"), gte(tasks.updatedAt, yesterday), lt(tasks.updatedAt, today))),
    db.select({ v: sql<string>`coalesce(sum(${usageCosts.costUsd}),0)` }).from(usageCosts).where(and(gte(usageCosts.createdAt, yesterday), lt(usageCosts.createdAt, today))),
    agentOverview(db),
    totals(db),
    db.select({ title: tasks.title, assignee: tasks.assigneeAgentId }).from(tasks).where(eq(tasks.status, "blocked")),
    db.select({ title: tasks.title }).from(tasks).where(and(inArray(tasks.status, ["open", "in_progress", "blocked"]), lt(tasks.dueAt, now))),
    db.select({ n: sql<number>`count(*)::int` }).from(runs).where(and(eq(runs.status, "failed"), gte(runs.createdAt, today))),
    db.select({ n: sql<number>`count(*)::int` }).from(runs).where(gte(runs.createdAt, today)),
    db.select({ created: sql<number>`count(*) filter (where ${tasks.createdAt} >= ${today})::int`, done: sql<number>`count(*) filter (where ${tasks.status} = 'done' and ${tasks.updatedAt} >= ${today})::int` }).from(tasks),
    db.select({ v: sql<string>`coalesce(sum(${usageCosts.costUsd}),0)` }).from(usageCosts).where(gte(usageCosts.createdAt, today)),
  ]);
  const budgetAlerts = overview.filter((a) => a.monthlyCap > 0 && a.monthSpend / a.monthlyCap >= 0.8).map((a) => `${a.role} at ${Math.round((a.monthSpend / a.monthlyCap) * 100)}% of budget`);
  const paused = overview.filter((a) => a.paused).map((a) => `${a.role} paused`);
  return {
    yesterday: { runs: runsY[0]?.n ?? 0, tasksDone: doneY[0]?.n ?? 0, spendUsd: Number(spendY[0]?.v ?? 0) },
    today: { runs: runsToday[0]?.n ?? 0, tasksCreated: tasksToday[0]?.created ?? 0, tasksDone: tasksToday[0]?.done ?? 0, spendUsd: Number(spendToday[0]?.v ?? 0), failedRuns: failedToday[0]?.n ?? 0 },
    month: { spendUsd: t.monthSpend, capUsd: t.monthlyCap },
    blocked,
    overdue,
    risks: [...paused, ...budgetAlerts],
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** WhatsApp template for a CEO-written report, used when the 24-hour window is closed. */
export async function jobTemplate(db: Db, job: { kind: string; periodKey: string }, text: string): Promise<TemplateSpec | undefined> {
  const f = await dayFacts(db);
  const approvalsWaiting = await pendingCount(db);
  if (job.kind === "morning_brief") {
    const focus = /^\s*Focus:\s*(.+)$/im.exec(text)?.[1] ?? "See the full brief in HQ";
    return {
      name: TEMPLATES.morningBrief(),
      body: [
        ownerName(),
        `${approvalsWaiting} item${approvalsWaiting === 1 ? "" : "s"}`,
        `${plural(f.yesterday.runs, "agent run")}, ${plural(f.yesterday.tasksDone, "task")} done, USD ${f.yesterday.spendUsd.toFixed(2)} spent`,
        focus,
        f.risks.length ? f.risks.join("; ") : "None",
      ],
      button: `r-${job.periodKey.replace(/-/g, "")}`,
    };
  }
  if (job.kind === "weekly_report") {
    const end = new Date();
    const start = new Date(end.getTime() - 6 * 86400_000);
    const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Qatar" });
    return {
      name: TEMPLATES.weeklyReport(),
      body: [`${fmt(start)} to ${fmt(end)}`, "Not tracked yet", "Not tracked yet", "Not tracked yet", `USD ${f.month.spendUsd.toFixed(2)} of ${f.month.capUsd.toFixed(0)}`],
      button: `w-${job.periodKey.replace("-W", "-")}`,
    };
  }
  return undefined;
}

export function middayText(f: Awaited<ReturnType<typeof dayFacts>>): string | null {
  const items = [
    ...f.blocked.map((t) => `Blocked: ${t.title} (${t.assignee ?? "unassigned"})`),
    ...f.overdue.map((t) => `Overdue: ${t.title}`),
    ...(f.today.failedRuns ? [`${plural(f.today.failedRuns, "run")} failed today (see Logs)`] : []),
    ...f.risks,
  ];
  if (!items.length) return null;
  return ["Midday check: a few things need attention.", ...items.slice(0, 8).map((i) => `- ${i}`)].join("\n");
}

export function endOfDayText(f: Awaited<ReturnType<typeof dayFacts>>): string | null {
  if (!f.today.runs && !f.today.tasksCreated && !f.today.tasksDone) return null;
  return [
    "End of day:",
    `- ${plural(f.today.runs, "agent run")}, ${plural(f.today.tasksCreated, "task")} created, ${plural(f.today.tasksDone, "task")} done`,
    `- AI spend today USD ${f.today.spendUsd.toFixed(2)} (month USD ${f.month.spendUsd.toFixed(2)} of ${f.month.capUsd.toFixed(0)})`,
    ...(f.blocked.length ? [`- ${plural(f.blocked.length, "task")} blocked`] : []),
  ].join("\n");
}

export type JobOutcome = { status: "done" | "skipped" | "failed"; detail: string; startCeo?: { kind: "morning_brief" | "weekly_report"; periodKey: string; title: string; instruction: string } };

/**
 * Runs (or skips) one job. Records it once per day; returns what the workflow should start next
 * (CEO-written jobs run as their own ceoTurn workflow).
 */
export async function runJob(db: Db, kind: JobKind, day: string, opts: { manual?: boolean; scheduledAt?: string } = {}): Promise<JobOutcome> {
  if (!opts.manual) {
    const claimed = await db.insert(scheduledJobs).values({ day, kind, status: "started" }).onConflictDoNothing().returning({ id: scheduledJobs.id });
    if (!claimed.length) return { status: "skipped", detail: "already ran today" };
  }
  const finish = async (o: JobOutcome) => {
    if (!opts.manual) await db.update(scheduledJobs).set({ status: o.status, detail: o.detail }).where(and(eq(scheduledJobs.day, day), eq(scheduledJobs.kind, kind)));
    await logEvent(db, { agentId: "ceo", level: o.status === "failed" ? "error" : "info", type: `schedule.${kind}`, message: `${kind.replace(/_/g, " ")}: ${o.status} (${o.detail})` });
    return o;
  };

  if (kind === "kpi_snapshot") {
    // Bookkeeping, not agent work: it runs during STOP ALL too.
    const { snapshotKpis } = await import("./kpis");
    const v = await snapshotKpis(db, day);
    return finish({ status: "done", detail: `${Object.keys(v).length} KPIs recorded` });
  }
  if (kind === "retention") {
    const { pruneOld, pruneSummary } = await import("./retention");
    return finish({ status: "done", detail: pruneSummary(await pruneOld(db)) });
  }
  if (opts.scheduledAt && Date.now() - new Date(opts.scheduledAt).getTime() > LATE_LIMIT_MS) return finish({ status: "skipped", detail: "too late to send" });
  if ((await getSystemState(db)).paused) return finish({ status: "skipped", detail: "STOP ALL is active" });
  const [ceo] = await db.select({ paused: agents.paused }).from(agents).where(eq(agents.id, "ceo"));
  if (ceo?.paused) return finish({ status: "skipped", detail: "CEO is paused" });

  if (kind === "morning_brief")
    return finish({ status: "done", detail: "CEO writing the brief", startCeo: { kind, periodKey: day, title: `Morning brief, ${prettyDay(day)}`, instruction: BRIEF_INSTRUCTION } });
  if (kind === "weekly_report") {
    const week = isoWeek(day);
    return finish({ status: "done", detail: "CEO writing the report", startCeo: { kind, periodKey: week, title: `Weekly report, ${week}`, instruction: await weeklyInstruction(db, day) } });
  }

  await expireOld(db);
  if (kind === "seo_weekly") {
    const { assignTask } = await import("./agents/task-run");
    await assignTask(db, { title: `Weekly SEO review, ${isoWeek(day)}`, detail: SEO_WEEKLY_INSTRUCTION, assignee: "marketing", createdBy: "ceo" });
    return finish({ status: "done", detail: "task given to Marketing" });
  }
  if (kind === "deadline_alerts") {
    const { collectDeadlineAlerts, deadlineText } = await import("./delivery");
    const text = deadlineText(await collectDeadlineAlerts(db, day));
    if (!text) return finish({ status: "skipped", detail: "no deadlines to flag" });
    await db.insert(messages).values({ channel: "whatsapp", role: "ceo", body: text });
    const r = await sendWhatsAppToOwner(db, { text, idempotencyKey: `job:${day}:${kind}${opts.manual ? `:${Date.now()}` : ""}` });
    return finish(r.sent ? { status: "done", detail: `sent via ${r.via}` } : { status: "failed", detail: `not sent: ${r.reason}` });
  }
  if (kind === "delivery_weekly") {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(projects).where(eq(projects.status, "active"));
    if (!n) return finish({ status: "skipped", detail: "no active projects" });
    const { assignTask } = await import("./agents/task-run");
    await assignTask(db, { title: `Weekly delivery review, ${isoWeek(day)}`, detail: DELIVERY_WEEKLY_INSTRUCTION, assignee: "delivery", createdBy: "ceo" });
    return finish({ status: "done", detail: `task given to Delivery (${n} active project${n === 1 ? "" : "s"})` });
  }
  if (kind === "sales_weekly") {
    const { assignTask } = await import("./agents/task-run");
    await assignTask(db, { title: `Weekly prospecting and call list, ${isoWeek(day)}`, detail: SALES_WEEKLY_INSTRUCTION, assignee: "sales", createdBy: "ceo" });
    return finish({ status: "done", detail: "task given to Sales" });
  }
  if (kind === "site_health") {
    const { assignTask } = await import("./agents/task-run");
    await assignTask(db, { title: `Weekly website health check, ${isoWeek(day)}`, detail: SITE_HEALTH_INSTRUCTION, assignee: "website", createdBy: "ceo" });
    return finish({ status: "done", detail: "task given to the Website Manager" });
  }
  const f = await dayFacts(db);
  const text = kind === "midday_check" ? middayText(f) : endOfDayText(f);
  if (!text) return finish({ status: "skipped", detail: "nothing to report" });
  await db.insert(messages).values({ channel: "whatsapp", role: "ceo", body: text });
  const r = await sendWhatsAppToOwner(db, { text, idempotencyKey: `job:${day}:${kind}${opts.manual ? `:${Date.now()}` : ""}` });
  return finish(r.sent ? { status: "done", detail: `sent via ${r.via}` } : { status: "failed", detail: `not sent: ${r.reason}` });
}
