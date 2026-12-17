// Knowledge base: the facts agents may use. Seeded from kb/*.md and kb/prices.json; owner edits are versioned and never
// overwritten by a later seed.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../db";
import { kbDocs, kbPrices, kbVersions } from "../db/schema";

export interface KbFile {
  slug: string;
  title: string;
  category: string;
  body: string;
}

export function parseKbFile(text: string): KbFile | null {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) return null;
  const meta = Object.fromEntries(m[1].split("\n").map((l) => l.split(/:\s*/, 2) as [string, string]));
  if (!meta.slug || !meta.title) return null;
  return { slug: meta.slug, title: meta.title, category: meta.category ?? "other", body: m[2].trim() };
}

/** Inserts new docs; updates a doc from its file only while the seed is its last author (owner edits win). */
export async function seedKb(db: Db, dir = path.join(process.cwd(), "kb")) {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  } catch {
    return;
  }
  for (const f of files) {
    const doc = parseKbFile(readFileSync(path.join(dir, f), "utf8"));
    if (!doc) continue;
    const [cur] = await db.select().from(kbDocs).where(eq(kbDocs.slug, doc.slug));
    if (!cur) {
      const [row] = await db.insert(kbDocs).values({ ...doc, version: 1, updatedBy: "seed" }).returning();
      await db.insert(kbVersions).values({ docId: row.id, version: 1, title: doc.title, body: doc.body, createdBy: "seed" });
    } else if (cur.updatedBy === "seed" && (cur.body !== doc.body || cur.title !== doc.title)) {
      await saveKbDoc(db, cur.id, { title: doc.title, body: doc.body }, "seed");
    }
  }
  try {
    const prices = JSON.parse(readFileSync(path.join(dir, "prices.json"), "utf8")) as { key: string; label: string; minQar: number | null; maxQar: number | null; note?: string }[];
    for (const p of prices) {
      await db.insert(kbPrices).values({ key: p.key, label: p.label, minQar: p.minQar, maxQar: p.maxQar, note: p.note ?? null }).onConflictDoNothing();
    }
  } catch {}
}

export async function saveKbDoc(db: Db, id: string, x: { title: string; body: string }, by: string) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(kbDocs).where(eq(kbDocs.id, id));
    if (!cur) throw new Error("No such document");
    if (cur.title === x.title && cur.body === x.body) return cur;
    const version = cur.version + 1;
    const [row] = await tx.update(kbDocs).set({ title: x.title, body: x.body, version, updatedBy: by }).where(eq(kbDocs.id, id)).returning();
    await tx.insert(kbVersions).values({ docId: id, version, title: x.title, body: x.body, createdBy: by });
    return row;
  });
}

/** Postgres full-text search over titles and bodies; falls back to listing titles when nothing matches. */
export async function searchKb(db: Db, query: string, limit = 5) {
  const q = query.trim().slice(0, 200);
  const rows = q
    ? await db
        .select({ slug: kbDocs.slug, title: kbDocs.title, body: kbDocs.body, rank: sql<number>`ts_rank(to_tsvector('english', ${kbDocs.title} || ' ' || ${kbDocs.body}), websearch_to_tsquery('english', ${q}))` })
        .from(kbDocs)
        .where(sql`to_tsvector('english', ${kbDocs.title} || ' ' || ${kbDocs.body}) @@ websearch_to_tsquery('english', ${q})`)
        .orderBy(sql`4 desc`)
        .limit(limit)
    : [];
  return rows.map((r) => ({ slug: r.slug, title: r.title, body: r.body }));
}

export async function kbIndex(db: Db) {
  return db.select({ slug: kbDocs.slug, title: kbDocs.title, category: kbDocs.category }).from(kbDocs).orderBy(kbDocs.category, kbDocs.title);
}

export type PriceCheck = { ok: true } | { ok: false; flag: string };

/** Checks one quotation line against the published range for its service. */
export function checkPrice(p: { key: string; label: string; minQar: number | null; maxQar: number | null } | undefined, unitQar: number): PriceCheck {
  if (!p) return { ok: false, flag: "Unknown service: no published price, the owner must confirm" };
  if (p.minQar === null && p.maxQar === null) return { ok: false, flag: `${p.label}: no published price, the owner must confirm` };
  if (p.minQar !== null && unitQar < p.minQar) return { ok: false, flag: `${p.label}: QAR ${unitQar.toLocaleString("en-US")} is below the published minimum (QAR ${p.minQar.toLocaleString("en-US")})` };
  if (p.maxQar !== null && unitQar > p.maxQar) return { ok: false, flag: `${p.label}: QAR ${unitQar.toLocaleString("en-US")} is above the published range (up to QAR ${p.maxQar.toLocaleString("en-US")}); fine for larger scope, but check` };
  return { ok: true };
}
