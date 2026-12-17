import { desc, eq, sql } from "drizzle-orm";
import Link from "next/link";
import { ImportCsvForm } from "@/components/hq/crm-forms";
import { Badge } from "@/components/ui/badge";
import { STAGES } from "@/lib/crm";
import { db } from "@/lib/db";
import { callListItems, callLists, companies } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "CRM" };

export default async function CrmPage({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const { stage } = await searchParams;
  const filter = STAGES.includes(stage as (typeof STAGES)[number]) ? stage! : null;
  const d = db();
  const [rows, lists, counts] = await Promise.all([
    d
      .select()
      .from(companies)
      .where(filter ? eq(companies.stage, filter) : undefined)
      .orderBy(sql`${companies.score} desc nulls last`, desc(companies.updatedAt))
      .limit(200),
    d
      .select({ id: callLists.id, title: callLists.title, status: callLists.status, createdAt: callLists.createdAt, total: sql<number>`count(${callListItems.id})::int`, open: sql<number>`count(*) filter (where ${callListItems.outcome} = 'pending')::int` })
      .from(callLists)
      .leftJoin(callListItems, eq(callListItems.listId, callLists.id))
      .groupBy(callLists.id)
      .orderBy(desc(callLists.createdAt))
      .limit(10),
    d.select({ stage: companies.stage, n: sql<number>`count(*)::int` }).from(companies).groupBy(companies.stage),
  ]);
  const n = (s: string) => counts.find((c) => c.stage === s)?.n ?? 0;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">CRM</span>
        </h1>
        <Link className="text-sm underline" href="/crm/opt-outs">
          Opt-out list
        </Link>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Call lists</h2>
        <p className="text-sm text-muted-foreground">From Sales: who to phone, visit or meet, and what to say. Log each outcome; meetings and interest go to BD.</p>
        <div className="space-y-2" data-testid="call-lists">
          {lists.length === 0 && <p className="text-sm text-muted-foreground">No call lists yet. Sales makes one every Sunday.</p>}
          {lists.map((l) => (
            <Link key={l.id} href={`/crm/calls/${l.id}`} className="flex items-center justify-between rounded-2xl border bg-card p-4 text-sm hover:bg-muted">
              <span>{l.title}</span>
              <span className="text-xs text-muted-foreground">
                {l.open ? `${l.open} of ${l.total} to do` : `all ${l.total} done`} · {timeAgo(l.createdAt)}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Companies</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link href="/crm" className={!filter ? "font-semibold underline" : "underline"}>
            all
          </Link>
          {STAGES.map((s) => (
            <Link key={s} href={`/crm?stage=${s}`} className={filter === s ? "font-semibold underline" : "underline"}>
              {s.replaceAll("_", " ")} ({n(s)})
            </Link>
          ))}
        </div>
        <div className="overflow-x-auto rounded-2xl border bg-card" data-testid="companies">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-3">Company</th>
                <th className="p-3">Where</th>
                <th className="p-3">Score</th>
                <th className="p-3">Signals</th>
                <th className="p-3">Stage</th>
                <th className="p-3">Next</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-3 text-muted-foreground">
                    No companies yet. Import a Sellbird CSV below, or wait for Sales&apos; research.
                  </td>
                </tr>
              )}
              {rows.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-3">
                    <Link className="underline" href={`/crm/${c.id}`}>
                      {c.name}
                    </Link>
                    {c.domain && <div className="text-xs text-muted-foreground">{c.domain}</div>}
                  </td>
                  <td className="p-3 text-xs">{[c.city, c.country?.toUpperCase()].filter(Boolean).join(", ")}</td>
                  <td className="p-3">{c.score ?? "–"}</td>
                  <td className="p-3 text-xs">{c.signals.map((s) => s.type).slice(0, 3).join(", ")}</td>
                  <td className="p-3">
                    <Badge variant="outline">{c.stage.replaceAll("_", " ")}</Badge>
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{c.nextAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Import</h2>
        <p className="text-sm text-muted-foreground">
          A CSV from Sellbird (<span className="font-mono">sellbird companies</span> or <span className="font-mono">sellbird export</span>) or any sheet with company,
          website, city, phone and signals columns. Duplicates are matched by website or name and city; opted-out entries are skipped; imported people are never
          emailed.
        </p>
        <ImportCsvForm />
      </section>
    </div>
  );
}
