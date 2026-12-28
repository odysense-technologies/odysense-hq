import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { agentDef } from "@/lib/agents/registry";
import { db } from "@/lib/db";
import { runSteps, runs, usageCosts } from "@/lib/db/schema";
import { timeAgo, usd } from "@/lib/portal-data";

const ms = (a: Date, b: Date | null) => (b ? `${((b.getTime() - a.getTime()) / 1000).toFixed(1)} s` : "running");

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = db();
  const [r] = await d.select().from(runs).where(eq(runs.id, id));
  if (!r) notFound();
  const [steps, usage] = await Promise.all([
    d.select().from(runSteps).where(eq(runSteps.runId, id)).orderBy(asc(runSteps.seq)),
    d.select().from(usageCosts).where(eq(usageCosts.runId, id)).orderBy(asc(usageCosts.createdAt)),
  ]);
  const tokens = usage.reduce((s, u) => ({ input: s.input + u.inputTokens, output: s.output + u.outputTokens, cached: s.cached + u.cacheReadTokens }), { input: 0, output: 0, cached: 0 });
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href={`/agents/${r.agentId}`} className="text-sm text-muted-foreground hover:underline">
        ← {agentDef(r.agentId)?.role ?? r.agentId}
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Run {r.id.slice(0, 8)}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant={r.status === "completed" ? "secondary" : r.status === "failed" || r.status === "stopped" ? "destructive" : "default"}>{r.status}</Badge>
          {r.trigger} · {timeAgo(r.createdAt)} · {r.stepCount} steps · {usd(Number(r.costUsd))} · {tokens.input.toLocaleString("en-US")} in /{" "}
          {tokens.output.toLocaleString("en-US")} out / {tokens.cached.toLocaleString("en-US")} cached tokens
          {r.startedAt && ` · ${ms(r.startedAt, r.finishedAt)}`}
        </p>
        {(r.stopReason || r.error) && <p className="text-sm text-destructive">{r.error ?? r.stopReason}</p>}
      </div>
      <ol className="space-y-2" data-testid="run-steps">
        {steps.length === 0 && <li className="text-sm text-muted-foreground">No steps recorded.</li>}
        {steps.map((s) => (
          <li key={s.id} className="rounded-2xl border bg-card p-4 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <span className="font-mono text-xs text-muted-foreground">{s.seq}.</span> <span className="font-medium">{s.name}</span>{" "}
                <Badge variant={s.status === "completed" ? "outline" : s.status === "running" ? "default" : "destructive"}>{s.status}</Badge>
              </span>
              <span className="text-xs text-muted-foreground">{ms(s.startedAt, s.finishedAt)}</span>
            </div>
            {s.detail != null && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">Details</summary>
                <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-3 text-[11px] leading-relaxed whitespace-pre-wrap">{JSON.stringify(s.detail, null, 2).slice(0, 20_000)}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
