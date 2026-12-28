import Link from "next/link";
import { RunTestButton } from "@/components/hq/agent-actions";
import { Sparkline } from "@/components/hq/charts";
import { LiveLog } from "@/components/hq/live-log";
import { Meter } from "@/components/hq/meter";
import { Badge } from "@/components/ui/badge";
import { and, gte, inArray, sql, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { kpiSnapshots, reports, tasks } from "@/lib/db/schema";
import { computeKpi, fmt, kpiDef } from "@/lib/kpis";
import { qatarDay } from "@/lib/scheduler";
import { pendingCount } from "@/lib/approvals";
import { agentOverview, recentEvents, timeAgo, totals, usd } from "@/lib/portal-data";

export const metadata = { title: "Command Center" };

const ROMAN = ["i.", "ii.", "iii.", "iv.", "v.", "vi."];
// One headline KPI per agent card; the KPIs page has them all.
const HEADLINE: Record<string, string> = {
  ceo: "ceo.tasks_done",
  sales: "sales.contacts_made",
  marketing: "marketing.tracked_clicks",
  bd: "bd.leads",
  delivery: "delivery.overdue",
  website: "website.prs_merged",
};
const TREND_DAYS = 14;

export default async function CommandCenter() {
  const d = db();
  const [agents, t, events, [open], [latest], waiting] = await Promise.all([
    agentOverview(d),
    totals(d),
    recentEvents(d, 40),
    d.select({ n: sql<number>`count(*)::int` }).from(tasks).where(inArray(tasks.status, ["open", "in_progress", "blocked"])),
    d.select().from(reports).orderBy(desc(reports.createdAt)).limit(1),
    pendingCount(d),
  ]);
  const today = qatarDay();
  const days = Array.from({ length: TREND_DAYS }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) - (TREND_DAYS - 1 - i) * 86400_000).toISOString().slice(0, 10));
  const keys = Object.values(HEADLINE);
  const [snaps, live] = await Promise.all([
    d.select().from(kpiSnapshots).where(and(inArray(kpiSnapshots.key, keys), gte(kpiSnapshots.day, days[0]))),
    Promise.all(keys.map(async (k) => [k, await computeKpi(d, kpiDef(k)!, today)] as const)),
  ]);
  const headline = (agentId: string) => {
    const key = HEADLINE[agentId];
    const def = key ? kpiDef(key) : undefined;
    if (!def) return null;
    const now = live.find(([k]) => k === key)?.[1] ?? null;
    const points = days.map((day) => {
      if (day === today) return { day, value: now };
      const s = snaps.find((x) => x.key === key && x.day === day);
      return { day, value: s?.value == null ? null : Number(s.value) };
    });
    return { def, now, points };
  };
  return (
    <div className="space-y-8">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">Command Center</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">
            Your <span className="serif">team</span> today
          </h1>
        </div>
        <div className="w-full max-w-xs space-y-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">AI spend this month</span>
            <span className="font-medium">
              {usd(t.monthSpend)} / {usd(t.monthlyCap)}
            </span>
          </div>
          <Meter value={t.monthSpend} max={t.monthlyCap} />
        </div>
      </section>

      <section className="flex flex-wrap gap-2 text-sm">
        <Link href="/approvals" className={`rounded-full border px-4 py-1.5 hover:bg-muted ${waiting ? "border-[var(--purple)] bg-accent text-accent-foreground" : "bg-card"}`}>
          Approvals · {waiting} waiting
        </Link>
        <Link href="/inbox" className="rounded-full border bg-card px-4 py-1.5 hover:bg-muted">
          Inbox
        </Link>
        <Link href="/leads" className="rounded-full border bg-card px-4 py-1.5 hover:bg-muted">
          Leads
        </Link>
        <Link href="/tasks" className="rounded-full border bg-card px-4 py-1.5 hover:bg-muted">
          Tasks · {open?.n ?? 0} open
        </Link>
        <Link href={latest ? `/reports/${latest.kind}/${latest.periodKey}` : "/reports"} className="rounded-full border bg-card px-4 py-1.5 hover:bg-muted">
          {latest ? `Latest: ${latest.title}` : "Reports"}
        </Link>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="agent-cards">
        {agents.map((a, i) => (
          <Link
            key={a.id}
            href={`/agents/${a.id}`}
            className="group rounded-2xl border bg-card p-5 transition-shadow hover:shadow-md hover:ring-1 hover:ring-[var(--purple)]/40"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-xs text-muted-foreground">{ROMAN[i]}</p>
                <h2 className="text-lg font-semibold">{a.role}</h2>
              </div>
              {a.paused ? (
                <Badge variant="destructive">Paused</Badge>
              ) : a.activeRuns ? (
                <Badge>Working</Badge>
              ) : (
                <Badge variant="secondary">Idle</Badge>
              )}
            </div>
            <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{a.description}</p>
            <div className="mt-4 space-y-1.5 text-xs">
              <div className="flex justify-between text-muted-foreground">
                <span>This month</span>
                <span>
                  {usd(a.monthSpend)} / {usd(a.monthlyCap)}
                </span>
              </div>
              <Meter value={a.monthSpend} max={a.monthlyCap} />
            </div>
            {(() => {
              const h = headline(a.id);
              if (!h) return null;
              return (
                <div className="mt-4 flex items-end justify-between gap-3 border-t pt-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs text-muted-foreground">{h.def.label}</p>
                    <p className="text-lg font-semibold tabular-nums">{fmt(h.def.unit, h.now)}</p>
                  </div>
                  <Sparkline points={h.points} label={h.def.label} width={110} height={30} />
                </div>
              );
            })()}
            <p className="mt-3 truncate text-xs text-muted-foreground">
              {a.lastEvent ? `${timeAgo(a.lastEvent.at)} · ${a.lastEvent.message}` : "No activity yet"}
            </p>
          </Link>
        ))}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Live activity</h2>
          <RunTestButton hasModelKey={Boolean(process.env.ANTHROPIC_API_KEY)} />
        </div>
        <LiveLog initial={events} compact />
      </section>
    </div>
  );
}
