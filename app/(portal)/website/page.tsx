import { desc } from "drizzle-orm";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { websiteChanges } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Website" };

export default async function WebsitePage() {
  const rows = await db().select().from(websiteChanges).orderBy(desc(websiteChanges.updatedAt)).limit(100);
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">Website</span>
        </h1>
        <p className="text-sm text-muted-foreground">
          Changes the Website Manager proposed for odysense.com. Each pull request waits for you: open it, check the preview, then merge it from
          its approval. Code changes start as an issue that Claude Code turns into a pull request.
        </p>
      </div>
      <div className="overflow-x-auto rounded-2xl border bg-card" data-testid="website-changes">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-3">Change</th>
              <th className="p-3">Status</th>
              <th className="p-3">Rule checks</th>
              <th className="p-3">Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="p-3 text-muted-foreground">
                  Nothing yet. Give the Website Manager a task, or wait for Sunday&apos;s health check.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="p-3">
                  <a className="underline" href={r.url} target="_blank" rel="noreferrer">
                    {r.kind === "pr" ? "PR" : "Issue"} #{r.number}
                  </a>{" "}
                  {r.title}
                  {r.approvalId && (
                    <>
                      {" · "}
                      <Link className="text-muted-foreground underline" href={`/approvals/${r.approvalId}`}>
                        review
                      </Link>
                    </>
                  )}
                </td>
                <td className="p-3">
                  <Badge variant={r.status === "merged" ? "secondary" : "outline"}>{r.status}</Badge>
                </td>
                <td className="p-3 text-xs">{r.flags.length ? <span className="text-destructive">{r.flags.length} to review</span> : "passed"}</td>
                <td className="p-3 text-xs text-muted-foreground">{timeAgo(r.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
