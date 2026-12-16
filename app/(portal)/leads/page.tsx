import { desc } from "drizzle-orm";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Leads" };

export default async function LeadsPage() {
  const rows = await db().select().from(leads).orderBy(desc(leads.receivedAt)).limit(200);
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Leads</span>
      </h1>
      <p className="text-sm text-muted-foreground">From the website forms and from email, newest first.</p>
      <div className="divide-y rounded-2xl border bg-card" data-testid="leads">
        {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No leads yet.</p>}
        {rows.map((l) => (
          <div key={l.id} className="space-y-1 px-5 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{l.name || l.email || l.phone || "Unnamed"}</span>
              <Badge variant="outline">{l.source}</Badge>
              {l.service && <Badge variant="secondary">{l.service}</Badge>}
              <span className="text-xs text-muted-foreground">{timeAgo(l.receivedAt)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {[l.company, l.email, l.phone, l.page].filter(Boolean).join(" · ")}
              {l.threadId && (
                <>
                  {" · "}
                  <Link className="underline" href={`/inbox/${l.threadId}`}>
                    thread
                  </Link>
                </>
              )}
            </p>
            {l.message && <p className="line-clamp-3 text-muted-foreground">{l.message}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
