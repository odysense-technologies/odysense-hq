"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, requireOwner } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { kbDocs } from "@/lib/db/schema";
import { saveKbDoc } from "@/lib/kb";

export async function saveDoc(formData: FormData) {
  const owner = await requireOwner();
  const slug = z.string().min(2).max(60).parse(formData.get("slug"));
  const title = z.string().trim().min(2).max(120).parse(formData.get("title"));
  const body = z.string().trim().min(10).max(50_000).parse(formData.get("body"));
  const d = db();
  const [doc] = await d.select().from(kbDocs).where(eq(kbDocs.slug, slug));
  if (!doc) return;
  const row = await saveKbDoc(d, doc.id, { title, body }, owner.email);
  await audit(d, auditCtx(owner), "kb.saved", slug, { version: row.version });
  revalidatePath(`/knowledge/${slug}`);
  revalidatePath("/knowledge");
}
