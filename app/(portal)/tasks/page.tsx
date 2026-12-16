import { desc, inArray } from "drizzle-orm";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Tasks" };

const PRIORITY = { 1: "High", 2: "Normal", 3: "Low" } as Record<number, string>;

export default async function TasksPage() {
  const d = db();
  const [open, closed] = await Promise.all([
    d.select().from(tasks).where(inArray(tasks.status, ["open", "in_progress", "blocked"])).orderBy(tasks.priority, desc(tasks.updatedAt)).limit(100),
    d.select().from(tasks).where(inArray(tasks.status, ["done", "cancelled"])).orderBy(desc(tasks.updatedAt)).limit(20),
  ]);
  const Row = ({ t }: { t: (typeof open)[number] }) => (
    <li id={t.id} className="space-y-1 px-5 py-3 text-sm target:bg-accent">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t.title}</span>
        <Badge variant={t.status === "blocked" ? "destructive" : t.status === "done" ? "secondary" : "outline"}>{t.status.replace("_", " ")}</Badge>
        {t.priority === 1 && <Badge>High</Badge>}
      </div>
      <p className="text-xs text-muted-foreground">
        {t.assigneeAgentId ?? "unassigned"} · {PRIORITY[t.priority]} · updated {timeAgo(t.updatedAt)}
        {t.dueAt ? ` · due ${t.dueAt.toISOString().slice(0, 10)}` : ""}
        {t.createdByAgentId ? ` · from ${t.createdByAgentId}` : ""}
      </p>
      {t.detail && <p className="text-muted-foreground">{t.detail}</p>}
    </li>
  );
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Tasks</span>
      </h1>
      <p className="text-sm text-muted-foreground">Work the CEO has assigned. The other agents start picking these up in the next phases.</p>
      <ul className="divide-y rounded-2xl border bg-card" data-testid="open-tasks">
        {open.length === 0 && <li className="px-5 py-6 text-center text-sm text-muted-foreground">No open tasks.</li>}
        {open.map((t) => (
          <Row key={t.id} t={t} />
        ))}
      </ul>
      {closed.length > 0 && (
        <>
          <h2 className="text-lg font-semibold">Recently closed</h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {closed.map((t) => (
              <Row key={t.id} t={t} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
