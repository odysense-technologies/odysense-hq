import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PauseToggle, RunTestButton } from "@/components/hq/agent-actions";
import { LiveLog } from "@/components/hq/live-log";
import { Meter } from "@/components/hq/meter";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { agentPromptVersions } from "@/lib/db/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { activatePrompt, savePrompt } from "./actions";
import { agentOverview, recentEvents, recentRuns, timeAgo, usd } from "@/lib/portal-data";

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = db();
  const a = (await agentOverview(d)).find((x) => x.id === id);
  if (!a) notFound();
  const [runs, events, versions] = await Promise.all([
    recentRuns(d, id),
    recentEvents(d, 50, id),
    d.select().from(agentPromptVersions).where(eq(agentPromptVersions.agentId, id)).orderBy(desc(agentPromptVersions.version)).limit(20),
  ]);
  const prompt = versions.find((v) => v.active);
  return (
    <div className="space-y-8">
      <div>
        <Link href="/" className="text-sm text-muted-foreground hover:underline">
          ← Command Center
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-semibold tracking-tight">{a.role}</h1>
          <div className="flex items-center gap-2">
            {a.paused && <Badge variant="destructive">Paused</Badge>}
            <PauseToggle agentId={a.id} paused={a.paused} />
          </div>
        </div>
        <p className="mt-1 text-muted-foreground">{a.description}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-muted-foreground">Model</p>
          <p className="mt-1 font-mono">{a.model}</p>
          <p className="mt-1 text-xs text-muted-foreground">Effort: {a.effort}</p>
        </div>
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-muted-foreground">This month</p>
          <p className="mt-1 font-medium">
            {usd(a.monthSpend)} of {usd(a.monthlyCap)}
          </p>
          <Meter className="mt-2" value={a.monthSpend} max={a.monthlyCap} />
        </div>
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-muted-foreground">Tools allowed</p>
          <p className="mt-1 font-mono text-xs">{a.toolAllowlist.join(", ") || "none"}</p>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Runs</h2>
          <RunTestButton agentId={a.id} hasModelKey={Boolean(process.env.ANTHROPIC_API_KEY)} />
        </div>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 font-normal">Started</th>
                <th className="px-4 py-2 font-normal">Trigger</th>
                <th className="px-4 py-2 font-normal">Status</th>
                <th className="px-4 py-2 font-normal">Steps</th>
                <th className="px-4 py-2 font-normal">Cost</th>
              </tr>
            </thead>
            <tbody>
              {runs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                    No runs yet.
                  </td>
                </tr>
              )}
              {runs.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <Link className="underline" href={`/runs/${r.id}`}>
                      {timeAgo(r.createdAt)}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{r.trigger}</td>
                  <td className="px-4 py-2">
                    <Badge variant={r.status === "completed" ? "secondary" : r.status === "stopped" || r.status === "failed" ? "destructive" : "default"}>{r.status}</Badge>
                    {r.stopReason && <span className="ml-2 text-xs text-muted-foreground">{r.stopReason}</span>}
                  </td>
                  <td className="px-4 py-2">{r.stepCount}</td>
                  <td className="px-4 py-2">{usd(Number(r.costUsd))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Activity</h2>
        <LiveLog initial={events} agentId={a.id} compact />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          System prompt {prompt && <span className="text-sm font-normal text-muted-foreground">v{prompt.version} active</span>}
        </h2>
        <form action={savePrompt} className="space-y-2">
          <input type="hidden" name="agentId" value={a.id} />
          <Textarea name="prompt" defaultValue={prompt?.systemPrompt ?? ""} rows={18} className="font-mono text-xs" aria-label="System prompt" />
          <div className="flex flex-wrap items-center gap-2">
            <Input name="note" placeholder="What changed (optional)" className="max-w-sm" />
            <Button type="submit" size="sm">
              Save as new version
            </Button>
          </div>
        </form>
        {versions.length > 1 && (
          <div className="divide-y rounded-xl border bg-card text-sm">
            {versions.map((v) => (
              <form key={v.id} action={activatePrompt} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <input type="hidden" name="agentId" value={a.id} />
                <input type="hidden" name="version" value={v.version} />
                <span>
                  v{v.version} · {v.createdBy} · {timeAgo(v.createdAt)}
                  {v.note && <span className="text-muted-foreground"> · {v.note}</span>}
                </span>
                {v.active ? (
                  <Badge variant="secondary">Active</Badge>
                ) : (
                  <Button type="submit" size="xs" variant="outline">
                    Activate
                  </Button>
                )}
              </form>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
