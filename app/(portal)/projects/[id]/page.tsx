import { asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChangeRequestActions, MilestoneActions, MilestoneForm, ProjectForm } from "@/components/hq/project-forms";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { changeRequests, milestones, projects, qaChecklists, requirements, risks } from "@/lib/db/schema";
import { qatarDay } from "@/lib/scheduler";

const qar = (v: string | null) => (v === null ? null : `QAR ${Number(v).toLocaleString("en-US")}`);
const ICON: Record<string, string> = { pass: "✅", fail: "❌", na: "➖", pending: "⏳" };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = db();
  const [p] = await d.select().from(projects).where(eq(projects.id, id));
  if (!p) notFound();
  const [ms, rq, cr, qa, rk] = await Promise.all([
    d.select().from(milestones).where(eq(milestones.projectId, id)).orderBy(asc(milestones.position), asc(milestones.dueDate)),
    d.select().from(requirements).where(eq(requirements.projectId, id)).orderBy(asc(requirements.createdAt)),
    d.select().from(changeRequests).where(eq(changeRequests.projectId, id)).orderBy(desc(changeRequests.createdAt)),
    d.select().from(qaChecklists).where(eq(qaChecklists.projectId, id)).orderBy(desc(qaChecklists.createdAt)),
    d.select().from(risks).where(eq(risks.projectId, id)).orderBy(desc(risks.createdAt)),
  ]);
  const today = qatarDay();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/projects" className="text-sm text-muted-foreground hover:underline">
        ← Projects
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{p.name}</h1>
        <p className="text-sm text-muted-foreground">
          {p.clientName} · <Badge variant="outline">{p.status.replace("_", " ")}</Badge> {p.dueDate && ` · due ${p.dueDate}`}
          {p.valueQar && ` · ${qar(p.valueQar)}`}
        </p>
      </div>

      <section className="space-y-2" data-testid="milestones">
        <h2 className="text-sm font-semibold">Milestones</h2>
        {ms.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
        <ul className="divide-y rounded-2xl border bg-card text-sm">
          {ms.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span>
                {m.status === "done" ? "✅" : m.dueDate && m.dueDate < today ? "🔴" : m.status === "in_progress" ? "🟡" : "⚪"} {m.title}
                <span className="text-xs text-muted-foreground">
                  {m.dueDate && ` · ${m.dueDate}`}
                  {m.paymentQar && ` · ${qar(m.paymentQar)} ${m.paid ? "paid" : "unpaid"}`}
                </span>
              </span>
              <MilestoneActions id={m.id} status={m.status} paid={m.paid} hasPayment={m.paymentQar !== null} />
            </li>
          ))}
        </ul>
        <MilestoneForm projectId={p.id} />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Requirements</h2>
        {rq.length === 0 && <p className="text-sm text-muted-foreground">Delivery adds them from the scope.</p>}
        <ul className="space-y-1 text-sm">
          {rq.map((r) => (
            <li key={r.id} className={r.status === "dropped" ? "text-muted-foreground line-through" : ""}>
              <span className="font-mono text-xs">{r.ref}</span> {r.status === "done" && "✅ "}
              {r.text}
              {r.source === "change_request" && <span className="text-xs text-muted-foreground"> (change request)</span>}
            </li>
          ))}
        </ul>
      </section>

      {cr.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Change requests</h2>
          <ul className="space-y-2 text-sm">
            {cr.map((c) => (
              <li key={c.id} className="rounded-2xl border bg-card p-3">
                <span className="font-medium">{c.title}</span> <Badge variant="outline">{c.status}</Badge>
                <p className="text-muted-foreground">{c.detail}</p>
                {c.impact && <p className="text-xs">Impact: {c.impact}</p>}
                <ChangeRequestActions id={c.id} status={c.status} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {qa.map((q) => (
        <section key={q.id} className="space-y-2">
          <h2 className="text-sm font-semibold">
            QA: {q.release}{" "}
            <span className="font-normal text-muted-foreground">
              ({q.items.filter((i) => i.status === "pass").length}/{q.items.length} passed, {q.items.filter((i) => i.status === "fail").length} failed)
            </span>
          </h2>
          <ul className="space-y-0.5 text-xs">
            {q.items.map((i, n) => (
              <li key={n}>
                {ICON[i.status]} <span className="text-muted-foreground">{i.area}:</span> {i.check}
                {i.note && <span className="text-muted-foreground"> · {i.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {rk.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Risks</h2>
          <ul className="space-y-1 text-sm">
            {rk.map((r) => (
              <li key={r.id} className={r.status === "closed" ? "text-muted-foreground line-through" : ""}>
                {r.title} <span className="text-xs text-muted-foreground">(likelihood {r.likelihood}, impact {r.impact})</span>
                {r.mitigation && <div className="text-xs text-muted-foreground">Mitigation: {r.mitigation}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.notes && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Notes</h2>
          <pre className="whitespace-pre-wrap font-sans text-sm text-muted-foreground">{p.notes}</pre>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Edit project</h2>
        <ProjectForm project={p} />
      </section>
    </div>
  );
}
