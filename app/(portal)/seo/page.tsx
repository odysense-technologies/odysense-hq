import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { db } from "@/lib/db";
import { aeoChecks, contentItems, reports, seoKeywords, seoSnapshots } from "@/lib/db/schema";

export const metadata = { title: "SEO" };

export default async function SeoPage() {
  const d = db();
  const [kws, snaps, aeo, content, [latestSeo]] = await Promise.all([
    d.select().from(seoKeywords).orderBy(seoKeywords.keyword),
    d.select().from(seoSnapshots).orderBy(desc(seoSnapshots.periodEnd)).limit(1000),
    d.select().from(aeoChecks).orderBy(desc(aeoChecks.createdAt)).limit(20),
    d.select().from(contentItems).orderBy(desc(contentItems.updatedAt)).limit(40),
    d.select().from(reports).where(eq(reports.kind, "seo_report")).orderBy(desc(reports.createdAt)).limit(1),
  ]);
  const rows = kws.map((k) => {
    const s = snaps.filter((x) => x.keywordId === k.id);
    return { k, now: s[0], prev: s[1] };
  });
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          <span className="serif">SEO</span>
        </h1>
        {latestSeo && (
          <Link className="text-sm underline" href={`/reports/seo_report/${latestSeo.periodKey}`}>
            Latest SEO report: {latestSeo.title}
          </Link>
        )}
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Tracked keywords</h2>
        <p className="text-sm text-muted-foreground">Search Console, last 28 days, snapshot every Sunday by the Marketing agent.</p>
        <div className="overflow-x-auto rounded-2xl border bg-card" data-testid="keywords">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 font-normal">Keyword</th>
                <th className="px-4 py-2 font-normal">Market</th>
                <th className="px-4 py-2 font-normal">Position</th>
                <th className="px-4 py-2 font-normal">Change</th>
                <th className="px-4 py-2 font-normal">Impressions</th>
                <th className="px-4 py-2 font-normal">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                    No keywords yet: the first weekly SEO review picks them.
                  </td>
                </tr>
              )}
              {rows.map(({ k, now, prev }) => {
                const p = now?.position == null ? null : Number(now.position);
                const q = prev?.position == null ? null : Number(prev.position);
                const delta = p !== null && q !== null ? Math.round((q - p) * 10) / 10 : null;
                return (
                  <tr key={k.id} className="border-b last:border-0">
                    <td className="px-4 py-2">{k.keyword}</td>
                    <td className="px-4 py-2 uppercase text-muted-foreground">{k.market}</td>
                    <td className="px-4 py-2">{p ?? "–"}</td>
                    <td className={`px-4 py-2 ${delta === null ? "" : delta > 0 ? "text-[var(--success)]" : delta < 0 ? "text-destructive" : ""}`}>
                      {delta === null ? "–" : delta > 0 ? `▲ ${delta}` : delta < 0 ? `▼ ${-delta}` : "="}
                    </td>
                    <td className="px-4 py-2">{now?.impressions ?? "–"}</td>
                    <td className="px-4 py-2">{now?.clicks ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">AI answers and search: is Odysense cited?</h2>
        <div className="divide-y rounded-2xl border bg-card">
          {aeo.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No checks yet.</p>}
          {aeo.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span>{a.question}</span>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {a.createdAt.toISOString().slice(0, 10)}
                <Badge variant={a.cited ? "secondary" : "outline"}>{a.cited ? `cited${a.rank ? ` #${a.rank}` : ""}` : "not cited"}</Badge>
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Content calendar</h2>
        <div className="divide-y rounded-2xl border bg-card">
          {content.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">Nothing planned yet.</p>}
          {content.map((c) => (
            <div key={c.id} className="space-y-1 px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{c.title}</span>
                <Badge variant="outline">{c.kind}</Badge>
                <Badge variant={c.status === "published" ? "secondary" : "outline"}>{c.status.replace("_", " ")}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {c.keyword ? `Keyword: ${c.keyword}` : ""}
                {c.dueDate ? ` · due ${c.dueDate}` : ""}
                {c.websiteTaskId && (
                  <>
                    {" · "}
                    <Link className="underline" href={`/tasks#${c.websiteTaskId}`}>
                      Website task
                    </Link>
                  </>
                )}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
