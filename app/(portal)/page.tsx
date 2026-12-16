import Link from "next/link";
import { RunTestButton } from "@/components/hq/agent-actions";
import { LiveLog } from "@/components/hq/live-log";
import { Meter } from "@/components/hq/meter";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { agentOverview, recentEvents, timeAgo, totals, usd } from "@/lib/portal-data";

export const metadata = { title: "Command Center" };

const ROMAN = ["i.", "ii.", "iii.", "iv.", "v.", "vi."];

export default async function CommandCenter() {
  const d = db();
  const [agents, t, events] = await Promise.all([agentOverview(d), totals(d), recentEvents(d, 40)]);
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
