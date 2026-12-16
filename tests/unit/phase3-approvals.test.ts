import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import type { EmailPayload } from "@/lib/db/schema";
import { approve, byId, createApproval, editEmail, expireOld, normalizeCode, reject, retry } from "@/lib/approvals";
import { hashPayload } from "@/lib/approvals/hash";
import { sendEmail, setMailTransport, OUTREACH_DAILY_CAP } from "@/lib/email/send";
import { executeCommand } from "@/lib/wasl/commands";
import { testDb } from "./helpers";

let db: Db;
const owner = { actor: "owner@example.com" };
const sent: { subject?: string; to?: unknown; messageId?: string }[] = [];

const email = (over: Partial<EmailPayload> = {}): EmailPayload => ({
  from: "Sarah Ali <sarah@example.com>",
  to: ["client@example.org"],
  cc: [],
  bcc: [],
  subject: "Your e-commerce quote",
  text: "Hello,\n\nThanks for your message.\n\nSarah",
  attachments: [],
  ...over,
});

beforeAll(async () => {
  db = await testDb();
  setMailTransport({
    sendMail: async (m) => {
      await new Promise((r) => setTimeout(r, 20));
      sent.push({ subject: String(m.subject), to: m.to, messageId: String(m.messageId) });
      return { messageId: String(m.messageId) };
    },
  });
});

afterEach(() => {
  sent.length = 0;
});

async function emailCase(over: Partial<EmailPayload> = {}, emailKind: "reply" | "outreach" = "reply") {
  return createApproval(db, { kind: "email", emailKind, title: "Reply to client", summary: "Reply", agentId: "bd", payload: email(over) }, { notify: false });
}

describe("payload hash", () => {
  it("ignores recipient order and case, but not content", () => {
    const a = hashPayload("email", email({ to: ["B@x.com", "a@x.com"] }));
    expect(hashPayload("email", email({ to: ["a@x.com", "b@x.com"] }))).toBe(a);
    expect(hashPayload("email", email({ to: ["a@x.com", "b@x.com"], text: "Hello" }))).not.toBe(a);
    expect(hashPayload("email", email({ to: ["a@x.com", "b@x.com"], bcc: ["spy@x.com"] }))).not.toBe(a);
    const att = { name: "q.pdf", blobPath: "p", sha256: "1".repeat(64), size: 1, contentType: "application/pdf" };
    expect(hashPayload("email", email({ attachments: [att] }))).not.toBe(hashPayload("email", email({ attachments: [{ ...att, sha256: "2".repeat(64) }] })));
  });
  it("normalises codes", () => expect(normalizeCode(" a-k7q2 ")).toBe("K7Q2"));
});

describe("email cases", () => {
  it("can't be sent before the owner approves", async () => {
    const a = await emailCase();
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: false, code: "not_approved" });
    expect(sent).toHaveLength(0);
  });

  it("approve needs the hash the owner saw", async () => {
    const a = await emailCase();
    expect(await approve(db, owner, a.id, "portal", "0".repeat(64))).toMatchObject({ ok: false });
    expect(await approve(db, owner, a.id, "portal", a.payloadHash)).toMatchObject({ ok: true });
  });

  it("a double Send sends exactly once", async () => {
    const a = await emailCase({ subject: "Double click" });
    await approve(db, owner, a.id, "portal", a.payloadHash);
    const [r1, r2] = await Promise.all([sendEmail(db, a.id, owner), sendEmail(db, a.id, owner)]);
    expect([r1.ok, r2.ok].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const r3 = await sendEmail(db, a.id, owner);
    expect(r3).toMatchObject({ ok: true, alreadySent: true });
    expect(sent.filter((s) => s.subject === "Double click")).toHaveLength(1);
    expect(sent[0].messageId).toBe(`<hq-${a.id}@example.com>`);
    expect((await byId(db, a.id))?.status).toBe("sent");
  });

  it("refuses a payload tampered with after approval", async () => {
    const a = await emailCase({ subject: "Original" });
    await approve(db, owner, a.id, "portal", a.payloadHash);
    // Someone changes the stored email directly in the database (e.g. adds a recipient).
    await db.execute(sql`update hq.approvals set payload = jsonb_set(payload, '{to}', '["client@example.org","attacker@evil.test"]') where id = ${a.id}`);
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: false, code: "hash_mismatch" });
    // Even if the stored hash is also rewritten, the approved hash no longer matches.
    await db.execute(sql`update hq.approvals set payload_hash = 'forged' where id = ${a.id}`);
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: false, code: "hash_mismatch" });
    expect(sent).toHaveLength(0);
    const ev = await db.select().from(schema.agentEvents).where(eq(schema.agentEvents.type, "email.hash_mismatch"));
    expect(ev.length).toBeGreaterThan(0);
  });

  it("editing changes the hash, keeps it pending, and keeps the history", async () => {
    const a = await emailCase();
    const r = await editEmail(db, owner, a.id, { to: ["client@example.org"], cc: ["boss@example.org"], subject: "Edited subject", text: "New text" });
    if (!r.ok) throw new Error(r.message);
    expect(r.approval.payloadHash).not.toBe(a.payloadHash);
    expect(r.approval.status).toBe("pending");
    expect(r.approval.edits).toHaveLength(1);
    expect(await approve(db, owner, a.id, "portal", a.payloadHash)).toMatchObject({ ok: false }); // the old version
    expect(await approve(db, owner, a.id, "portal", r.approval.payloadHash)).toMatchObject({ ok: true });
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: true });
    expect(sent[0].subject).toBe("Edited subject");
  });

  it("a failed send can be retried once fixed", async () => {
    const a = await emailCase({ subject: "Flaky" });
    await approve(db, owner, a.id, "portal", a.payloadHash);
    setMailTransport({ sendMail: async () => Promise.reject(new Error("421 try later")) });
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: false, code: "smtp_error" });
    expect((await byId(db, a.id))?.status).toBe("failed");
    setMailTransport({ sendMail: async (m) => (sent.push({ subject: String(m.subject) }), { messageId: "x" }) });
    expect(await retry(db, owner, a.id)).toBe(true);
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: true });
    expect(sent.map((s) => s.subject)).toEqual(["Flaky"]);
  });

  it(`caps outreach at ${OUTREACH_DAILY_CAP} a day`, async () => {
    for (let i = 0; i < OUTREACH_DAILY_CAP; i++) {
      const a = await emailCase({ subject: `Outreach ${i}` }, "outreach");
      await approve(db, owner, a.id, "portal", a.payloadHash);
      expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: true });
    }
    const extra = await emailCase({ subject: "One too many" }, "outreach");
    await approve(db, owner, extra.id, "portal", extra.payloadHash);
    expect(await sendEmail(db, extra.id, owner)).toMatchObject({ ok: false, code: "cap_reached" });
  });
});

describe("internal approvals and WhatsApp", () => {
  it("APPROVE works for internal items, never for emails", async () => {
    const i = await createApproval(db, { kind: "internal", title: "Focus on QFlow", summary: "Marketing spends this week on QFlow", agentId: "ceo" }, { notify: false });
    expect(await executeCommand(db, { cmd: "approve", code: i.code })).toBe(`Approved ${i.code}: Focus on QFlow`);
    expect((await byId(db, i.id))).toMatchObject({ status: "approved", decidedVia: "whatsapp" });
    expect(await executeCommand(db, { cmd: "approve", code: i.code })).toMatch(/No approval/);

    const e = await emailCase({ subject: "Not over WhatsApp" });
    expect(await executeCommand(db, { cmd: "approve", code: e.code })).toMatch(/only sent from HQ/);
    expect((await byId(db, e.id))?.status).toBe("pending");
    expect(await approve(db, owner, e.id, "whatsapp", null)).toMatchObject({ ok: false });
    expect(await executeCommand(db, { cmd: "reject", code: e.code, reason: "too pushy" })).toMatch(/^Rejected/);
    expect(await byId(db, e.id)).toMatchObject({ status: "rejected", reason: "too pushy" });
  });

  it("expires old items", async () => {
    const a = await createApproval(db, { kind: "internal", title: "Old", summary: "Old item", expiresInHours: -1 }, { notify: false });
    expect(await expireOld(db)).toBeGreaterThanOrEqual(1);
    expect((await byId(db, a.id))?.status).toBe("expired");
    expect(await approve(db, owner, a.id, "portal", null)).toMatchObject({ ok: false });
    expect(await reject(db, owner, a.id, "portal", "")).toMatchObject({ ok: false });
  });
});
