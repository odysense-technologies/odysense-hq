import { desc } from "drizzle-orm";
import Link from "next/link";
import { OptOutForm } from "@/components/hq/crm-forms";
import { db } from "@/lib/db";
import { suppressionList } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Opt-outs" };

export default async function OptOutsPage() {
  const rows = await db().select().from(suppressionList).orderBy(desc(suppressionList.createdAt)).limit(500);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/crm" className="text-sm text-muted-foreground hover:underline">
        ← CRM
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Opt-out list</h1>
      <p className="text-sm text-muted-foreground">
        Permanent. Nothing unprompted is emailed to these addresses or domains, and they never appear on a call list. Replies containing &quot;unsubscribe&quot; or
        &quot;stop emailing me&quot; are added automatically.
      </p>
      <OptOutForm />
      <ul className="divide-y rounded-2xl border bg-card text-sm" data-testid="opt-outs">
        {rows.length === 0 && <li className="p-3 text-muted-foreground">No one yet.</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap justify-between gap-2 p-3">
            <span>
              <span className="font-mono">{r.value}</span> <span className="text-xs text-muted-foreground">({r.kind})</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {r.reason} · {r.source} · {timeAgo(r.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
