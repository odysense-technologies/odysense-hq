// Marketing & SEO tools. Data in (Search Console, GA4, PageSpeed, web search); work out as tasks for the Website Manager.
// Marketing never touches the website repository itself.
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { aeoChecks, contentItems, reports, seoKeywords, seoSnapshots } from "../db/schema";
import { ga4Report } from "../google/ga4";
import { gscInspect, gscPerformance } from "../google/gsc";
import { pageSpeed } from "../google/pagespeed";
import { isoWeek, qatarDay } from "../scheduler";
import { def, type ToolDef } from "./tool-def";

/** Search Console data lags ~3 days: windows end 3 days ago. */
export function gscWindow(days: number, now = new Date()) {
  const end = new Date(now.getTime() - 3 * 86400_000);
  const start = new Date(end.getTime() - (days - 1) * 86400_000);
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
}

const ODYSENSE = /^https:\/\/(www\.)?odysense\.com(\/|$)/;

export const MARKETING_TOOLS: ToolDef[] = [
  def({
    name: "gsc_performance",
    description: "Google Search Console performance for odysense.com (clicks, impressions, CTR %, average position). Data ends 3 days ago.",
    input: z.object({
      days: z.union([z.literal(7), z.literal(28), z.literal(90)]),
      dimensions: z.array(z.enum(["query", "page", "country", "device", "date"])).min(1).max(3),
      query_contains: z.string().max(100).optional(),
      page_contains: z.string().max(200).optional(),
      country: z.string().length(3).optional().describe("ISO alpha-3, e.g. qat, sau, are"),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    execute: async (_c, i) => ({
      window: gscWindow(i.days),
      rows: await gscPerformance({ ...gscWindow(i.days), dimensions: i.dimensions, queryContains: i.query_contains, pageContains: i.page_contains, country: i.country, rowLimit: i.limit ?? 25 }),
    }),
  }),
  def({
    name: "gsc_inspect_url",
    description: "Index status of one odysense.com URL in Google (indexed or not, last crawl, canonical).",
    input: z.object({ url: z.string().url().regex(ODYSENSE, "Only odysense.com URLs") }),
    execute: async (_c, i) => gscInspect(i.url),
  }),
  def({
    name: "ga4_report",
    description: "Google Analytics 4 for odysense.com: sessions, users and key events (leads, WhatsApp clicks) by channel, page or date.",
    input: z.object({
      days: z.union([z.literal(7), z.literal(28), z.literal(90)]),
      dimensions: z.array(z.enum(["sessionDefaultChannelGroup", "landingPage", "pagePath", "date", "country", "deviceCategory", "eventName", "sessionSource"])).max(2),
      metrics: z.array(z.enum(["sessions", "activeUsers", "keyEvents", "screenPageViews", "engagementRate", "eventCount"])).min(1).max(4),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    execute: async (_c, i) => ({ rows: await ga4Report({ startDate: `${i.days}daysAgo`, endDate: "yesterday", dimensions: i.dimensions, metrics: i.metrics, limit: i.limit }) }),
  }),
  def({
    name: "pagespeed",
    description: "PageSpeed Insights for an odysense.com page: lab scores and real-user Core Web Vitals. Slow (up to a minute); use sparingly.",
    input: z.object({ url: z.string().url().regex(ODYSENSE, "Only odysense.com URLs"), strategy: z.enum(["mobile", "desktop"]).optional() }),
    execute: async (_c, i) => pageSpeed(i.url, i.strategy ?? "mobile"),
  }),
  def({
    name: "track_keywords",
    description: "Add keywords to track weekly (Search Console position, impressions, clicks).",
    input: z.object({
      keywords: z
        .array(z.object({ keyword: z.string().min(3).max(120), market: z.enum(["qa", "sa", "gcc", "us"]).optional(), language: z.enum(["en", "ar"]).optional(), target_url: z.string().url().optional() }))
        .min(1)
        .max(30),
    }),
    execute: async ({ db }, i) => {
      let added = 0;
      for (const k of i.keywords) {
        const r = await db
          .insert(seoKeywords)
          .values({ keyword: k.keyword.toLowerCase().trim(), market: k.market ?? "qa", language: k.language ?? "en", targetUrl: k.target_url ?? null })
          .onConflictDoNothing()
          .returning({ id: seoKeywords.id });
        added += r.length;
      }
      return { added, tracked: (await db.select({ k: seoKeywords.keyword }).from(seoKeywords).where(eq(seoKeywords.active, true))).length };
    },
  }),
  def({
    name: "snapshot_keywords",
    description: "Record this week's Search Console numbers (last 28 days) for every tracked keyword, and compare with the previous snapshot.",
    input: z.object({}),
    execute: async ({ db }) => {
      const win = gscWindow(28);
      const kws = await db.select().from(seoKeywords).where(eq(seoKeywords.active, true));
      const rows = await gscPerformance({ ...win, dimensions: ["query"], rowLimit: 250 });
      const out = [];
      for (const k of kws) {
        const hit = rows.find((r) => r.keys[0]?.toLowerCase() === k.keyword);
        const [prev] = await db.select().from(seoSnapshots).where(eq(seoSnapshots.keywordId, k.id)).orderBy(desc(seoSnapshots.periodEnd)).limit(1);
        await db
          .insert(seoSnapshots)
          .values({ keywordId: k.id, periodEnd: win.endDate, position: hit ? String(hit.position) : null, impressions: hit?.impressions ?? 0, clicks: hit?.clicks ?? 0 })
          .onConflictDoNothing();
        out.push({
          keyword: k.keyword,
          position: hit?.position ?? null,
          previous: prev?.position == null ? null : Number(prev.position),
          impressions: hit?.impressions ?? 0,
          clicks: hit?.clicks ?? 0,
        });
      }
      return { window: win, keywords: out };
    },
  }),
  def({
    name: "record_aeo_check",
    description:
      "Record whether Odysense appears or is cited for a question people ask search or AI assistants (check it first with web_search). Tracked over time.",
    input: z.object({
      question: z.string().min(5).max(200),
      cited: z.boolean(),
      rank: z.number().int().min(1).max(50).optional().describe("Odysense's position among the results, if present"),
      competitors: z.array(z.string().max(80)).max(10),
      notes: z.string().max(500).optional(),
    }),
    execute: async ({ db, runId }, i) => {
      await db.insert(aeoChecks).values({ question: i.question, cited: i.cited, rank: i.rank ?? null, competitors: i.competitors, notes: i.notes ?? null, runId });
      return { recorded: true };
    },
  }),
  def({
    name: "list_seo_tracking",
    description: "Tracked keywords with their latest snapshot, recent AI-answer checks, and the content calendar.",
    input: z.object({}),
    execute: async ({ db }) => {
      const kws = await db.select().from(seoKeywords).where(eq(seoKeywords.active, true));
      const snaps = await db.select().from(seoSnapshots).orderBy(desc(seoSnapshots.periodEnd)).limit(500);
      return {
        keywords: kws.map((k) => {
          const s = snaps.find((x) => x.keywordId === k.id);
          return { keyword: k.keyword, market: k.market, position: s?.position == null ? null : Number(s.position), impressions: s?.impressions ?? null, asOf: s?.periodEnd ?? null };
        }),
        aeo: (await db.select().from(aeoChecks).orderBy(desc(aeoChecks.createdAt)).limit(20)).map((a) => ({ question: a.question, cited: a.cited, rank: a.rank, date: a.createdAt.toISOString().slice(0, 10) })),
        content: await db.select().from(contentItems).orderBy(desc(contentItems.updatedAt)).limit(30),
      };
    },
  }),
  def({
    name: "plan_content",
    description: "Add an item to the content calendar (a new article, landing page, update or SEO fix) with its target keyword and a brief.",
    input: z.object({
      title: z.string().min(5).max(160),
      kind: z.enum(["blog", "landing", "update", "fix"]),
      keyword: z.string().max(120).optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      brief: z.string().min(20).max(6000).describe("Who it's for, the search intent, outline, facts to use (from the knowledge base), internal links"),
    }),
    execute: async ({ db }, i) => {
      const [c] = await db.insert(contentItems).values({ title: i.title, kind: i.kind, keyword: i.keyword ?? null, dueDate: i.due_date ?? null, brief: i.brief, status: "brief" }).returning();
      return { content_item_id: c.id };
    },
  }),
  def({
    name: "hand_off_to_website",
    description:
      "Give the Website Manager a task to implement on odysense.com (publish an article, fix a title, add internal links…). Include the full brief or text; " +
      "it follows the website's rules (Arabic twin, design system) and opens a pull request for the owner to approve.",
    input: z.object({
      title: z.string().min(5).max(160),
      instructions: z.string().min(30).max(12_000),
      content_item_id: z.string().uuid().optional(),
      priority: z.enum(["high", "normal", "low"]).optional(),
    }),
    execute: async ({ db, agentId }, i) => {
      const { assignTask } = await import("./task-run");
      const t = await assignTask(db, {
        title: i.title,
        detail: i.instructions,
        assignee: "website",
        createdBy: agentId,
        priority: i.priority === "high" ? 1 : i.priority === "low" ? 3 : 2,
      });
      if (i.content_item_id) await db.update(contentItems).set({ status: "handed_off", websiteTaskId: t.id }).where(eq(contentItems.id, i.content_item_id));
      return { task_id: t.id };
    },
  }),
  def({
    name: "save_seo_report",
    description: "Save the weekly SEO report (Markdown) so the owner and the CEO can read it.",
    input: z.object({ title: z.string().min(5).max(120), body: z.string().min(50).max(20_000) }),
    execute: async ({ db, runId }, i) => {
      const key = isoWeek(qatarDay());
      await db
        .insert(reports)
        .values({ kind: "seo_report", periodKey: key, title: i.title, body: i.body, runId })
        .onConflictDoUpdate({ target: [reports.kind, reports.periodKey], set: { title: i.title, body: i.body, runId } });
      return { saved: `/reports/seo_report/${key}` };
    },
  }),
];
