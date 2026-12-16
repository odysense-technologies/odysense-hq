import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { modelStep, toolResultMessage, toolStep } from "@/lib/agents/loop";
import { finishTurn, prepareTurn, type CeoTurnInput } from "@/lib/agents/turn";
import { seed } from "@/lib/db/seed";
import { TOOLS_VERSION } from "@/lib/agents/registry";
import { stopAll, resumeAll } from "@/lib/runtime/control";
import { executeCommand } from "@/lib/wasl/commands";
import { sendWhatsAppToOwner } from "@/lib/wasl/owner";
import { runJob } from "@/lib/scheduler";
import { fakeFetch, testDb } from "./helpers";

let db: Db;
const sleep = async () => {};

beforeAll(async () => {
  process.env.HQ_FAKE_MODEL = "1";
  process.env.OWNER_WHATSAPP_NUMBER = "+97400000001";
  db = await testDb();
});

/** Runs a CEO turn the way workflows/ceo-turn.ts does, without the workflow runtime. */
async function runTurn(input: CeoTurnInput, beforeTool?: () => Promise<void>) {
  const prep = await prepareTurn(db, input);
  if (!prep.ok) return { prep, text: prep.reply };
  let msgs: ModelMessage[] = prep.messages;
  const texts: string[] = [];
  let stopped: string | undefined;
  for (let i = 0; i < 10 && !stopped; i++) {
    const r = await modelStep(db, { agentId: "ceo", runId: prep.runId, system: prep.system, messages: msgs });
    if (!r.ok) {
      stopped = r.refusal.reason;
      break;
    }
    if (r.text.trim()) texts.push(r.text.trim());
    msgs = [...msgs, ...r.responseMessages];
    if (!r.toolCalls.length) break;
    for (const c of r.toolCalls) {
      await beforeTool?.();
      const t = await toolStep(db, { agentId: "ceo", runId: prep.runId, call: c });
      if (!t.ok) {
        stopped = t.refusal.reason;
        break;
      }
      msgs = [...msgs, toolResultMessage(c, t.output)];
    }
  }
  const text = await finishTurn(db, { runId: prep.runId, input, text: texts.join("\n\n"), stopped });
  return { prep, text, runId: prep.runId, stopped };
}

describe("seed upgrades", () => {
  it("adds CEO tools once and activates the prompt file", async () => {
    const [ceo] = await db.select().from(schema.agents).where(eq(schema.agents.id, "ceo"));
    expect(ceo.toolAllowlist).toEqual(expect.arrayContaining(["dummy.tick", "create_task", "get_status"]));
    expect(ceo.toolsVersion).toBe(TOOLS_VERSION);
    const versions = await db.select().from(schema.agentPromptVersions).where(eq(schema.agentPromptVersions.agentId, "ceo"));
    expect(versions).toHaveLength(2);
    expect(versions.find((v) => v.active)?.systemPrompt).toContain("You are the CEO agent of Odysense HQ");
    await seed(db); // idempotent
    expect(await db.select().from(schema.agentPromptVersions).where(eq(schema.agentPromptVersions.agentId, "ceo"))).toHaveLength(2);
  });
  it("never activates the file over an owner edit", async () => {
    const V = schema.agentPromptVersions;
    const before = await db.select().from(V).where(eq(V.agentId, "ceo"));
    const fileVersion = before.find((v) => v.active)!;
    // The owner saves an edit (active), then the prompt file changes (simulated by removing the stored copy).
    await db.update(V).set({ active: false }).where(eq(V.agentId, "ceo"));
    await db.insert(V).values({ agentId: "ceo", version: 3, systemPrompt: "owner text", active: true, createdBy: "owner@example.com" });
    await db.delete(V).where(eq(V.id, fileVersion.id));
    await seed(db);
    const after = await db.select().from(V).where(eq(V.agentId, "ceo"));
    expect(after.find((v) => v.active)?.systemPrompt).toBe("owner text");
    const added = after.find((v) => v.version === 4)!;
    expect(added.active).toBe(false);
    expect(added.note).toMatch(/not activated/);
    // Restore the file prompt as the active one for the tests below.
    await db.update(V).set({ active: false }).where(eq(V.agentId, "ceo"));
    await db.update(V).set({ active: true }).where(eq(V.id, added.id));
  });
});

describe("CEO turn (scripted model)", () => {
  it("answers in the thread and records cost", async () => {
    await db.insert(schema.messages).values({ channel: "web", role: "owner", body: "Hello there" });
    const r = await runTurn({ trigger: "chat", replyChannel: "web" });
    expect(r.text).toBe("Noted: Hello there");
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, r.runId!));
    expect(run.status).toBe("completed");
    expect(Number(run.costUsd)).toBeGreaterThan(0);
    const costs = await db.select().from(schema.usageCosts).where(eq(schema.usageCosts.runId, r.runId!));
    expect(costs[0].inputTokens).toBe(1200);
  });

  it("uses a tool through the guarded loop", async () => {
    await db.insert(schema.messages).values({ channel: "web", role: "owner", body: "task: Write a Shopify in Qatar article" });
    const r = await runTurn({ trigger: "chat", replyChannel: "web" });
    expect(r.text).toBe("Done (create_task). Anything else?");
    const all = await db.select().from(schema.tasks);
    expect(all.map((t) => t.title)).toContain("Write a Shopify in Qatar article");
    const steps = await db.select().from(schema.runSteps).where(eq(schema.runSteps.runId, r.runId!));
    expect(steps.map((s) => s.name)).toEqual(["model", "tool:create_task", "model"]);
  });

  it("STOP ALL during a turn stops it before the next step", async () => {
    await db.insert(schema.messages).values({ channel: "web", role: "owner", body: "task: should never be created" });
    const r = await runTurn({ trigger: "chat", replyChannel: "web" }, () => stopAll(db, { actor: "test" }, "portal").then(() => undefined));
    expect(r.stopped).toBe("STOP ALL is active");
    const titles = (await db.select().from(schema.tasks)).map((t) => t.title);
    expect(titles).not.toContain("should never be created");
    // A new turn is refused with a clear reply, and no run is created.
    const before = (await db.select().from(schema.runs)).length;
    const again = await runTurn({ trigger: "chat", replyChannel: "web" });
    expect(again.text).toMatch(/STOP ALL is active/);
    expect((await db.select().from(schema.runs)).length).toBe(before);
    await resumeAll(db, { actor: "test" }, "portal");
  });

  it("refuses a tool that isn't on the allowlist, and the turn continues", async () => {
    const [ceo] = await db.select().from(schema.agents).where(eq(schema.agents.id, "ceo"));
    await db.update(schema.agents).set({ toolAllowlist: ceo.toolAllowlist.filter((t) => t !== "create_task") }).where(eq(schema.agents.id, "ceo"));
    const prep = await prepareTurn(db, { trigger: "chat", replyChannel: "web" });
    if (!prep.ok) throw new Error("refused");
    const out = await toolStep(db, { agentId: "ceo", runId: prep.runId, call: { toolCallId: "c1", toolName: "create_task", input: { title: "x", assignee: "bd" } } });
    expect(out).toEqual({ ok: true, output: { error: "Tool create_task is not allowed for this agent" } });
    const bad = await toolStep(db, { agentId: "ceo", runId: prep.runId, call: { toolCallId: "c2", toolName: "list_tasks", input: { limit: 500 } } });
    expect(bad.ok && (bad.output as { error: string }).error).toMatch(/Invalid input/);
    await db.update(schema.agents).set({ toolAllowlist: ceo.toolAllowlist }).where(eq(schema.agents.id, "ceo"));
  });
});

describe("refused scheduled turns", () => {
  it("leave no message when there's nothing to say", async () => {
    const key = process.env.HQ_FAKE_MODEL;
    delete process.env.HQ_FAKE_MODEL; // no model available, like production before the Anthropic key is set
    const input = { trigger: "schedule" as const, replyChannel: "whatsapp" as const, instruction: "brief" };
    const prep = await prepareTurn(db, input);
    expect(prep).toEqual({ ok: false, reply: null });
    const before = (await db.select().from(schema.messages)).length;
    expect(await finishTurn(db, { runId: null, input, text: prep.ok ? "" : (prep.reply ?? "") })).toBeNull();
    expect((await db.select().from(schema.messages)).length).toBe(before);
    process.env.HQ_FAKE_MODEL = key;
  });
});

describe("WhatsApp to the owner", () => {
  beforeEach(async () => {
    await db.delete(schema.messages);
    await db.delete(schema.outboundMessages);
  });

  it("uses a template when the 24h window is closed, text when open, and never sends twice", async () => {
    const a = fakeFetch([[200, { meta_message_id: "wamid.t" }]]);
    const cfg = { baseUrl: "https://w", apiKey: "k", fetchImpl: a.f, sleep };
    const r1 = await sendWhatsAppToOwner(db, { text: "hello", idempotencyKey: "k1" }, cfg);
    expect(r1).toEqual({ sent: true, via: "template", parts: 1 });
    expect(a.calls[0].url).toBe("https://w/messages-send-template");
    expect(a.calls[0].body).toMatchObject({ to: "+97400000001", template_name: "hq_update_waiting" });

    await db.insert(schema.messages).values({ channel: "whatsapp", role: "owner", body: "hi" });
    const b = fakeFetch([[200, { meta_message_id: "wamid.x" }]]);
    const cfgB = { ...cfg, fetchImpl: b.f };
    expect(await sendWhatsAppToOwner(db, { text: "reply", idempotencyKey: "k2" }, cfgB)).toEqual({ sent: true, via: "text", parts: 1 });
    expect(await sendWhatsAppToOwner(db, { text: "reply", idempotencyKey: "k2" }, cfgB)).toEqual({ sent: true, via: "text", parts: 1 });
    expect(b.calls).toHaveLength(1);
  });

  it("falls back to the template if WASL says the window expired", async () => {
    await db.insert(schema.messages).values({ channel: "whatsapp", role: "owner", body: "hi" });
    const a = fakeFetch([
      [400, { error: "validation_error", details: { window_expired: true } }],
      [200, { meta_message_id: "wamid.t" }],
    ]);
    const r = await sendWhatsAppToOwner(db, { text: "x", idempotencyKey: "k3" }, { baseUrl: "https://w", apiKey: "k", fetchImpl: a.f, sleep });
    expect(r).toEqual({ sent: true, via: "template", parts: 1 });
  });

  it("logs an alert when WASL is out of credits", async () => {
    await db.insert(schema.messages).values({ channel: "whatsapp", role: "owner", body: "hi" });
    const a = fakeFetch([[402, { error: "insufficient_credits" }]]);
    const r = await sendWhatsAppToOwner(db, { text: "x", idempotencyKey: "k4" }, { baseUrl: "https://w", apiKey: "k", fetchImpl: a.f, sleep });
    expect(r).toEqual({ sent: false, reason: "insufficient_credits" });
    const ev = await db.select().from(schema.agentEvents).where(eq(schema.agentEvents.type, "whatsapp.no_credits"));
    expect(ev).toHaveLength(1);
  });
});

describe("commands and scheduled jobs", () => {
  afterEach(async () => {
    await resumeAll(db, { actor: "test" }, "portal");
  });

  it("STOP ALL and STATUS from WhatsApp", async () => {
    expect(await executeCommand(db, { cmd: "stop_all" })).toMatch(/^Stopped/);
    expect(await executeCommand(db, { cmd: "status" })).toMatch(/STOP ALL is ACTIVE/);
    expect(await executeCommand(db, { cmd: "resume_all" })).toMatch(/^Resumed/);
    expect(await executeCommand(db, { cmd: "pause", agent: "bd" })).toBe("BD paused.");
    expect(await executeCommand(db, { cmd: "resume", agent: "bd" })).toBe("BD resumed.");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.actor, "whatsapp:owner"));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["whatsapp.command.stop_all", "whatsapp.command.status"]));
  });

  it("midday check stays quiet when there's nothing, runs once a day, and skips during STOP ALL", async () => {
    await db.delete(schema.tasks);
    await db.update(schema.agents).set({ paused: false });
    await db.delete(schema.usageCosts);
    expect(await runJob(db, "midday_check", "2026-12-16")).toMatchObject({ status: "skipped", detail: "nothing to report" });
    expect(await runJob(db, "midday_check", "2026-12-16")).toMatchObject({ status: "skipped", detail: "already ran today" });
    await stopAll(db, { actor: "test" }, "portal");
    expect(await runJob(db, "end_of_day", "2026-12-16")).toMatchObject({ status: "skipped", detail: "STOP ALL is active" });
  });

  it("midday check reports a blocked task; the brief hands over to the CEO; late jobs are skipped", async () => {
    await db.insert(schema.tasks).values({ title: "Fix checkout", status: "blocked", assigneeAgentId: "website" });
    const r = await runJob(db, "midday_check", "2026-12-17");
    expect(r.status).toBe("failed"); // WASL isn't configured in tests, so it can't send
    const [msg] = await db.select().from(schema.messages).where(eq(schema.messages.role, "ceo"));
    expect(msg.body).toContain("Blocked: Fix checkout (website)");
    const brief = await runJob(db, "morning_brief", "2026-12-17");
    expect(brief.startCeo).toMatchObject({ kind: "morning_brief", periodKey: "2026-12-17" });
    expect(await runJob(db, "end_of_day", "2026-12-17", { scheduledAt: new Date(Date.now() - 3 * 3600_000).toISOString() })).toMatchObject({ status: "skipped", detail: "too late to send" });
  });
});
