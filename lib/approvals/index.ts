// Approvals: internal decisions (portal or WhatsApp) and email cases (portal only; sent through lib/email/send.ts).
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db";
import { approvals, type EmailPayload } from "../db/schema";
import { audit, type AuditContext } from "../audit";
import { logEvent } from "../runtime/events";
import { agentDef } from "../agents/registry";
import { sendWhatsAppToOwner, TEMPLATES } from "../wasl/owner";
import { hashPayload } from "./hash";

export const DEFAULT_EXPIRY_HOURS = 72;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

export function newCode() {
  return Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

/** "a-k7q2", "A-K7Q2" and "K7Q2" all mean K7Q2. */
export const normalizeCode = (c: string) => c.trim().toUpperCase().replace(/^A-/, "");

export type Approval = typeof approvals.$inferSelect;

export interface NewApproval {
  kind: "internal" | "email" | "pr_merge";
  emailKind?: "reply" | "follow_up" | "outreach" | "proposal" | "status_update";
  title: string;
  summary: string;
  why?: string;
  risk?: "low" | "medium" | "high";
  agentId?: string;
  runId?: string | null;
  threadId?: string | null;
  payload?: EmailPayload | Record<string, unknown>;
  expiresInHours?: number;
}

export async function createApproval(db: Db, x: NewApproval, opts: { notify?: boolean } = {}) {
  const payloadHash = x.payload ? hashPayload(x.kind, x.payload) : null;
  for (let attempt = 0; ; attempt++) {
    const code = newCode();
    const rows = await db
      .insert(approvals)
      .values({
        code,
        kind: x.kind,
        emailKind: x.emailKind ?? null,
        title: x.title,
        summary: x.summary,
        why: x.why ?? null,
        risk: x.risk ?? "low",
        agentId: x.agentId ?? null,
        runId: x.runId ?? null,
        threadId: x.threadId ?? null,
        payload: x.payload ?? null,
        payloadHash,
        expiresAt: new Date(Date.now() + (x.expiresInHours ?? DEFAULT_EXPIRY_HOURS) * 3600_000),
      })
      .onConflictDoNothing()
      .returning();
    if (rows.length) {
      const a = rows[0];
      await logEvent(db, { agentId: a.agentId, type: "approval.created", message: `Approval ${a.code} (${a.kind}): ${a.title}` });
      if (opts.notify !== false) await notifyOwner(db, a);
      return a;
    }
    if (attempt > 5) throw new Error("Couldn't allocate an approval code");
  }
}

/** WhatsApp heads-up. Emails can only be sent from HQ, so their message carries a link instead of a code to reply with. */
export async function notifyOwner(db: Db, a: Approval) {
  const who = a.agentId ? (agentDef(a.agentId)?.role ?? a.agentId) : "CEO";
  const link = `https://hq.odysense.com/go/a-${a.code}`;
  const text =
    a.kind === "email"
      ? `Email ready for you to review and send (${a.risk} risk): ${a.title}\nOpen HQ: ${link}`
      : a.kind === "pr_merge"
        ? `Website change ready for review (${a.risk} risk): ${a.title}\nPreview and merge in HQ: ${link}`
      : `Approval needed from ${who} (${a.risk} risk): ${a.title}\n${a.summary}\nReply APPROVE ${a.code} or REJECT ${a.code} <reason>, or open ${link}`;
  await sendWhatsAppToOwner(db, {
    text,
    idempotencyKey: `approval:${a.id}`,
    template: { name: TEMPLATES.approvalRequest(), body: [`${who} agent`, a.title, a.risk[0].toUpperCase() + a.risk.slice(1), a.code], button: `a-${a.code}` },
  });
}

export async function byCode(db: Db, code: string) {
  const [a] = await db.select().from(approvals).where(eq(approvals.code, normalizeCode(code)));
  return a ?? null;
}

export async function byId(db: Db, id: string) {
  const [a] = await db.select().from(approvals).where(eq(approvals.id, id));
  return a ?? null;
}

export type DecideResult = { ok: true; approval: Approval } | { ok: false; message: string };

/**
 * Approve. `seenHash` is the hash of what the owner was shown: if the payload changed since, the approval is refused.
 * Email approvals are portal-only (and then sent by sendEmail); WhatsApp can approve internal items only.
 */
export async function approve(db: Db, ctx: AuditContext, id: string, via: "portal" | "whatsapp", seenHash: string | null): Promise<DecideResult> {
  const a = await byId(db, id);
  if (!a) return { ok: false, message: "No such approval" };
  if (a.kind !== "internal" && via !== "portal") return { ok: false, message: a.kind === "email" ? "Emails can only be approved and sent in HQ" : "Website changes can only be approved and merged in HQ" };
  if (a.status !== "pending") return { ok: false, message: `This approval is already ${a.status}` };
  if (a.expiresAt < new Date()) return { ok: false, message: "This approval has expired" };
  if (a.payloadHash && seenHash !== null && seenHash !== a.payloadHash) return { ok: false, message: "It changed while you were looking at it; reload and review again" };
  const rows = await db
    .update(approvals)
    .set({ status: "approved", approvedHash: a.payloadHash, decidedBy: ctx.actor, decidedVia: via, decidedAt: new Date() })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .returning();
  if (!rows.length) return { ok: false, message: "Someone decided this a moment ago" };
  await audit(db, ctx, "approval.approved", a.id, { code: a.code, via, hash: a.payloadHash });
  await logEvent(db, { agentId: a.agentId, type: "approval.approved", message: `Approval ${a.code} approved via ${via}` });
  return { ok: true, approval: rows[0] };
}

export async function reject(db: Db, ctx: AuditContext, id: string, via: "portal" | "whatsapp", reason: string): Promise<DecideResult> {
  const rows = await db
    .update(approvals)
    .set({ status: "rejected", reason: reason.slice(0, 1000) || null, decidedBy: ctx.actor, decidedVia: via, decidedAt: new Date() })
    .where(and(eq(approvals.id, id), inArray(approvals.status, ["pending", "failed"])))
    .returning();
  if (!rows.length) return { ok: false, message: "Only pending items can be rejected" };
  const a = rows[0];
  await audit(db, ctx, "approval.rejected", a.id, { code: a.code, via, reason });
  await logEvent(db, { agentId: a.agentId, type: "approval.rejected", message: `Approval ${a.code} rejected via ${via}${reason ? `: ${reason}` : ""}` });
  return { ok: true, approval: a };
}

export async function snooze(db: Db, ctx: AuditContext, id: string, hours: number) {
  const until = new Date(Date.now() + hours * 3600_000);
  const rows = await db.update(approvals).set({ snoozedUntil: until }).where(and(eq(approvals.id, id), eq(approvals.status, "pending"))).returning();
  if (rows.length) await audit(db, ctx, "approval.snoozed", id, { hours });
  return rows.length > 0;
}

/** The owner edits an email: the payload and its hash change, the approval stays pending, the history is kept. */
export async function editEmail(db: Db, ctx: AuditContext, id: string, changes: Pick<EmailPayload, "to" | "cc" | "subject" | "text">): Promise<DecideResult> {
  const a = await byId(db, id);
  if (!a || a.kind !== "email") return { ok: false, message: "No such email" };
  if (a.status !== "pending") return { ok: false, message: `This email is already ${a.status}` };
  const payload: EmailPayload = { ...(a.payload as EmailPayload), ...changes };
  const newHash = hashPayload("email", payload);
  if (newHash === a.payloadHash) return { ok: true, approval: a };
  const edits = [...a.edits, { at: new Date().toISOString(), by: ctx.actor, fromHash: a.payloadHash, toHash: newHash }];
  const rows = await db
    .update(approvals)
    .set({ payload, payloadHash: newHash, edits })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .returning();
  await audit(db, ctx, "approval.edited", id, { fromHash: a.payloadHash, toHash: newHash });
  return rows.length ? { ok: true, approval: rows[0] } : { ok: false, message: "It changed while you were editing" };
}

/** Owner retries a failed send: back to approved with the same approved hash (sendEmail re-checks it). */
export async function retry(db: Db, ctx: AuditContext, id: string) {
  const rows = await db
    .update(approvals)
    .set({ status: "approved", error: null })
    .where(and(eq(approvals.id, id), eq(approvals.status, "failed"), eq(approvals.payloadHash, sql`${approvals.approvedHash}`)))
    .returning();
  if (rows.length) await audit(db, ctx, "approval.retry", id);
  return rows.length > 0;
}

export async function expireOld(db: Db, now = new Date()) {
  const rows = await db
    .update(approvals)
    .set({ status: "expired" })
    .where(and(eq(approvals.status, "pending"), lt(approvals.expiresAt, now)))
    .returning({ id: approvals.id, code: approvals.code, agentId: approvals.agentId });
  for (const r of rows) await logEvent(db, { agentId: r.agentId, type: "approval.expired", message: `Approval ${r.code} expired` });
  return rows.length;
}

export async function pendingApprovals(db: Db, opts: { includeSnoozed?: boolean } = {}, now = new Date()) {
  return db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.status, "pending"),
        opts.includeSnoozed ? undefined : or(isNull(approvals.snoozedUntil), lte(approvals.snoozedUntil, now)),
      ),
    )
    .orderBy(asc(approvals.createdAt));
}

export async function pendingCount(db: Db) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(approvals).where(eq(approvals.status, "pending"));
  return r?.n ?? 0;
}

export async function recentDecisions(db: Db, limit = 30) {
  return db.select().from(approvals).where(inArray(approvals.status, ["approved", "sending", "sent", "failed", "rejected", "expired"])).orderBy(desc(approvals.updatedAt)).limit(limit);
}

