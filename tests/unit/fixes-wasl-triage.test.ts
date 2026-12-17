import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { describeError, sendTemplate } from "@/lib/wasl/client";
import { sendWhatsAppToOwner, testTemplates } from "@/lib/wasl/owner";
import { imapErrorText, pollOnce } from "@/lib/mail/poll";
import type { MailProvider } from "@/lib/mail/provider";
import { fakeFetch, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  process.env.HQ_FAKE_MODEL = "1";
  process.env.OWNER_WHATSAPP_NUMBER = "+97400000001";
  db = await testDb();
});

describe("WASL error details", () => {
  it("reads string, nested (Meta) and details-only errors instead of [object Object]", () => {
    expect(describeError({ error: "validation_error", message: "Invalid template" })).toEqual({ code: "validation_error", msg: "Invalid template" });
    const meta = describeError({
      error: { message: "(#132000) Number of parameters does not match the expected number of params", type: "OAuthException", code: 132000, error_data: { details: "body: number of localizable_params (5) does not match the expected number of params (4)" } },
    });
    expect(meta.code).toBe("132000");
    expect(meta.msg).toContain("Number of parameters does not match");
    expect(meta.msg).toContain("expected number of params (4)");
    expect(meta.msg).not.toContain("[object Object]");
    expect(describeError({ details: { field: "components", issue: "button url" } }).msg).toContain("button url");
    expect(describeError({}, "Bad Request").msg).toBe("Bad Request");
  });

  it("puts the readable reason into the thrown error", async () => {
    const { f } = fakeFetch([[400, { error: { message: "Template name does not exist in the translation", code: 132001 } }]]);
    const err = await sendTemplate({ baseUrl: "https://w", apiKey: "k", fetchImpl: f, sleep: async () => {} }, "+1", "hq_morning_brief", [], "k").catch((e) => e);
    expect(err.message).toBe("WASL 400 132001: Template name does not exist in the translation");
  });

  it("template test: a template refused with its button is retried without it, and says so", async () => {
    const { f, calls } = fakeFetch([
      [400, { error: { message: "(#100) Invalid parameter", code: 100 } }],
      [200, { meta_message_id: "wamid.nobutton" }],
    ]);
    const results = await testTemplates(db, { baseUrl: "https://w", apiKey: "k", fetchImpl: f, sleep: async () => {} });
    expect(results[0]).toMatchObject({ name: "hq_morning_brief", ok: true, detail: expect.stringContaining("WITHOUT the button value") });
    const [first, second] = calls.map((c) => c.body as { components: { type: string }[] });
    expect(first.components.map((c) => c.type)).toEqual(["body", "button"]);
    expect(second.components.map((c) => c.type)).toEqual(["body"]);
  });

  it("template test reports a template refused even without its button", async () => {
    const { f, calls } = fakeFetch([
      [400, { error: { message: "(#132000) Number of parameters does not match", code: 132000 } }],
      [400, { error: { message: "(#132000) Number of parameters does not match", code: 132000 } }],
      [200, { meta_message_id: "wamid.2" }],
    ]);
    const results = await testTemplates(db, { baseUrl: "https://w", apiKey: "k", fetchImpl: f, sleep: async () => {} });
    expect(calls.map((c) => (c.body as { template_name: string }).template_name)).toEqual(["hq_morning_brief", "hq_morning_brief", "hq_approval_request", "hq_urgent_alert", "hq_weekly_report", "hq_update_waiting"]);
    expect(results[0]).toMatchObject({ name: "hq_morning_brief", ok: false, detail: expect.stringContaining("a text value is the problem") });
    expect(results.slice(1).every((r) => r.ok)).toBe(true);
    const brief = calls[0].body as { components: { type: string; parameters: unknown[] }[] };
    expect(brief.components.find((c) => c.type === "body")!.parameters).toHaveLength(5);
    expect(brief.components.find((c) => c.type === "button")!.parameters).toHaveLength(1);
    // WASL's documented shape: the button index is the number 0, not the string "0".
    expect(brief.components.find((c) => c.type === "button")).toMatchObject({ type: "button", sub_type: "url", index: 0 });
  });
});

describe("delivery fallback", () => {
  it("if the morning brief template is refused, the owner still gets hq_update_waiting", async () => {
    await db.delete(schema.messages); // 24-hour window closed
    const { f, calls } = fakeFetch([
      [400, { error: { message: "(#100) Invalid parameter", code: 100 } }],
      [400, { error: { message: "(#132000) Number of parameters does not match", code: 132000 } }],
      [200, { meta_message_id: "wamid.fallback" }],
    ]);
    const r = await sendWhatsAppToOwner(
      db,
      { text: "Focus: QFlow\n…", idempotencyKey: "brief-test", template: { name: "hq_morning_brief", body: ["Owner", "0 items", "y", "Focus", "None"], button: "r-20261218" } },
      { baseUrl: "https://w", apiKey: "k", fetchImpl: f, sleep: async () => {} },
    );
    expect(r).toEqual({ sent: true, via: "template", parts: 1 });
    const names = calls.map((c) => (c.body as { template_name: string }).template_name);
    expect(names).toEqual(["hq_morning_brief", "hq_morning_brief", "hq_update_waiting"]);
    const last = calls[2].body as { components: { parameters: { text: string }[] }[] };
    expect(last.components[0].parameters.map((p) => p.text)).toEqual(["there", "your morning brief"]);
  });
});

describe("mailbox", () => {
  it("explains a refused Zoho login", () => {
    expect(imapErrorText(new Error("Unexpected close"))).toContain("check IMAP_USER and IMAP_PASSWORD");
    expect(imapErrorText(Object.assign(new Error("Command failed"), { authenticationFailed: true }))).toContain("Zoho refused the login");
    expect(imapErrorText(new Error("ETIMEDOUT"))).toBe("ETIMEDOUT");
  });

  it("sorts a thread left unsorted earlier, even when no new mail arrives", async () => {
    const [t] = await db
      .insert(schema.emailThreads)
      .values({ subject: "Need a website", subjectKey: "need a website", counterpart: "x@example.org", lastMessageAt: new Date(), status: "needs_reply" })
      .returning();
    await db.insert(schema.emailMessages).values({ threadId: t.id, folder: "INBOX", messageId: "<left@example.org>", direction: "in", fromAddr: "x@example.org", subject: "Need a website", text: "What's the price of a website?", sentAt: new Date() });
    const empty: MailProvider = { fetchNew: async () => ({ uidValidity: 1, mails: [], highestUid: 0 }), close: async () => {} };
    const r = await pollOnce(db, async () => empty);
    expect(r).toMatchObject({ stored: 0, triaged: 1 });
    const [after] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.id, t.id));
    expect(after.category).toBe("lead");
  });
});
