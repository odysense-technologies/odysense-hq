import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OutcomeForm } from "@/components/hq/crm-forms";
import { db } from "@/lib/db";
import { callListItems, callLists, companies, contacts } from "@/lib/db/schema";

const CHANNEL: Record<string, string> = { phone: "📞 Call", visit: "🚶 Visit", event: "🎪 At an event", introduction: "🤝 Ask for an introduction" };

export default async function CallListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = db();
  const [list] = await d.select().from(callLists).where(eq(callLists.id, id));
  if (!list) notFound();
  const items = await d.select().from(callListItems).where(eq(callListItems.listId, id)).orderBy(asc(callListItems.position));
  const ids = items.map((i) => i.companyId);
  const cids = items.map((i) => i.contactId).filter((x): x is string => Boolean(x));
  const [cos, people] = await Promise.all([
    ids.length ? d.select().from(companies).where(inArray(companies.id, ids)) : [],
    cids.length ? d.select().from(contacts).where(inArray(contacts.id, cids)) : [],
  ]);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/crm" className="text-sm text-muted-foreground hover:underline">
        ← CRM
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{list.title}</h1>
      <div className="space-y-3">
        {items.map((it) => {
          const c = cos.find((x) => x.id === it.companyId);
          const p = people.find((x) => x.id === it.contactId);
          return (
            <div key={it.id} className="space-y-2 rounded-2xl border bg-card p-5 text-sm" data-testid="call-item">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link className="font-medium underline" href={`/crm/${it.companyId}`}>
                  {c?.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {CHANNEL[it.channel] ?? it.channel}
                  {p ? ` · ${p.name}${p.role ? `, ${p.role}` : ""}${p.phone ? ` · ${p.phone}` : ""}` : c?.phone ? ` · ${c.phone}` : ""}
                </span>
              </div>
              <p className="whitespace-pre-wrap">{it.talkingPoints}</p>
              <OutcomeForm itemId={it.id} outcome={it.outcome} note={it.outcomeNote} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
