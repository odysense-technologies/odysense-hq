import { gte } from "drizzle-orm";
import { Sparkline } from "@/components/hq/charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/lib/db";
import { kpiSnapshots } from "@/lib/db/schema";
import { computeAll, fmt, KPIS, targets, windowLabel, type KpiDef } from "@/lib/kpis";
import { qatarDay } from "@/lib/scheduler";
import { saveTarget } from "./actions";

export const metadata = { title: "KPIs" };

const GROUPS: { agent: KpiDef["agent"]; name: string }[] = [
  { agent: "ceo", name: "CEO" },
  { agent: "sales", name: "Sales" },
  { agent: "bd", name: "Business Development" },
  { agent: "marketing", name: "Marketing & SEO" },
  { agent: "website", name: "Website" },
  { agent: "delivery", name: "Delivery" },
  { agent: "cost", name: "Cost" },
];

const DAYS = 30;

function onTarget(d: KpiDef, v: number | null, t: number | undefined) {
  if (v === null || t === undefined) return null;
  return d.better === "up" ? v >= t : v <= t;
}

export default async function KpisPage() {
  const d = db();
  const today = qatarDay();
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - (DAYS - 1) * 86400_000).toISOString().slice(0, 10);
  const [now, t, snaps] = await Promise.all([computeAll(d, today), targets(d), d.select().from(kpiSnapshots).where(gte(kpiSnapshots.day, from))]);
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.parse(`${from}T12:00:00Z`) + i * 86400_000).toISOString().slice(0, 10));
  const series = (key: string) =>
    days.map((day) => {
      if (day === today) return { day, value: now[key] };
      const s = snaps.find((x) => x.key === key && x.day === day);
      return { day, value: s?.value == null ? null : Number(s.value) };
    });
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">KPIs</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Counted from HQ&apos;s own records, live for today and snapshotted every night at 23:30 (Qatar). Targets are yours to set; none are assumed.
        </p>
      </div>
      {GROUPS.map((g) => (
        <section key={g.agent} className="space-y-3">
          <h2 className="text-lg font-semibold">{g.name}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid={`kpis-${g.agent}`}>
            {KPIS.filter((k) => k.agent === g.agent).map((k) => {
              const v = now[k.key];
              const hit = onTarget(k, v, t[k.key]);
              return (
                <div key={k.key} className="space-y-2 rounded-2xl border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{k.label}</p>
                      <p className="text-xs text-muted-foreground">{windowLabel(k)}</p>
                    </div>
                    <p className={`text-2xl font-semibold tabular-nums ${hit === false ? "text-destructive" : ""}`} data-testid={`kpi-${k.key}`}>
                      {fmt(k.unit, v)}
                    </p>
                  </div>
                  <Sparkline points={series(k.key)} label={k.label} width={240} />
                  <form action={saveTarget} className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input type="hidden" name="key" value={k.key} />
                    <label className="flex items-center gap-2">
                      Target {k.better === "up" ? "≥" : "≤"}
                      <Input name="target" type="number" step="any" min="0" defaultValue={t[k.key] ?? ""} className="h-7 w-24" aria-label={`Target for ${k.label}`} />
                    </label>
                    <Button type="submit" size="sm" variant="ghost" className="h-7">
                      Save
                    </Button>
                    {hit !== null && <span className={hit ? "text-[var(--purple)]" : "text-destructive"}>{hit ? "on target" : "off target"}</span>}
                  </form>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
