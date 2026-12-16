import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { db } from "@/lib/db";
import { reports } from "@/lib/db/schema";

export default async function ReportPage({ params }: { params: Promise<{ kind: string; period: string }> }) {
  const { kind, period } = await params;
  const [r] = await db().select().from(reports).where(and(eq(reports.kind, kind), eq(reports.periodKey, period)));
  if (!r) notFound();
  return (
    <article className="mx-auto max-w-3xl space-y-4">
      <Link href="/reports" className="text-sm text-muted-foreground hover:underline">
        ← Reports
      </Link>
      <h1 className="text-3xl font-semibold tracking-tight">{r.title}</h1>
      <div className="space-y-3 rounded-2xl border bg-card p-6 text-sm leading-relaxed [&_a]:text-[var(--purple)] [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{r.body}</ReactMarkdown>
      </div>
    </article>
  );
}
