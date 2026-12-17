// THE ONLY CODE THAT SENDS EMAIL. Nothing else may import nodemailer (eslint rule + a unit test enforce it).
// sendEmail() sends an approval only if the owner approved it AND the payload still hashes to what was approved.
import { and, eq, gte, sql } from "drizzle-orm";
import nodemailer, { type SendMailOptions, type Transporter } from "nodemailer";
import type { Db } from "../db";
import { approvals, type EmailPayload } from "../db/schema";
import { hashPayload } from "../approvals/hash";
import { audit, type AuditContext } from "../audit";
import { logEvent } from "../runtime/events";
import { periodStart } from "../runtime/budget";
import { suppressedOf } from "../crm";

export const OUTREACH_DAILY_CAP = 10;

export interface MailTransport {
  sendMail(msg: SendMailOptions): Promise<{ messageId?: string }>;
}

let transport: MailTransport | null = null;

export function smtpConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

function defaultTransport(): Transporter {
  const port = Number(process.env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtppro.zoho.com",
    port,
    secure: port === 465,
    requireTLS: port !== 465 && process.env.SMTP_HOST !== "127.0.0.1",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    tls: process.env.SMTP_HOST === "127.0.0.1" ? { rejectUnauthorized: false } : undefined,
  });
}

/** Tests swap in a recording transport. */
export function setMailTransport(t: MailTransport | null) {
  transport = t;
}

export type SendResult =
  | { ok: true; messageId: string; alreadySent?: boolean }
  | { ok: false; code: "not_found" | "not_email" | "not_approved" | "hash_mismatch" | "in_progress" | "cap_reached" | "suppressed" | "not_configured" | "smtp_error"; message: string };

export async function sendEmail(db: Db, approvalId: string, ctx: AuditContext): Promise<SendResult> {
  const [a] = await db.select().from(approvals).where(eq(approvals.id, approvalId));
  if (!a) return { ok: false, code: "not_found", message: "No such approval" };
  if (a.kind !== "email") return { ok: false, code: "not_email", message: "Only email approvals can be sent" };
  if (a.status === "sent") return { ok: true, messageId: a.sentMessageId ?? "", alreadySent: true };
  if (a.status === "sending") return { ok: false, code: "in_progress", message: "This email is already being sent" };
  if (a.status !== "approved" || !a.approvedHash) return { ok: false, code: "not_approved", message: "The owner hasn't approved this email" };

  // Recompute from the stored payload: any change after approval (edit or tampering) stops the send.
  const now = hashPayload("email", a.payload);
  if (now !== a.approvedHash || now !== a.payloadHash) {
    await logEvent(db, { agentId: a.agentId, level: "error", type: "email.hash_mismatch", message: `Refused to send approval ${a.code}: the email changed after it was approved` });
    await audit(db, ctx, "email.refused_hash_mismatch", a.id);
    return { ok: false, code: "hash_mismatch", message: "The email changed after it was approved; review it again" };
  }
  if (!smtpConfigured() && !transport) return { ok: false, code: "not_configured", message: "SMTP_USER / SMTP_PASSWORD aren't set" };

  if (a.emailKind === "outreach" || a.emailKind === "follow_up") {
    // Opt-outs are permanent: nothing unprompted goes to an address (or domain) on the suppression list.
    const p = a.payload as EmailPayload;
    const blocked = await suppressedOf(db, { emails: [...p.to, ...p.cc, ...p.bcc] });
    if (blocked.length) return { ok: false, code: "suppressed", message: `${blocked[0].value} opted out; it can't be emailed` };
  }
  if (a.emailKind === "outreach") {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(approvals)
      .where(and(eq(approvals.emailKind, "outreach"), eq(approvals.status, "sent"), gte(approvals.sentAt, periodStart("day"))));
    if (n >= OUTREACH_DAILY_CAP) return { ok: false, code: "cap_reached", message: `Outreach is capped at ${OUTREACH_DAILY_CAP} emails a day` };
  }

  // Claim it: only one caller can move approved -> sending, so a double click sends once.
  const claimed = await db
    .update(approvals)
    .set({ status: "sending", error: null })
    .where(and(eq(approvals.id, a.id), eq(approvals.status, "approved"), eq(approvals.approvedHash, now)))
    .returning({ id: approvals.id });
  if (!claimed.length) {
    const [cur] = await db.select().from(approvals).where(eq(approvals.id, a.id));
    return cur?.status === "sent" ? { ok: true, messageId: cur.sentMessageId ?? "", alreadySent: true } : { ok: false, code: "in_progress", message: "This email is already being sent" };
  }

  const p = a.payload as EmailPayload;
  const domain = p.from.split("@")[1]?.replace(/[>\s]/g, "") || "odysense.com";
  const messageId = `<hq-${a.id}@${domain}>`;
  try {
    const t = transport ?? defaultTransport();
    const attachments = [];
    if (p.attachments?.length) {
      const { readStoredFile } = await import("../files");
      for (const att of p.attachments) {
        const r = await readStoredFile(att.blobPath);
        if (!r) throw new Error(`Attachment missing: ${att.name}`);
        const bytes = r.bytes;
        const { createHash } = await import("node:crypto");
        if (createHash("sha256").update(bytes).digest("hex") !== att.sha256) throw new Error(`Attachment changed: ${att.name}`);
        attachments.push({ filename: att.name, content: bytes, contentType: att.contentType });
      }
    }
    const info = await t.sendMail({
      from: p.from,
      to: p.to,
      cc: p.cc.length ? p.cc : undefined,
      bcc: p.bcc.length ? p.bcc : undefined,
      subject: p.subject,
      text: p.text,
      messageId,
      inReplyTo: p.inReplyTo ?? undefined,
      references: p.references?.length ? p.references : undefined,
      attachments,
    });
    await db.update(approvals).set({ status: "sent", sentAt: new Date(), sentMessageId: info.messageId ?? messageId }).where(eq(approvals.id, a.id));
    await logEvent(db, { agentId: a.agentId, type: "email.sent", message: `Email sent: "${p.subject}" to ${p.to.length + p.cc.length} recipient(s)` });
    await audit(db, ctx, "email.sent", a.id, { hash: now, to: p.to, subject: p.subject });
    return { ok: true, messageId: info.messageId ?? messageId };
  } catch (e) {
    const message = String(e instanceof Error ? e.message : e).slice(0, 500);
    // Marked failed; the owner can retry from HQ, and the same Message-ID lets the recipient's server spot a duplicate.
    await db.update(approvals).set({ status: "failed", error: message }).where(eq(approvals.id, a.id));
    await logEvent(db, { agentId: a.agentId, level: "error", type: "email.failed", message: `Email "${p.subject}" failed: ${message}` });
    await audit(db, ctx, "email.failed", a.id, { error: message });
    return { ok: false, code: "smtp_error", message };
  }
}
