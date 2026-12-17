import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { db } from "@/lib/db";
import { kbDocs, kbVersions } from "@/lib/db/schema";
import { timeAgo } from "@/lib/portal-data";
import { saveDoc } from "./actions";

export default async function KbDocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const d = db();
  const [doc] = await d.select().from(kbDocs).where(eq(kbDocs.slug, slug));
  if (!doc) notFound();
  const versions = await d.select().from(kbVersions).where(eq(kbVersions.docId, doc.id)).orderBy(desc(kbVersions.version)).limit(15);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/knowledge" className="text-sm text-muted-foreground hover:underline">
        ← Knowledge
      </Link>
      <form action={saveDoc} className="space-y-3">
        <input type="hidden" name="slug" value={doc.slug} />
        <Input name="title" defaultValue={doc.title} aria-label="Title" className="text-lg font-semibold" />
        <Textarea name="body" defaultValue={doc.body} rows={22} className="font-mono text-xs" aria-label="Content" />
        <Button type="submit" size="sm">
          Save as version {doc.version + 1}
        </Button>
      </form>
      <ul className="divide-y rounded-xl border bg-card text-xs">
        {versions.map((v) => (
          <li key={v.id} className="px-4 py-2">
            v{v.version} · {v.createdBy} · {timeAgo(v.createdAt)}
          </li>
        ))}
      </ul>
    </div>
  );
}
