import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { pruneOld, pruneSummary } from "@/lib/retention";
import { ALERTS_PER_HOUR, alertKey, alertOnError } from "@/lib/runtime/alerts";
import { logEvent } from "@/lib/runtime/events";
import { testDb } from "./helpers";

let db: Db;
const realFetch = globalThis.fetch;
const wasl: { path: string; body: string }[] = [];

beforeAll(async () => {
  db = await testDb();
  process.env.WASL_SECRET = "wsl_test";
  process.env.WASL_API_BASE_URL = "http://wasl.test";
  process.env.OWNER_WHATSAPP_NUMBER = "+97400000001";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    if (u.startsWith("http://wasl.test")) {
      wasl.push({ path: new URL(u).pathname, body: String(init?.body ?? "") });
      return new Response(JSON.stringify({ success: true, data: { message_id: `wamid.${wasl.length}` } }));
    }
    return realFetch(input, init);
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
  delete process.env.WASL_SECRET;
});

describe("error alerts", () => {
  it("alerts the owner once per error type per day, never about WhatsApp itself", async () => {
    await logEvent(db, { level: "error", type: "mail.poll_failed", message: "IMAP login refused for sarah@example.com password=hunter2" });
    expect(wasl).toHaveLength(1);
    expect(wasl[0].body).toMatch(/hq_urgent_alert/);
    expect(wasl[0].body).toMatch(/HQ error: mail\.poll_failed/);
    expect(wasl[0].body).toMatch(/"text":"logs"/);
    expect(wasl[0].body).not.toMatch(/hunter2/); // redacted
    await logEvent(db, { level: "error", type: "mail.poll_failed", message: "again" });
    expect(wasl).toHaveLength(1);
    await logEvent(db, { level: "error", type: "whatsapp.failed", message: "WASL down" });
    expect(wasl).toHaveLength(1);
    await logEvent(db, { level: "warn", type: "mail.slow", message: "slow" });
    expect(wasl).toHaveLength(1);
  });

  it("caps alerts per hour", async () => {
    for (let i = 0; i < ALERTS_PER_HOUR + 3; i++) await logEvent(db, { level: "error", type: `tool.error_${i}`, message: "boom" });
    const rows = await db.select().from(schema.outboundMessages).where(like(schema.outboundMessages.idempotencyKey, "alert:%"));
    const keys = new Set(rows.map((r) => r.idempotencyKey.replace(/:(template|fallback|text.*)$/, "")));
    expect(keys.size).toBeLessThanOrEqual(ALERTS_PER_HOUR);
    expect(await alertOnError(db, { type: "tool.another", message: "x" })).toMatchObject({ sent: false, reason: "hourly_cap" });
  });

  it("keys alerts by Qatar day", () => {
    expect(alertKey("x", new Date("2026-12-27T22:30:00Z"))).toBe("alert:x:2026-12-28");
  });
});

describe("retention", () => {
  it("prunes old operational records and keeps business records", async () => {
    const old = new Date(Date.now() - 200 * 86400_000);
    await db.insert(schema.agentEvents).values([
      { type: "old.event", message: "old", createdAt: old },
      { type: "new.event", message: "new" },
    ]);
    const [oldRun] = await db.insert(schema.runs).values({ agentId: "bd", trigger: "test", status: "completed", createdAt: old, costUsd: "0.5" }).returning();
    await db.insert(schema.runSteps).values({ runId: oldRun.id, seq: 1, name: "model", status: "completed" });
    await db.insert(schema.outboundMessages).values({ idempotencyKey: "old-send", kind: "text", body: "x", createdAt: old });
    await db.insert(schema.auditLog).values({ actor: "owner", action: "old.action", createdAt: old });
    const [a] = await db
      .insert(schema.approvals)
      .values({ code: "OLD1", kind: "internal", title: "Old decision", summary: "kept", expiresAt: old, createdAt: old })
      .returning();

    const out = await pruneOld(db);
    expect(out.events).toBeGreaterThanOrEqual(1);
    expect(out.runSteps).toBe(1);
    expect(out.outbound).toBe(1);
    expect(pruneSummary(out)).toMatch(/events/);

    expect(await db.select().from(schema.agentEvents).where(eq(schema.agentEvents.type, "old.event"))).toHaveLength(0);
    expect(await db.select().from(schema.agentEvents).where(eq(schema.agentEvents.type, "new.event"))).toHaveLength(1);
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, oldRun.id));
    expect(run.costUsd).toBe("0.500000"); // the run and its cost stay
    expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "old.action"))).toHaveLength(1);
    expect(await db.select().from(schema.approvals).where(eq(schema.approvals.id, a.id))).toHaveLength(1);
    expect(pruneSummary({ events: 0 })).toBe("nothing to prune");
  });
});
