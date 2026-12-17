// One pass over the mailbox: new INBOX and Sent messages, then triage, then website leads.
import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { agents, emailThreads, mailSync } from "../db/schema";
import { and, inArray, isNull, sql } from "drizzle-orm";
import { getSystemState } from "../runtime/control";
import { logEvent } from "../runtime/events";
import { createRun, finishRun } from "../runtime/runs";
import { importWebsiteLeads } from "../leads/website";
import { ingestMail } from "./ingest";
import { parseMail } from "./parse";
import { connectImap, imapConfigured, type Folder, type MailProvider } from "./provider";
import { triagePending } from "./triage";
import { processFollowUps } from "../agents/task-run";

export const BATCH = 25;
export const FIRST_SYNC_DAYS = 3;

export type PollResult = { skipped: string } | { fetched: number; stored: number; inbound: number; triaged: number; modelCalls: number; superseded: number; leadsAdded: number; errors: string[] };

/** Zoho closes the connection on a bad login; say so plainly. */
export function imapErrorText(e: unknown) {
  const raw = String(e instanceof Error ? e.message : e);
  const extra = (e as { responseText?: string; authenticationFailed?: boolean }) ?? {};
  if (extra.authenticationFailed || /auth|login|unexpected close|invalid credentials/i.test(`${raw} ${extra.responseText ?? ""}`)) {
    return `${raw.slice(0, 120)}. Zoho refused the login or closed the connection: check IMAP_USER and IMAP_PASSWORD (a Zoho app password) in Vercel, then redeploy`;
  }
  return raw.slice(0, 300);
}

export async function pollOnce(db: Db, connect: () => Promise<MailProvider> = connectImap): Promise<PollResult> {
  if ((await getSystemState(db)).paused) return { skipped: "STOP ALL is active" };
  const [bd] = await db.select({ paused: agents.paused }).from(agents).where(eq(agents.id, "bd"));
  if (bd?.paused) return { skipped: "BD is paused" };

  const errors: string[] = [];
  let fetched = 0;
  let stored = 0;
  let inbound = 0;
  let superseded = 0;

  if (imapConfigured() || connect !== connectImap) {
    let provider: MailProvider | null = null;
    try {
      provider = await connect();
      // Sent first: if Sarah already answered, the matching inbound message doesn't need a draft.
      for (const folder of ["Sent", "INBOX"] as Folder[]) {
        const [state] = await db.select().from(mailSync).where(eq(mailSync.folder, folder));
        try {
          const batch = await provider.fetchNew(folder, { uidValidity: state?.uidValidity ?? null, lastUid: state?.lastUid ?? 0 }, { limit: BATCH, firstSyncDays: FIRST_SYNC_DAYS });
          for (const raw of batch.mails) {
            fetched++;
            const parsed = await parseMail(raw.source, `${folder}-${batch.uidValidity}-${raw.uid}`);
            const r = await ingestMail(db, folder, raw.uid, parsed);
            if (r.status === "stored") {
              stored++;
              if (r.inbound) inbound++;
              superseded += r.supersededDrafts;
            }
          }
          await db
            .insert(mailSync)
            .values({ folder, uidValidity: batch.uidValidity, lastUid: batch.highestUid, lastSyncAt: new Date(), lastError: null })
            .onConflictDoUpdate({ target: mailSync.folder, set: { uidValidity: batch.uidValidity, lastUid: batch.highestUid, lastSyncAt: new Date(), lastError: null } });
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e).slice(0, 300);
          errors.push(`${folder}: ${msg}`);
          await db.insert(mailSync).values({ folder, lastError: msg }).onConflictDoUpdate({ target: mailSync.folder, set: { lastError: msg } });
        }
      }
    } catch (e) {
      const msg = imapErrorText(e);
      errors.push(`connect: ${msg}`);
      await db.insert(mailSync).values({ folder: "INBOX", lastError: `Can't connect: ${msg}` }).onConflictDoUpdate({ target: mailSync.folder, set: { lastError: `Can't connect: ${msg}` } });
    } finally {
      await provider?.close().catch(() => undefined);
    }
  }

  // Triage when there's anything unsorted (new now, or left over from a failed earlier attempt). An empty poll costs nothing.
  let triaged = 0;
  let modelCalls = 0;
  const [{ unsorted }] = await db
    .select({ unsorted: sql<number>`count(*)::int` })
    .from(emailThreads)
    .where(and(isNull(emailThreads.category), inArray(emailThreads.status, ["open", "needs_reply"])));
  if (unsorted > 0) {
    const run = await createRun(db, { agentId: "bd", trigger: "inbound_email", input: { inbound } });
    if (run.ok) {
      try {
        const t = await triagePending(db, run.runId);
        triaged = t.triaged;
        modelCalls = t.modelCalls;
        await finishRun(db, run.runId, "completed");
      } catch (e) {
        await finishRun(db, run.runId, "failed", String(e).slice(0, 300));
        errors.push(`triage: ${String(e).slice(0, 200)}`);
      }
    }
  }

  try {
    await processFollowUps(db);
  } catch (e) {
    errors.push(`follow-ups: ${String(e).slice(0, 200)}`);
  }

  let leadsAdded = 0;
  try {
    const l = await importWebsiteLeads(db);
    if ("added" in l) leadsAdded = l.added ?? 0;
  } catch (e) {
    errors.push(`leads: ${String(e).slice(0, 200)}`);
  }

  if (stored || leadsAdded || errors.length) {
    await logEvent(db, {
      agentId: "bd",
      level: errors.length ? "warn" : "info",
      type: "mail.poll",
      message: `Mailbox: ${stored} new (${inbound} inbound), ${triaged} sorted, ${leadsAdded} website leads${superseded ? `, ${superseded} draft(s) dropped` : ""}${errors.length ? `; errors: ${errors.join("; ")}` : ""}`,
    });
  }
  return { fetched, stored, inbound, triaged, modelCalls, superseded, leadsAdded, errors };
}
