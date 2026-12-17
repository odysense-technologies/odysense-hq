import Link from "next/link";
import { db } from "@/lib/db";
import { kbDocs, kbPrices } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";

export const metadata = { title: "Knowledge" };

export default async function KnowledgePage() {
  const d = db();
  const [docs, prices] = await Promise.all([d.select().from(kbDocs).orderBy(kbDocs.category, kbDocs.title), d.select().from(kbPrices)]);
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Knowledge</span>
      </h1>
      <p className="text-sm text-muted-foreground">
        The facts agents may use with clients. If it isn&apos;t here, they say they&apos;ll confirm. Edits are versioned; a later update from the repository
        never overwrites your edits.
      </p>
      <div className="divide-y rounded-2xl border bg-card" data-testid="kb-docs">
        {docs.map((k) => (
          <Link key={k.id} href={`/knowledge/${k.slug}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-muted/50">
            <span className="font-medium">{k.title}</span>
            <span className="text-xs text-muted-foreground">
              {k.category} · v{k.version} · {k.updatedBy === "seed" ? "from the repository" : `edited by ${k.updatedBy}`} · {timeAgo(k.updatedAt)}
            </span>
          </Link>
        ))}
      </div>
      <h2 className="text-lg font-semibold">Price checks</h2>
      <p className="text-sm text-muted-foreground">Every quotation line is checked against these. A line outside its range, or with no published price, is flagged for you.</p>
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-4 py-2 font-normal">Service</th>
              <th className="px-4 py-2 font-normal">From (QAR)</th>
              <th className="px-4 py-2 font-normal">To (QAR)</th>
              <th className="px-4 py-2 font-normal">Note</th>
            </tr>
          </thead>
          <tbody>
            {prices.map((p) => (
              <tr key={p.key} className="border-b last:border-0">
                <td className="px-4 py-2">{p.label}</td>
                <td className="px-4 py-2">{p.minQar?.toLocaleString("en-US") ?? "–"}</td>
                <td className="px-4 py-2">{p.maxQar?.toLocaleString("en-US") ?? "–"}</td>
                <td className="px-4 py-2 text-muted-foreground">{p.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
