import { asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConsentForm, LogActivityForm, OptOutForm, StageForm } from "@/components/hq/crm-forms";
import { suppressedOf } from "@/lib/crm";
import { db } from "@/lib/db";
import { activities, companies, contacts } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = db();
  const [c] = await d.select().from(companies).where(eq(companies.id, id));
  if (!c) notFound();
  const [people, history] = await Promise.all([
    d.select().from(contacts).where(eq(contacts.companyId, id)).orderBy(asc(contacts.createdAt)),
    d.select().from(activities).where(eq(activities.companyId, id)).orderBy(desc(activities.at)).limit(50),
  ]);
  const blocked = await suppressedOf(d, { emails: people.map((p) => p.email), phones: [c.phone, ...people.map((p) => p.phone)], domains: [c.domain] });
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/crm" className="text-sm text-muted-foreground hover:underline">
        ← CRM
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[c.industry, c.city, c.country?.toUpperCase()].filter(Boolean).join(" · ")}
          {c.website && (
            <>
              {" · "}
              <a className="underline" href={/^https?:/.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noreferrer">
                {c.domain ?? c.website}
              </a>
            </>
          )}
          {c.phone && ` · ${c.phone}`} · from {c.source}
        </p>
        <div className="flex items-center gap-3 pt-2">
          <StageForm companyId={c.id} stage={c.stage} />
          {c.score !== null && <span className="text-sm">Score {c.score}/100</span>}
        </div>
        {blocked.length > 0 && <p className="text-sm text-destructive">Opted out: {blocked.map((b) => b.value).join(", ")}</p>}
      </div>

      {(c.scoreReason || c.nextAction || c.notes) && (
        <section className="space-y-2 rounded-2xl border bg-card p-5 text-sm">
          {c.nextAction && <p>Next: {c.nextAction}</p>}
          {c.scoreReason && <p className="text-muted-foreground">{c.scoreReason}</p>}
          {c.notes && <p className="whitespace-pre-wrap text-muted-foreground">{c.notes}</p>}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Signals</h2>
        {c.signals.length === 0 && <p className="text-sm text-muted-foreground">None recorded.</p>}
        <ul className="space-y-1 text-sm">
          {c.signals.map((s, i) => (
            <li key={i}>
              <span className="font-medium">{s.type.replaceAll("_", " ")}</span>: {s.detail}{" "}
              {s.url && (
                <a className="text-muted-foreground underline" href={s.url} target="_blank" rel="noreferrer">
                  source
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">People</h2>
        {people.length === 0 && <p className="text-sm text-muted-foreground">No one yet: use the business line.</p>}
        {people.map((p) => (
          <div key={p.id} className="space-y-1 rounded-2xl border bg-card p-4 text-sm" data-testid="contact">
            <p>
              <span className="font-medium">{p.name}</span>
              {p.role && ` · ${p.role}`}
              {p.phone && ` · ${p.phone}`}
              {p.email && ` · ${p.email}`}
            </p>
            <p className="text-xs text-muted-foreground">
              {p.consent === "none"
                ? "No email consent: call, visit or introduction only."
                : `${p.consent === "inbound" ? "Contacted us" : "Opted in"}: ${p.consentSource}, ${p.consentAt?.toISOString().slice(0, 10)}. May be emailed (you send each one).`}
              {p.sourceUrl && (
                <>
                  {" "}
                  <a className="underline" href={p.sourceUrl} target="_blank" rel="noreferrer">
                    found here
                  </a>
                </>
              )}
            </p>
            <ConsentForm contactId={p.id} consent={p.consent} />
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Log an outcome</h2>
        <LogActivityForm companyId={c.id} />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">History</h2>
        <ul className="space-y-1 text-sm" data-testid="history">
          {history.map((a) => (
            <li key={a.id}>
              <span className="text-xs text-muted-foreground">
                {timeAgo(a.at)} · {a.kind} · {a.by}
              </span>{" "}
              {a.summary}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">They asked not to be contacted?</h2>
        <OptOutForm defaultKind={c.domain ? "domain" : "phone"} defaultValue={c.domain ?? c.phone ?? ""} />
      </section>
    </div>
  );
}
