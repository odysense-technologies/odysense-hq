import { desc } from "drizzle-orm";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { emailThreads } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Inbox" };

const ORDER = ["needs_reply", "open", "answered", "closed"];

export default async function InboxPage() {
  const rows = await db().select().from(emailThreads).orderBy(desc(emailThreads.lastMessageAt)).limit(150);
  rows.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.urgent === b.urgent ? 0 : a.urgent ? -1 : 1));
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Inbox</span>
      </h1>
      <p className="text-sm text-muted-foreground">
        The BD mailbox, read every 5 minutes and sorted by the BD agent. Threads Sarah has answered herself are marked as answered.
      </p>
      <div className="divide-y rounded-2xl border bg-card" data-testid="threads">
        {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No mail yet. Check the mailbox from Settings.</p>}
        {rows.map((t) => (
          <Link key={t.id} href={`/inbox/${t.id}`} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/50">
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-medium">{t.subject}</p>
              <p className="truncate text-xs text-muted-foreground">
                {t.counterpartName ? `${t.counterpartName} · ` : ""}
                {t.counterpart} · {timeAgo(t.lastMessageAt)}
              </p>
              {t.summary && <p className="truncate text-xs text-muted-foreground">{t.summary}</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {t.urgent && <Badge variant="destructive">urgent</Badge>}
              {t.category ? <Badge variant={t.category === "lead" ? "default" : "outline"}>{t.category}</Badge> : <Badge variant="outline">sorting…</Badge>}
              <Badge variant="secondary">{t.status === "answered" ? `answered${t.answeredBy ? ` by ${t.answeredBy}` : ""}` : t.status.replace("_", " ")}</Badge>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
