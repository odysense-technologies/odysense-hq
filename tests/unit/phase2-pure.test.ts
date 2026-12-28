import { describe, expect, it } from "vitest";
import { sendTemplate, sendText, splitMessage, templateText, WaslError } from "@/lib/wasl/client";
import { parseCommand } from "@/lib/wasl/commands";
import { authenticateWebhook, hashNumber, normalizeNumber, sign, verifySignature, verifyUrlKey } from "@/lib/wasl/webhook";
import { isoWeek, jobsForDay, qatarDay, qatarTime, weekdayOf } from "@/lib/scheduler";
import { fakeFetch } from "./helpers";

const SECRET = "test-secret-123";

describe("webhook signature", () => {
  const body = JSON.stringify({ event: "message_received", message: { id: "w1", from: "97400000000", type: "text", text: { body: "hi" } } });
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const { signature } = sign(body, SECRET, ts);
  it("accepts a valid signature", () => expect(verifySignature(body, ts, signature, SECRET, now)).toBe(true));
  it("rejects a tampered body, wrong secret or bad format", () => {
    expect(verifySignature(body.replace("hi", "ho"), ts, signature, SECRET, now)).toBe(false);
    expect(verifySignature(body, ts, signature, "other", now)).toBe(false);
    expect(verifySignature(body, ts, signature.replace("sha256=", ""), SECRET, now)).toBe(false);
    expect(verifySignature(body, null, signature, SECRET, now)).toBe(false);
  });
  it("rejects old or future timestamps (5 minutes)", () => {
    expect(verifySignature(body, ts, signature, SECRET, now + 301_000)).toBe(false);
    expect(verifySignature(body, ts, signature, SECRET, now - 301_000)).toBe(false);
    expect(verifySignature(body, ts, signature, SECRET, now + 299_000)).toBe(true);
  });
  it("normalises and hashes numbers", () => {
    expect(normalizeNumber("+974 3000 0000")).toBe("97430000000");
    expect(hashNumber("+97430000000")).toBe(hashNumber("97430000000"));
    expect(hashNumber("97430000000")).toHaveLength(16);
  });
});

describe("webhook URL key (WASL has no signing yet)", () => {
  const KEY = "k".repeat(40);
  const base = "https://hq.example/api/wasl/webhook";
  const call = (url: string, signature: string | null = null) => ({ url, rawBody: "{}", timestamp: null, signature });
  it("accepts only the exact key", () => {
    expect(verifyUrlKey(`${base}?key=${KEY}`, KEY)).toBe(true);
    expect(verifyUrlKey(`${base}?key=${KEY}x`, KEY)).toBe(false);
    expect(verifyUrlKey(base, KEY)).toBe(false);
    expect(verifyUrlKey(`${base}?key=short`, "short")).toBe(false); // keys under 32 characters are never accepted
  });
  it("prefers a signature when WASL sends one, falls back to the key, refuses when unconfigured", () => {
    expect(authenticateWebhook(call(`${base}?key=${KEY}`), { urlKey: KEY })).toEqual({ ok: true, method: "url-key" });
    expect(authenticateWebhook(call(base), { urlKey: KEY })).toMatchObject({ ok: false, status: 401 });
    expect(authenticateWebhook(call(`${base}?key=${KEY}`), {})).toMatchObject({ ok: false, status: 503 });
    // A wrong signature is refused even if the URL key is right.
    expect(authenticateWebhook(call(`${base}?key=${KEY}`, "sha256=" + "0".repeat(64)), { secret: "s", urlKey: KEY })).toMatchObject({ ok: false, status: 401 });
  });
});

describe("commands", () => {
  it("parses hard commands, case-insensitively", () => {
    expect(parseCommand("stop all")).toEqual({ cmd: "stop_all" });
    expect(parseCommand(" STOP ALL! ")).toEqual({ cmd: "stop_all" });
    expect(parseCommand("Resume all")).toEqual({ cmd: "resume_all" });
    expect(parseCommand("status")).toEqual({ cmd: "status" });
    expect(parseCommand("pause seo")).toEqual({ cmd: "pause", agent: "marketing" });
    expect(parseCommand("RESUME Website Manager")).toEqual({ cmd: "resume", agent: "website" });
    expect(parseCommand("approve k7q2")).toEqual({ cmd: "approve", code: "K7Q2" });
    expect(parseCommand("APPROVE A-K7Q2")).toEqual({ cmd: "approve", code: "K7Q2" });
    expect(parseCommand("REJECT K7Q2 too pushy")).toEqual({ cmd: "reject", code: "K7Q2", reason: "too pushy" });
  });
  it("leaves ordinary messages for the CEO", () => {
    expect(parseCommand("stop")).toBeNull();
    expect(parseCommand("Can you stop all the marketing emails?")).toBeNull();
    expect(parseCommand("pause the bakery")).toBeNull();
    expect(parseCommand("What's the status of the QFlow page?")).toBeNull();
  });
});

describe("message helpers", () => {
  it("splits long text at paragraph boundaries", () => {
    const para = "x".repeat(2000);
    const parts = splitMessage([para, para, para].join("\n\n"), 4500);
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.length <= 4500)).toBe(true);
    expect(splitMessage("short")).toEqual(["short"]);
  });
  it("cleans template variables", () => {
    expect(templateText("a\nb\t c    d")).toBe("a b c d");
    expect(templateText("")).toBe("-");
    expect(templateText("y".repeat(300), 50)).toHaveLength(50);
  });
});

describe("WASL client", () => {
  const sleep = async () => {};
  it("sends text with an idempotency key and retries 429", async () => {
    const { f, calls } = fakeFetch([
      [429, { error: "rate_limited" }],
      [200, { meta_message_id: "wamid.1", status: "queued" }],
    ]);
    const r = await sendText({ baseUrl: "https://wasl.test", apiKey: "k", fetchImpl: f, sleep }, "+97430000000", "hi", "key-1");
    expect(r.providerMessageId).toBe("wamid.1");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://wasl.test/messages-send");
    expect(calls[0].headers["Idempotency-Key"]).toBe("key-1");
    expect(calls[0].body).toEqual({ to: "+97430000000", message: "hi" });
  });
  it("raises 402 without retrying and flags an expired window", async () => {
    const a = fakeFetch([[402, { error: "insufficient_credits", message: "No credits" }]]);
    await expect(sendText({ baseUrl: "https://w", apiKey: "k", fetchImpl: a.f, sleep }, "+1", "x", "k2")).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
    expect(a.calls).toHaveLength(1);
    const b = fakeFetch([[400, { error: "validation_error", message: "Window closed", details: { window_expired: true } }]]);
    const err = await sendText({ baseUrl: "https://w", apiKey: "k", fetchImpl: b.f, sleep }, "+1", "x", "k3").catch((e) => e);
    expect(err).toBeInstanceOf(WaslError);
    expect(err.windowExpired).toBe(true);
  });
  it("sends templates with body and button components", async () => {
    const { f, calls } = fakeFetch([[200, { meta_message_id: "wamid.2" }]]);
    await sendTemplate({ baseUrl: "https://w", apiKey: "k", fetchImpl: f, sleep }, "+1", "hq_morning_brief", [{ type: "body", parameters: [{ type: "text", text: "A" }] }], "k4");
    expect(calls[0].body).toMatchObject({ template_name: "hq_morning_brief", language_code: "en", components: [{ type: "body" }] });
  });
});

describe("schedule", () => {
  it("knows Qatar days and times", () => {
    expect(qatarDay(new Date("2026-12-16T20:59:00Z"))).toBe("2026-12-16");
    expect(qatarDay(new Date("2026-12-16T21:00:00Z"))).toBe("2026-12-17");
    expect(qatarTime("2026-12-16", "07:45").toISOString()).toBe("2026-12-16T04:45:00.000Z");
    expect(weekdayOf("2026-12-20")).toBe(0);
  });
  it("runs brief/midday/end-of-day on workdays and the weekly report on Sunday", () => {
    expect(jobsForDay("2026-12-20").map((j) => j.kind)).toEqual(["morning_brief", "weekly_report", "deadline_alerts", "seo_weekly", "site_health", "sales_weekly", "midday_check", "end_of_day", "kpi_snapshot", "retention"]);
    expect(jobsForDay("2026-12-16").map((j) => j.kind)).toEqual(["morning_brief", "deadline_alerts", "midday_check", "end_of_day", "kpi_snapshot", "retention"]);
    expect(jobsForDay("2026-12-17").map((j) => j.kind)).toEqual(["morning_brief", "deadline_alerts", "delivery_weekly", "midday_check", "end_of_day", "kpi_snapshot", "retention"]);
    expect(jobsForDay("2026-12-18").map((j) => j.kind)).toEqual(["kpi_snapshot", "retention"]); // Friday
    expect(jobsForDay("2026-12-19").map((j) => j.kind)).toEqual(["kpi_snapshot", "retention"]); // Saturday
  });
  it("computes ISO weeks", () => {
    expect(isoWeek("2026-12-16")).toBe("2026-W51");
    expect(isoWeek("2026-12-20")).toBe("2026-W51");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2026-01-01")).toBe("2026-W01");
  });
});
