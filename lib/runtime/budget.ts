import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "../db";
import { budgets, modelPrices, runs, usageCosts } from "../db/schema";

// Qatar is UTC+3 all year (no daylight saving).
export const QATAR_OFFSET_MIN = 180;

export interface Usage {
  inputTokens: number; // non-cached input
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  webSearches?: number;
}

export interface Price {
  inputPerMtok: number;
  outputPerMtok: number;
  cacheReadPerMtok: number;
  cacheWritePerMtok: number;
  webSearchPer1k: number;
}

/** USD cost of one call, rounded to 6 decimals. */
export function costUsd(u: Usage, p: Price): number {
  const c =
    (u.inputTokens * p.inputPerMtok +
      u.outputTokens * p.outputPerMtok +
      (u.cacheReadTokens ?? 0) * p.cacheReadPerMtok +
      (u.cacheWriteTokens ?? 0) * p.cacheWritePerMtok) /
      1_000_000 +
    ((u.webSearches ?? 0) * p.webSearchPer1k) / 1000;
  return Math.round(c * 1e6) / 1e6;
}

/** Start of the current day or month in Qatar time, as a UTC Date. */
export function periodStart(period: "day" | "month", now = new Date(), offsetMin = QATAR_OFFSET_MIN): Date {
  const local = new Date(now.getTime() + offsetMin * 60_000);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = period === "month" ? 1 : local.getUTCDate();
  return new Date(Date.UTC(y, m, d) - offsetMin * 60_000);
}

export interface Limits {
  monthlyUsd: number;
  dailyUsd: number | null;
  totalMonthlyUsd: number;
  maxStepsPerRun: number;
  maxToolCallsPerRun: number;
  maxRunsPerDay: number;
}

export interface Spend {
  agentMonthUsd: number;
  agentDayUsd: number;
  totalMonthUsd: number;
  agentRunsToday: number;
}

export type BudgetVerdict = { ok: true } | { ok: false; reason: string; scope: "agent" | "total" };

/** Pure decision used by the guard. */
export function budgetVerdict(l: Limits, s: Spend): BudgetVerdict {
  if (s.totalMonthUsd >= l.totalMonthlyUsd)
    return { ok: false, scope: "total", reason: `Monthly AI budget reached (USD ${s.totalMonthUsd.toFixed(2)} of ${l.totalMonthlyUsd.toFixed(2)})` };
  if (s.agentMonthUsd >= l.monthlyUsd)
    return { ok: false, scope: "agent", reason: `Agent monthly budget reached (USD ${s.agentMonthUsd.toFixed(2)} of ${l.monthlyUsd.toFixed(2)})` };
  if (l.dailyUsd !== null && s.agentDayUsd >= l.dailyUsd)
    return { ok: false, scope: "agent", reason: `Agent daily budget reached (USD ${s.agentDayUsd.toFixed(2)} of ${l.dailyUsd.toFixed(2)})` };
  return { ok: true };
}

export function pctUsed(spent: number, cap: number) {
  return cap <= 0 ? 100 : Math.min(100, Math.round((spent / cap) * 1000) / 10);
}

export async function loadLimits(db: Db, agentId: string): Promise<Limits> {
  const [a] = await db.select().from(budgets).where(eq(budgets.agentId, agentId));
  const [t] = await db.select().from(budgets).where(isNull(budgets.agentId));
  return {
    monthlyUsd: Number(a?.monthlyUsd ?? 0),
    dailyUsd: a?.dailyUsd == null ? null : Number(a.dailyUsd),
    totalMonthlyUsd: Number(t?.monthlyUsd ?? 0),
    maxStepsPerRun: a?.maxStepsPerRun ?? 30,
    maxToolCallsPerRun: a?.maxToolCallsPerRun ?? 20,
    maxRunsPerDay: a?.maxRunsPerDay ?? 20,
  };
}

async function sumCost(db: Db, since: Date, agentId?: string) {
  const where = agentId ? and(gte(usageCosts.createdAt, since), eq(usageCosts.agentId, agentId)) : gte(usageCosts.createdAt, since);
  const [r] = await db.select({ v: sql<string>`coalesce(sum(${usageCosts.costUsd}), 0)` }).from(usageCosts).where(where);
  return Number(r?.v ?? 0);
}

export async function loadSpend(db: Db, agentId: string, now = new Date()): Promise<Spend> {
  const month = periodStart("month", now);
  const day = periodStart("day", now);
  const [agentMonthUsd, agentDayUsd, totalMonthUsd, runsToday] = await Promise.all([
    sumCost(db, month, agentId),
    sumCost(db, day, agentId),
    sumCost(db, month),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(runs)
      .where(and(eq(runs.agentId, agentId), gte(runs.createdAt, day))),
  ]);
  return { agentMonthUsd, agentDayUsd, totalMonthUsd, agentRunsToday: runsToday[0]?.n ?? 0 };
}

export async function priceFor(db: Db, model: string): Promise<Price> {
  const [p] = await db.select().from(modelPrices).where(eq(modelPrices.model, model));
  if (!p) throw new Error(`No price for model ${model}`);
  return {
    inputPerMtok: Number(p.inputPerMtok),
    outputPerMtok: Number(p.outputPerMtok),
    cacheReadPerMtok: Number(p.cacheReadPerMtok),
    cacheWritePerMtok: Number(p.cacheWritePerMtok),
    webSearchPer1k: Number(p.webSearchPer1k),
  };
}

/** Records a call's usage and adds its cost to the run. */
export async function recordUsage(db: Db, x: { agentId: string; runId: string | null; model: string } & Usage) {
  const cost = costUsd(x, await priceFor(db, x.model));
  await db.insert(usageCosts).values({
    agentId: x.agentId,
    runId: x.runId,
    model: x.model,
    inputTokens: x.inputTokens,
    outputTokens: x.outputTokens,
    cacheReadTokens: x.cacheReadTokens ?? 0,
    cacheWriteTokens: x.cacheWriteTokens ?? 0,
    webSearches: x.webSearches ?? 0,
    costUsd: cost.toFixed(6),
  });
  if (x.runId) {
    await db.update(runs).set({ costUsd: sql`${runs.costUsd} + ${cost.toFixed(6)}::numeric` }).where(eq(runs.id, x.runId));
  }
  return cost;
}
