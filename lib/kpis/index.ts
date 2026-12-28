// KPIs: each one is computed from HQ's own records (no model call) over a rolling window ending on a Qatar day, and
// snapshotted once a day. Targets are the owner's to set; none are assumed.
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db";
import { kpiSnapshots, kpiTargets } from "../db/schema";

export type Unit = "count" | "pct" | "hours" | "usd";

export interface KpiDef {
  key: string;
  agent: "ceo" | "sales" | "marketing" | "bd" | "delivery" | "website" | "cost";
  label: string;
  unit: Unit;
  /** Days in the window; 0 = a count of how things stand right now. */
  window: number;
  better: "up" | "down";
  query: (w: { start: Date; end: Date; day: string }) => SQL;
}

const n = (q: SQL) => q; // readability: each query returns one row with a column "v"

export const KPIS: KpiDef[] = [
  // CEO
  {
    key: "ceo.tasks_done",
    agent: "ceo",
    label: "Tasks done",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      n(
        sql`select count(*) as v from hq.tasks where status = 'done' and updated_at >= ${w.start} and updated_at < ${w.end}`,
      ),
  },
  {
    key: "ceo.on_time_pct",
    agent: "ceo",
    label: "Tasks done by their due date",
    unit: "pct",
    window: 30,
    better: "up",
    query: (
      w,
    ) => sql`select case when count(*) = 0 then null else round(100.0 * count(*) filter (where updated_at <= due_at) / count(*), 1) end as v
      from hq.tasks where status = 'done' and due_at is not null and updated_at >= ${w.start} and updated_at < ${w.end}`,
  },
  {
    key: "ceo.blocked",
    agent: "ceo",
    label: "Blocked tasks",
    unit: "count",
    window: 0,
    better: "down",
    query: () =>
      sql`select count(*) as v from hq.tasks where status = 'blocked'`,
  },
  {
    key: "ceo.approvals_waiting",
    agent: "ceo",
    label: "Approvals waiting for you",
    unit: "count",
    window: 0,
    better: "down",
    query: () =>
      sql`select count(*) as v from hq.approvals where status = 'pending'`,
  },
  // Sales
  {
    key: "sales.companies_added",
    agent: "sales",
    label: "Companies researched or imported",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.companies where source in ('research','sellbird') and created_at >= ${w.start} and created_at < ${w.end}`,
  },
  {
    key: "sales.contacts_made",
    agent: "sales",
    label: "Calls, visits and meetings logged",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.activities where kind in ('call','visit','meeting','event') and by = 'owner' and at >= ${w.start} and at < ${w.end}`,
  },
  {
    key: "sales.meetings_booked",
    agent: "sales",
    label: "Meetings booked from call lists",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.call_list_items where outcome = 'meeting' and outcome_at >= ${w.start} and outcome_at < ${w.end}`,
  },
  {
    key: "sales.handed_to_bd",
    agent: "sales",
    label: "Qualified prospects handed to BD",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.tasks where created_by_agent_id = 'sales' and assignee_agent_id = 'bd' and created_at >= ${w.start} and created_at < ${w.end}`,
  },
  // Marketing
  {
    key: "marketing.keywords_top10",
    agent: "marketing",
    label: "Tracked keywords in the top 10",
    unit: "count",
    window: 0,
    better: "up",
    query: (w) => sql`select count(*) as v from (
      select distinct on (s.keyword_id) s.position from hq.seo_snapshots s join hq.seo_keywords k on k.id = s.keyword_id
      where k.active and s.period_end <= ${w.day} order by s.keyword_id, s.period_end desc) x where x.position <= 10`,
  },
  {
    key: "marketing.tracked_clicks",
    agent: "marketing",
    label: "Search clicks on tracked keywords (28 days)",
    unit: "count",
    window: 0,
    better: "up",
    query: (w) => sql`select coalesce(sum(x.clicks), 0) as v from (
      select distinct on (s.keyword_id) s.clicks from hq.seo_snapshots s join hq.seo_keywords k on k.id = s.keyword_id
      where k.active and s.period_end <= ${w.day} order by s.keyword_id, s.period_end desc) x`,
  },
  {
    key: "marketing.aeo_cited_pct",
    agent: "marketing",
    label: "AI answers that cite Odysense",
    unit: "pct",
    window: 30,
    better: "up",
    query: (
      w,
    ) => sql`select case when count(*) = 0 then null else round(100.0 * count(*) filter (where cited) / count(*), 1) end as v
      from hq.aeo_checks where created_at >= ${w.start} and created_at < ${w.end}`,
  },
  {
    key: "marketing.content_published",
    agent: "marketing",
    label: "Content published",
    unit: "count",
    window: 30,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.content_items where status = 'published' and updated_at >= ${w.start} and updated_at < ${w.end}`,
  },
  // Business development
  {
    key: "bd.leads",
    agent: "bd",
    label: "New leads (website and email)",
    unit: "count",
    window: 7,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.leads where received_at >= ${w.start} and received_at < ${w.end}`,
  },
  {
    key: "bd.first_reply_hours",
    agent: "bd",
    label: "Hours from enquiry to first reply (median)",
    unit: "hours",
    window: 30,
    better: "down",
    query: (
      w,
    ) => sql`select round((percentile_cont(0.5) within group (order by h))::numeric, 1) as v from (
      select extract(epoch from (min(m.sent_at) - l.received_at)) / 3600 as h
      from hq.leads l join hq.email_messages m on m.direction = 'out' and m.sent_at > l.received_at
        and (m.thread_id = l.thread_id or (l.email is not null and m.to_addrs ? lower(l.email)))
      where l.received_at >= ${w.start} and l.received_at < ${w.end} group by l.id) x`,
  },
  {
    key: "bd.proposals_sent",
    agent: "bd",
    label: "Quotes and proposals sent",
    unit: "count",
    window: 30,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.approvals where kind = 'email' and email_kind = 'proposal' and status = 'sent' and sent_at >= ${w.start} and sent_at < ${w.end}`,
  },
  {
    key: "bd.drafts_waiting",
    agent: "bd",
    label: "Email drafts waiting for you",
    unit: "count",
    window: 0,
    better: "down",
    query: () =>
      sql`select count(*) as v from hq.approvals where kind = 'email' and status = 'pending'`,
  },
  // Delivery
  {
    key: "delivery.milestones_on_time_pct",
    agent: "delivery",
    label: "Milestones done on time",
    unit: "pct",
    window: 90,
    better: "up",
    query: (
      w,
    ) => sql`select case when count(*) = 0 then null else round(100.0 * count(*) filter (where to_char(done_at at time zone 'Asia/Qatar', 'YYYY-MM-DD') <= due_date) / count(*), 1) end as v
      from hq.milestones where status = 'done' and due_date is not null and done_at >= ${w.start} and done_at < ${w.end}`,
  },
  {
    key: "delivery.overdue",
    agent: "delivery",
    label: "Overdue milestones",
    unit: "count",
    window: 0,
    better: "down",
    query: (
      w,
    ) => sql`select count(*) as v from hq.milestones m join hq.projects p on p.id = m.project_id
      where m.status <> 'done' and m.due_date < ${w.day} and p.status in ('active','planning')`,
  },
  {
    key: "delivery.qa_failures",
    agent: "delivery",
    label: "Open QA failures",
    unit: "count",
    window: 0,
    better: "down",
    query:
      () => sql`select count(*) as v from hq.qa_checklists q join hq.projects p on p.id = q.project_id, jsonb_array_elements(q.items) i
      where p.status in ('active','planning') and i->>'status' = 'fail'`,
  },
  {
    key: "delivery.change_requests",
    agent: "delivery",
    label: "Change requests logged",
    unit: "count",
    window: 30,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.change_requests where created_at >= ${w.start} and created_at < ${w.end}`,
  },
  // Website
  {
    key: "website.prs_merged",
    agent: "website",
    label: "Website changes merged",
    unit: "count",
    window: 30,
    better: "up",
    query: (w) =>
      sql`select count(*) as v from hq.approvals where kind = 'pr_merge' and status = 'sent' and sent_at >= ${w.start} and sent_at < ${w.end}`,
  },
  {
    key: "website.prs_waiting",
    agent: "website",
    label: "Website changes waiting for review",
    unit: "count",
    window: 0,
    better: "down",
    query: () =>
      sql`select count(*) as v from hq.approvals where kind = 'pr_merge' and status = 'pending'`,
  },
  {
    key: "website.pr_lead_hours",
    agent: "website",
    label: "Hours from proposal to merge (median)",
    unit: "hours",
    window: 30,
    better: "down",
    query: (
      w,
    ) => sql`select round((percentile_cont(0.5) within group (order by extract(epoch from (sent_at - created_at)) / 3600))::numeric, 1) as v
      from hq.approvals where kind = 'pr_merge' and status = 'sent' and sent_at >= ${w.start} and sent_at < ${w.end}`,
  },
  // Cost
  {
    key: "cost.spend_7d",
    agent: "cost",
    label: "AI spend",
    unit: "usd",
    window: 7,
    better: "down",
    query: (w) =>
      sql`select coalesce(sum(cost_usd), 0) as v from hq.usage_costs where created_at >= ${w.start} and created_at < ${w.end}`,
  },
];

export const kpiDef = (key: string) => KPIS.find((k) => k.key === key);

const DAY = 86400_000;
/** The window for a KPI ending on a Qatar calendar day (inclusive). */
export function windowFor(day: string, days: number) {
  const end = new Date(Date.parse(`${day}T00:00:00+03:00`) + DAY);
  return { start: new Date(end.getTime() - Math.max(days, 1) * DAY), end, day };
}

export async function computeKpi(
  db: Db,
  def: KpiDef,
  day: string,
): Promise<number | null> {
  const r = await db.execute(def.query(windowFor(day, def.window)));
  const rows =
    (r as unknown as { rows?: { v: unknown }[] }).rows ??
    (r as unknown as { v: unknown }[]);
  const v = rows[0]?.v;
  return v === null || v === undefined ? null : Number(v);
}

export async function computeAll(db: Db, day: string) {
  const out: Record<string, number | null> = {};
  for (const k of KPIS) out[k.key] = await computeKpi(db, k, day);
  return out;
}

/** Computes every KPI for the day and stores (or refreshes) its snapshot. */
export async function snapshotKpis(db: Db, day: string) {
  const values = await computeAll(db, day);
  for (const [key, v] of Object.entries(values)) {
    await db
      .insert(kpiSnapshots)
      .values({ key, day, value: v === null ? null : String(v) })
      .onConflictDoUpdate({
        target: [kpiSnapshots.key, kpiSnapshots.day],
        set: { value: v === null ? null : String(v) },
      });
  }
  return values;
}

export async function targets(db: Db) {
  const rows = await db.select().from(kpiTargets);
  return Object.fromEntries(
    rows.map((r) => [r.key, Number(r.target)]),
  ) as Record<string, number>;
}

export function fmt(unit: Unit, v: number | null) {
  if (v === null) return "–";
  if (unit === "pct") return `${v}%`;
  if (unit === "hours") return `${v} h`;
  if (unit === "usd") return `USD ${v.toFixed(2)}`;
  return String(Math.round(v * 100) / 100);
}

export const windowLabel = (d: KpiDef) =>
  d.window === 0 ? "now" : `last ${d.window} days`;

/** Plain-text KPI digest for the CEO's weekly report and the get_kpis tool. */
export async function kpiDigest(db: Db, day: string) {
  const [values, t] = await Promise.all([computeAll(db, day), targets(db)]);
  const prev = await computeAll(
    db,
    new Date(Date.parse(`${day}T12:00:00Z`) - 7 * DAY)
      .toISOString()
      .slice(0, 10),
  );
  const lines = KPIS.map((d) => {
    const v = values[d.key];
    const p = d.window === 0 ? undefined : prev[d.key];
    const target =
      t[d.key] !== undefined ? `, target ${fmt(d.unit, t[d.key])}` : "";
    const change =
      p !== undefined && p !== null && v !== null && d.window <= 7
        ? ` (week before: ${fmt(d.unit, p)})`
        : "";
    return `- [${d.agent}] ${d.label} (${windowLabel(d)}): ${fmt(d.unit, v)}${change}${target}`;
  });
  return { values, targets: t, text: lines.join("\n") };
}
