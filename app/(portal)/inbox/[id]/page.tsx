import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ThreadView } from "@/components/hq/thread-view";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { approvals, emailMessages, emailThreads } from "@/lib/db/schema";

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = db();
  const [t] = await d.select().from(emailThreads).where(eq(emailThreads.id, id));
  if (!t) notFound();
  const [msgs, drafts] = await Promise.all([
    d.select().from(emailMessages).where(eq(emailMessages.threadId, id)).orderBy(asc(emailMessages.sentAt)),
    d.select().from(approvals).where(and(eq(approvals.threadId, id), eq(approvals.kind, "email"))),
  ]);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/inbox" className="text-sm text-muted-foreground hover:underline">
        ← Inbox
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{t.subject}</h1>
      <div className="flex flex-wrap gap-1.5">
        {t.category && <Badge>{t.category}</Badge>}
        {t.urgent && <Badge variant="destructive">urgent</Badge>}
        <Badge variant="secondary">{t.status.replace("_", " ")}</Badge>
      </div>
      {t.summary && <p className="text-sm text-muted-foreground">{t.summary}</p>}
      {drafts.length > 0 && (
        <ul className="space-y-1 text-sm">
          {drafts.map((a) => (
            <li key={a.id}>
              <Link className="underline" href={`/approvals/${a.id}`}>
                Draft reply ({a.status})
              </Link>
            </li>
          ))}
        </ul>
      )}
      <ThreadView messages={msgs} />
    </div>
  );
}
