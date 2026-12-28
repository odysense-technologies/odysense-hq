import { desc, gte, sql } from "drizzle-orm";
import Link from "next/link";
import { StackedBars } from "@/components/hq/charts";
import { Meter } from "@/components/hq/meter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/lib/db";
import { runs, usageCosts } from "@/lib/db/schema";
import { agentOverview, timeAgo, totals, usd } from "@/lib/portal-data";
import { qatarDay } from "@/lib/scheduler";

const DAYS = 30;
import { saveBudget } from "./actions";

export const metadata = { title: "Budget" };

export default async function BudgetPage() {
  const d = db();
  const today = qatarDay();
  const days = Array.from({ length: DAYS }, (_, i) =>
    new Date(Date.parse(`${today}T12:00:00Z`) - (DAYS - 1 - i) * 86400_000)
      .toISOString()
      .slice(0, 10),
  );
  const since = new Date(`${days[0]}T00:00:00+03:00`);
  const [agents, t, daily, costly, byModel] = await Promise.all([
    agentOverview(d),
    totals(d),
    d
      .select({
        day: sql<string>`to_char(${usageCosts.createdAt} at time zone 'Asia/Qatar', 'YYYY-MM-DD')`,
        agentId: usageCosts.agentId,
        v: sql<string>`sum(${usageCosts.costUsd})`,
      })
      .from(usageCosts)
      .where(gte(usageCosts.createdAt, since))
      .groupBy(sql`1`, usageCosts.agentId),
    d
      .select()
      .from(runs)
      .where(gte(runs.createdAt, since))
      .orderBy(desc(runs.costUsd))
      .limit(8),
    d
      .select({
        model: usageCosts.model,
        input: sql<number>`sum(${usageCosts.inputTokens})::int`,
        output: sql<number>`sum(${usageCosts.outputTokens})::int`,
        cacheRead: sql<number>`sum(${usageCosts.cacheReadTokens})::int`,
        searches: sql<number>`sum(${usageCosts.webSearches})::int`,
        v: sql<string>`sum(${usageCosts.costUsd})`,
      })
      .from(usageCosts)
      .where(gte(usageCosts.createdAt, since))
      .groupBy(usageCosts.model),
  ]);
  const series = agents.map((a) => ({
    id: a.id,
    name: a.role,
    values: days.map((day) =>
      Number(daily.find((x) => x.day === day && x.agentId === a.id)?.v ?? 0),
    ),
  }));
  const spent30 = series.reduce(
    (s, x) => s + x.values.reduce((a, b) => a + b, 0),
    0,
  );
  const role = (id: string) => agents.find((a) => a.id === id)?.role ?? id;
  const allocated = agents.reduce((s, a) => s + a.monthlyCap, 0);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">Budget</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Monthly caps in USD, reset on the 1st (Qatar time). An agent pauses
          when it reaches its cap; every agent stops at the total cap.
        </p>
      </div>

      <section
        className="space-y-3 rounded-2xl border bg-card p-5"
        data-testid="spend-chart"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">
            Spend per day, last {DAYS} days
          </h2>
          <p className="text-xs text-muted-foreground">
            {usd(spent30)} in total
          </p>
        </div>
        <StackedBars
          days={days}
          series={series.filter((s) => s.values.some((v) => v > 0))}
          label={`Daily AI spend by agent over the last ${DAYS} days, ${usd(spent30)} in total`}
        />
        {spent30 === 0 && (
          <p className="text-xs text-muted-foreground">
            No AI spend in this period.
          </p>
        )}
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="space-y-2 rounded-2xl border bg-card p-5">
          <h2 className="text-sm font-semibold">
            Costliest runs, last {DAYS} days
          </h2>
          <ul className="divide-y text-sm" data-testid="costly-runs">
            {costly.filter((r) => Number(r.costUsd) > 0).length === 0 && (
              <li className="py-2 text-xs text-muted-foreground">None yet.</li>
            )}
            {costly
              .filter((r) => Number(r.costUsd) > 0)
              .map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <Link className="underline" href={`/runs/${r.id}`}>
                    {role(r.agentId)} · {r.trigger}
                  </Link>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {usd(Number(r.costUsd))} · {r.stepCount} steps ·{" "}
                    {timeAgo(r.createdAt)}
                  </span>
                </li>
              ))}
          </ul>
        </section>
        <section className="space-y-2 rounded-2xl border bg-card p-5">
          <h2 className="text-sm font-semibold">By model, last {DAYS} days</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-xs tabular-nums">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1">Model</th>
                  <th>Input</th>
                  <th>Output</th>
                  <th>Cached</th>
                  <th>Searches</th>
                  <th className="text-right">Cost</th>
                </tr>
              </thead>
              <tbody>
                {byModel.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-2 text-muted-foreground">
                      None yet.
                    </td>
                  </tr>
                )}
                {byModel.map((m) => (
                  <tr key={m.model} className="border-t">
                    <td className="py-1.5 font-mono">{m.model}</td>
                    <td>{m.input.toLocaleString("en-US")}</td>
                    <td>{m.output.toLocaleString("en-US")}</td>
                    <td>{m.cacheRead.toLocaleString("en-US")}</td>
                    <td>{m.searches}</td>
                    <td className="text-right">{usd(Number(m.v))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <form action={saveBudget} className="rounded-2xl border bg-card p-5">
        <input type="hidden" name="agentId" value="" />
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-48 flex-1 space-y-1.5">
            <p className="text-sm font-medium">Total monthly cap</p>
            <p className="text-xs text-muted-foreground">
              Spent {usd(t.monthSpend)} · agent caps add up to {usd(allocated)}
            </p>
            <Meter value={t.monthSpend} max={t.monthlyCap} />
          </div>
          <label className="space-y-1 text-xs text-muted-foreground">
            Monthly
            <Input
              name="monthlyUsd"
              type="number"
              step="0.5"
              min="0"
              defaultValue={t.monthlyCap}
              className="w-28"
            />
          </label>
          <input type="hidden" name="dailyUsd" value="" />
          <Button type="submit" size="sm">
            Save
          </Button>
        </div>
      </form>

      <div className="space-y-3">
        {agents.map((a) => (
          <form
            key={a.id}
            action={saveBudget}
            className="rounded-2xl border bg-card p-5"
          >
            <input type="hidden" name="agentId" value={a.id} />
            <div className="flex flex-wrap items-end gap-4">
              <div className="min-w-48 flex-1 space-y-1.5">
                <p className="text-sm font-medium">
                  {a.role}{" "}
                  {a.paused && (
                    <span className="text-destructive">(paused)</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  Month {usd(a.monthSpend)} · today {usd(a.daySpend)}
                </p>
                <Meter value={a.monthSpend} max={a.monthlyCap} />
              </div>
              <label className="space-y-1 text-xs text-muted-foreground">
                Monthly
                <Input
                  name="monthlyUsd"
                  type="number"
                  step="0.5"
                  min="0"
                  defaultValue={a.monthlyCap}
                  className="w-28"
                />
              </label>
              <label className="space-y-1 text-xs text-muted-foreground">
                Daily (optional)
                <Input
                  name="dailyUsd"
                  type="number"
                  step="0.1"
                  min="0"
                  defaultValue={a.dailyCap ?? ""}
                  className="w-28"
                />
              </label>
              <Button type="submit" size="sm" variant="outline">
                Save
              </Button>
            </div>
          </form>
        ))}
      </div>
    </div>
  );
}
