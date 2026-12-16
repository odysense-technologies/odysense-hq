import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./db";
import { agentEvents, agents, budgets, runs, usageCosts } from "./db/schema";
import { periodStart } from "./runtime/budget";

export async function agentOverview(db: Db) {
  const month = periodStart("month");
  const day = periodStart("day");
  const [list, caps, spendMonth, spendDay, active, lastEvents] = await Promise.all([
    db.select().from(agents).orderBy(agents.sortOrder),
    db.select().from(budgets),
    db
      .select({ agentId: usageCosts.agentId, v: sql<string>`sum(${usageCosts.costUsd})` })
      .from(usageCosts)
      .where(gte(usageCosts.createdAt, month))
      .groupBy(usageCosts.agentId),
    db
      .select({ agentId: usageCosts.agentId, v: sql<string>`sum(${usageCosts.costUsd})` })
      .from(usageCosts)
      .where(gte(usageCosts.createdAt, day))
      .groupBy(usageCosts.agentId),
    db
      .select({ agentId: runs.agentId, n: sql<number>`count(*)::int` })
      .from(runs)
      .where(inArray(runs.status, ["queued", "running"]))
      .groupBy(runs.agentId),
    db.execute<{ agent_id: string; message: string; created_at: string; type: string }>(
      sql`select distinct on (agent_id) agent_id, message, type, created_at from hq.agent_events where agent_id is not null order by agent_id, id desc`,
    ),
  ]);
  const num = (rows: { agentId: string; v: string }[], id: string) => Number(rows.find((r) => r.agentId === id)?.v ?? 0);
  const lastRows = (lastEvents as unknown as { rows: { agent_id: string; message: string; created_at: string; type: string }[] }).rows;
  return list.map((a) => {
    const cap = caps.find((c) => c.agentId === a.id);
    const last = lastRows.find((r) => r.agent_id === a.id);
    return {
      ...a,
      monthlyCap: Number(cap?.monthlyUsd ?? 0),
      dailyCap: cap?.dailyUsd == null ? null : Number(cap.dailyUsd),
      monthSpend: num(spendMonth, a.id),
      daySpend: num(spendDay, a.id),
      activeRuns: active.find((r) => r.agentId === a.id)?.n ?? 0,
      lastEvent: last ? { message: last.message, type: last.type, at: new Date(last.created_at) } : null,
    };
  });
}

export async function totals(db: Db) {
  const month = periodStart("month");
  const [[t], [spent]] = await Promise.all([
    db.select().from(budgets).where(isNull(budgets.agentId)),
    db.select({ v: sql<string>`coalesce(sum(${usageCosts.costUsd}),0)` }).from(usageCosts).where(gte(usageCosts.createdAt, month)),
  ]);
  return { monthlyCap: Number(t?.monthlyUsd ?? 0), monthSpend: Number(spent?.v ?? 0) };
}

export async function recentEvents(db: Db, limit = 30, agentId?: string) {
  return db
    .select()
    .from(agentEvents)
    .where(agentId ? eq(agentEvents.agentId, agentId) : undefined)
    .orderBy(desc(agentEvents.id))
    .limit(limit);
}

export async function recentRuns(db: Db, agentId?: string, limit = 15) {
  return db
    .select()
    .from(runs)
    .where(agentId ? and(eq(runs.agentId, agentId)) : undefined)
    .orderBy(desc(runs.createdAt))
    .limit(limit);
}

export const usd = (n: number) => `USD ${n.toFixed(n !== 0 && n < 0.1 ? 4 : 2)}`;

export function timeAgo(d: Date, now = new Date()) {
  const s = Math.max(0, Math.round((now.getTime() - d.getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
