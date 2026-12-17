import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "../db";
import { approvals, emailMessages, emailThreads, type EmailAttachment } from "../db/schema";
import { isOptOut, suppress } from "../crm";
import { logEvent } from "../runtime/events";
import type { Folder } from "./provider";
import { subjectKey, type ParsedMail } from "./parse";

export const mailboxAddress = () => (process.env.IMAP_USER ?? "").toLowerCase();
const MAX_ATTACHMENT = 15 * 1024 * 1024;
const THREAD_WINDOW_DAYS = 30;

export type IngestResult = { status: "duplicate" } | { status: "stored"; threadId: string; inbound: boolean; newThread: boolean; supersededDrafts: number };

async function storeAttachments(messageKey: string, files: ParsedMail["attachments"]): Promise<EmailAttachment[]> {
  const out: EmailAttachment[] = [];
  for (const f of files) {
    const sha256 = createHash("sha256").update(f.content).digest("hex");
    let blobPath = "";
    if (process.env.BLOB_READ_WRITE_TOKEN && f.size <= MAX_ATTACHMENT) {
      const { put } = await import("@vercel/blob");
      const safe = f.filename.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
      blobPath = (await put(`mail/${messageKey}/${safe}`, f.content, { access: "private", contentType: f.contentType, addRandomSuffix: true })).pathname;
    }
    out.push({ name: f.filename, blobPath, sha256, size: f.size, contentType: f.contentType });
  }
  return out;
}

/** Stores one message, threads it, and handles "Sarah already replied" for messages in the Sent folder. */
export async function ingestMail(db: Db, folder: Folder, uid: number | null, m: ParsedMail): Promise<IngestResult> {
  const [dupe] = await db.select({ id: emailMessages.id }).from(emailMessages).where(eq(emailMessages.messageId, m.messageId));
  if (dupe) return { status: "duplicate" };

  const me = mailboxAddress();
  const outbound = folder === "Sent" || (me !== "" && m.from.address === me);
  const sentByHq = m.messageId.startsWith("<hq-");
  const counterpart = outbound ? (m.to[0] ?? m.cc[0] ?? null) : m.from.address;
  const key = subjectKey(m.subject);

  // Thread: by reply headers first, then same subject with the same person in the last 30 days.
  let threadId: string | null = null;
  const refs = [m.inReplyTo, ...m.references].filter((r): r is string => Boolean(r));
  if (refs.length) {
    const [hit] = await db.select({ threadId: emailMessages.threadId }).from(emailMessages).where(inArray(emailMessages.messageId, refs)).limit(1);
    threadId = hit?.threadId ?? null;
  }
  if (!threadId && counterpart) {
    const [hit] = await db
      .select({ id: emailThreads.id })
      .from(emailThreads)
      .where(and(eq(emailThreads.subjectKey, key), eq(emailThreads.counterpart, counterpart), gte(emailThreads.lastMessageAt, new Date(Date.now() - THREAD_WINDOW_DAYS * 86400_000))))
      .orderBy(desc(emailThreads.lastMessageAt))
      .limit(1);
    threadId = hit?.id ?? null;
  }
  const newThread = !threadId;
  if (!threadId) {
    const [t] = await db
      .insert(emailThreads)
      .values({ subject: m.subject, subjectKey: key, counterpart, counterpartName: outbound ? null : m.from.name, lastMessageAt: m.date, lastInboundAt: outbound ? null : m.date })
      .returning({ id: emailThreads.id });
    threadId = t.id;
  }

  const attachments = await storeAttachments(createHash("sha256").update(m.messageId).digest("hex").slice(0, 24), m.attachments);
  const inserted = await db
    .insert(emailMessages)
    .values({
      threadId,
      folder,
      uid,
      messageId: m.messageId,
      inReplyTo: m.inReplyTo,
      references: m.references,
      direction: outbound ? "out" : "in",
      sentByHq,
      fromAddr: m.from.address,
      fromName: m.from.name,
      toAddrs: m.to,
      ccAddrs: m.cc,
      subject: m.subject,
      text: m.text,
      attachments,
      bulk: m.bulk,
      sentAt: m.date,
    })
    .onConflictDoNothing()
    .returning({ id: emailMessages.id });
  if (!inserted.length) return { status: "duplicate" };
  // "Unsubscribe" / "stop emailing me": add the sender to the permanent opt-out list. Only ever restricts what HQ may send.
  if (!outbound && !m.bulk && m.from.address && isOptOut(m.subject, m.text ?? "")) {
    const row = await suppress(db, { kind: "email", value: m.from.address, reason: `Asked to stop: "${m.subject.slice(0, 120)}"`, source: "email_reply" });
    if (row) await logEvent(db, { agentId: "sales", type: "crm.opt_out", message: `${row.value} opted out by email; they won't be emailed again` });
  }

  const [t] = await db.select().from(emailThreads).where(eq(emailThreads.id, threadId));
  const later = !t || m.date >= t.lastMessageAt;
  let supersededDrafts = 0;
  if (outbound) {
    await db
      .update(emailThreads)
      .set({ ...(later ? { lastMessageAt: m.date, status: "answered", answeredBy: sentByHq ? "hq" : "sarah" } : {}) })
      .where(eq(emailThreads.id, threadId));
    if (!sentByHq) {
      // Sarah answered this thread herself: drop drafts waiting for the owner so nobody gets two replies.
      const dropped = await db
        .update(approvals)
        .set({ status: "rejected", reason: "Sarah already replied in this thread", decidedBy: "system", decidedVia: "mailbox", decidedAt: new Date() })
        .where(and(eq(approvals.threadId, threadId), eq(approvals.kind, "email"), eq(approvals.status, "pending")))
        .returning({ code: approvals.code });
      supersededDrafts = dropped.length;
      if (dropped.length) {
        await logEvent(db, { agentId: "bd", type: "email.draft_superseded", message: `Sarah replied to "${m.subject}" herself; dropped draft ${dropped.map((d) => d.code).join(", ")}` });
      }
    }
  } else {
    await db
      .update(emailThreads)
      .set({ lastInboundAt: m.date, ...(later ? { lastMessageAt: m.date, status: m.bulk ? "open" : "needs_reply", answeredBy: null } : {}), ...(t?.counterpartName ? {} : { counterpartName: m.from.name }) })
      .where(eq(emailThreads.id, threadId));
  }
  return { status: "stored", threadId, inbound: !outbound, newThread, supersededDrafts };
}
