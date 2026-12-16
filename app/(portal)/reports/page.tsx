import { desc } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/lib/db";
import { reports } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const rows = await db().select().from(reports).orderBy(desc(reports.createdAt)).limit(60);
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Reports</span>
      </h1>
      <p className="text-sm text-muted-foreground">Morning briefs (Sunday to Thursday, 07:45) and weekly reports (Sunday, 08:00), written by the CEO.</p>
      <div className="divide-y rounded-2xl border bg-card">
        {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No reports yet. The first brief arrives on the next working morning.</p>}
        {rows.map((r) => (
          <Link key={r.id} href={`/reports/${r.kind}/${r.periodKey}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/50">
            <span className="font-medium">{r.title}</span>
            <span className="text-xs text-muted-foreground">{timeAgo(r.createdAt)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
