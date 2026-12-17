import { generateKeyPairSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { modelStep, toolStep } from "@/lib/agents/loop";
import { gscWindow } from "@/lib/agents/tools-marketing";
import { siteUrl } from "@/lib/google/gsc";
import { testDb } from "./helpers";

let db: Db;
const realFetch = globalThis.fetch;
let gscRows: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[] = [];
const seen: string[] = [];

beforeAll(async () => {
  process.env.HQ_FAKE_MODEL = "1";
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GSC_SERVICE_ACCOUNT_B64 = Buffer.from(
    JSON.stringify({ client_email: "test@test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  ).toString("base64");
  process.env.GSC_SITE_URL = "https://odysense.com/";
  // Google stand-in: token endpoint + Search Console query.
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    seen.push(u);
    if (u.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }));
    if (u.includes("searchAnalytics/query")) return new Response(JSON.stringify({ rows: gscRows }));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  db = await testDb();
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

async function run() {
  const [r] = await db.insert(schema.runs).values({ agentId: "marketing", trigger: "test", status: "running" }).returning();
  return r.id;
}
const tool = (runId: string, name: string, input: unknown) => toolStep(db, { agentId: "marketing", runId, call: { toolCallId: "c", toolName: name, input } });

describe("marketing data", () => {
  it("uses windows that end 3 days ago, and tolerates a malformed site URL", () => {
    expect(gscWindow(28, new Date("2026-12-17T10:00:00Z"))).toEqual({ startDate: "2026-11-17", endDate: "2026-12-14" });
    process.env.GSC_SITE_URL = "sc-domain:https://odysense.com/";
    expect(siteUrl()).toBe("https://odysense.com/");
    process.env.GSC_SITE_URL = "https://odysense.com/";
  });

  it("tracks keywords once and snapshots them week over week", async () => {
    const runId = await run();
    expect(await tool(runId, "track_keywords", { keywords: [{ keyword: "Ecommerce Development Company Qatar" }, { keyword: "mobile app development company qatar", market: "qa" }] })).toMatchObject({
      output: { added: 2, tracked: 2 },
    });
    expect(await tool(runId, "track_keywords", { keywords: [{ keyword: "ecommerce development company qatar" }] })).toMatchObject({ output: { added: 0 } });

    gscRows = [{ keys: ["ecommerce development company qatar"], clicks: 3, impressions: 120, ctr: 0.025, position: 12.4 }];
    const first = await tool(runId, "snapshot_keywords", {});
    const k1 = (first as { output: { keywords: { keyword: string; position: number | null }[] } }).output.keywords;
    expect(k1.find((k) => k.keyword.startsWith("ecommerce"))).toMatchObject({ position: 12.4, previous: null });
    expect(k1.find((k) => k.keyword.startsWith("mobile"))).toMatchObject({ position: null, impressions: 0 });
    expect(seen.some((u) => u.includes(encodeURIComponent("https://odysense.com/")))).toBe(true);
  });

  it("refuses URLs outside odysense.com", async () => {
    const runId = await run();
    const r = await tool(runId, "pagespeed", { url: "https://competitor.example/" });
    expect(r).toMatchObject({ ok: true, output: { error: expect.stringContaining("Only odysense.com URLs") } });
  });

  it("hands work to the Website Manager as a task and links it to the content item", async () => {
    const runId = await run();
    const plan = (await tool(runId, "plan_content", { title: "Shopify development in Qatar", kind: "blog", keyword: "shopify development company in qatar", brief: "Buyers comparing Shopify agencies in Doha; outline…" })) as {
      output: { content_item_id: string };
    };
    const hand = (await tool(runId, "hand_off_to_website", {
      title: "Publish: Shopify development in Qatar",
      instructions: "Write and publish the article in English and Arabic following the brief and the website rules.",
      content_item_id: plan.output.content_item_id,
    })) as { output: { task_id: string } };
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, hand.output.task_id));
    expect(t).toMatchObject({ assigneeAgentId: "website", createdByAgentId: "marketing", status: "open" });
    const [c] = await db.select().from(schema.contentItems).where(eq(schema.contentItems.id, plan.output.content_item_id));
    expect(c).toMatchObject({ status: "handed_off", websiteTaskId: t.id });
  });

  it("saves the weekly SEO report once per week", async () => {
    const runId = await run();
    await tool(runId, "save_seo_report", { title: "SEO week 51", body: "Clicks up 10%. ".repeat(5) });
    await tool(runId, "save_seo_report", { title: "SEO week 51 (updated)", body: "Clicks up 12%. ".repeat(5) });
    const rows = await db.select().from(schema.reports).where(eq(schema.reports.kind, "seo_report"));
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("SEO week 51 (updated)");
  });
});

describe("web search in the loop", () => {
  it("is counted in the cost and never re-run as an HQ tool", async () => {
    const runId = await run();
    const r = await modelStep(db, { agentId: "marketing", runId, system: "test", messages: [{ role: "user", content: "websearch: best ecommerce company qatar" }] });
    if (!r.ok) throw new Error(r.refusal.reason);
    expect(r.toolCalls).toEqual([]);
    expect(r.text).toContain("Odysense appears");
    const [cost] = await db.select().from(schema.usageCosts).where(eq(schema.usageCosts.runId, runId));
    expect(cost.webSearches).toBe(1);
    expect(Number(cost.costUsd)).toBeCloseTo(0.006 + 0.01, 6); // tokens + one search at USD 10 per 1,000
  });
});
