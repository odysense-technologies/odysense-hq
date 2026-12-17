import { asc, inArray } from "drizzle-orm";
import Link from "next/link";
import { ProjectForm } from "@/components/hq/project-forms";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { milestones, projects, risks } from "@/lib/db/schema";
import { qatarDay } from "@/lib/scheduler";

export const metadata = { title: "Projects" };

export default async function ProjectsPage() {
  const d = db();
  const ps = await d.select().from(projects).orderBy(asc(projects.status), asc(projects.dueDate));
  const ids = ps.map((p) => p.id);
  const [ms, rs] = ids.length
    ? await Promise.all([
        d.select().from(milestones).where(inArray(milestones.projectId, ids)).orderBy(asc(milestones.dueDate)),
        d.select().from(risks).where(inArray(risks.projectId, ids)),
      ])
    : [[], []];
  const today = qatarDay();
  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Projects</span>
      </h1>
      <div className="overflow-x-auto rounded-2xl border bg-card" data-testid="projects">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-3">Project</th>
              <th className="p-3">Status</th>
              <th className="p-3">Next milestone</th>
              <th className="p-3">Due</th>
              <th className="p-3">Open risks</th>
            </tr>
          </thead>
          <tbody>
            {ps.length === 0 && (
              <tr>
                <td colSpan={5} className="p-3 text-muted-foreground">
                  No projects yet. Add your first one below; the Delivery agent takes it from there.
                </td>
              </tr>
            )}
            {ps.map((p) => {
              const next = ms.find((m) => m.projectId === p.id && m.status !== "done");
              const late = next?.dueDate && next.dueDate < today;
              return (
                <tr key={p.id} className="border-t">
                  <td className="p-3">
                    <Link className="underline" href={`/projects/${p.id}`}>
                      {p.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">{p.clientName}</div>
                  </td>
                  <td className="p-3">
                    <Badge variant="outline">{p.status.replace("_", " ")}</Badge>
                  </td>
                  <td className={`p-3 text-xs ${late ? "text-destructive" : ""}`}>{next ? `${next.title}${next.dueDate ? ` · ${next.dueDate}` : ""}${late ? " (late)" : ""}` : "–"}</td>
                  <td className="p-3 text-xs">{p.dueDate ?? "–"}</td>
                  <td className="p-3 text-xs">{rs.filter((r) => r.projectId === p.id && r.status === "open").length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Add a project</h2>
        <ProjectForm />
      </section>
    </div>
  );
}
