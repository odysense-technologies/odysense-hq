import { Meter } from "@/components/hq/meter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/lib/db";
import { agentOverview, totals, usd } from "@/lib/portal-data";
import { saveBudget } from "./actions";

export const metadata = { title: "Budget" };

export default async function BudgetPage() {
  const d = db();
  const [agents, t] = await Promise.all([agentOverview(d), totals(d)]);
  const allocated = agents.reduce((s, a) => s + a.monthlyCap, 0);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">Budget</span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Monthly caps in USD, reset on the 1st (Qatar time). An agent pauses when it reaches its cap; every agent stops at the total cap.
        </p>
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
            <Input name="monthlyUsd" type="number" step="0.5" min="0" defaultValue={t.monthlyCap} className="w-28" />
          </label>
          <input type="hidden" name="dailyUsd" value="" />
          <Button type="submit" size="sm">
            Save
          </Button>
        </div>
      </form>

      <div className="space-y-3">
        {agents.map((a) => (
          <form key={a.id} action={saveBudget} className="rounded-2xl border bg-card p-5">
            <input type="hidden" name="agentId" value={a.id} />
            <div className="flex flex-wrap items-end gap-4">
              <div className="min-w-48 flex-1 space-y-1.5">
                <p className="text-sm font-medium">
                  {a.role} {a.paused && <span className="text-destructive">(paused)</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  Month {usd(a.monthSpend)} · today {usd(a.daySpend)}
                </p>
                <Meter value={a.monthSpend} max={a.monthlyCap} />
              </div>
              <label className="space-y-1 text-xs text-muted-foreground">
                Monthly
                <Input name="monthlyUsd" type="number" step="0.5" min="0" defaultValue={a.monthlyCap} className="w-28" />
              </label>
              <label className="space-y-1 text-xs text-muted-foreground">
                Daily (optional)
                <Input name="dailyUsd" type="number" step="0.1" min="0" defaultValue={a.dailyCap ?? ""} className="w-28" />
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
