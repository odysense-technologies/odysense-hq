// Data retention: operational noise is pruned; business records are kept. Runs nightly (and from Settings → Run now).
import { and, inArray, lt } from "drizzle-orm";
import type { Db } from "./db";
import { agentEvents, inboxLoops, outboundMessages, rateLimit, runSteps, runs, scheduledJobs, schedulerDays, session, verification } from "./db/schema";

const DAY = 86400_000;

/** What is pruned, and after how long. Everything else is kept. Shown in Settings. */
export const RETENTION = [
  { what: "Activity log (Logs page events)", days: 90 },
  { what: "Run step details (each model and tool call); the run and its cost stay", days: 90 },
  { what: "WhatsApp send records (used to avoid double sends)", days: 180 },
  { what: "Scheduler bookkeeping (jobs run per day, mailbox watchers)", days: 180 },
  { what: "Expired sign-in sessions, links and rate-limit counters", days: 1 },
] as const;

export const KEPT =
  "Kept: emails, approvals and what was sent, the audit log, conversations with the CEO, tasks, leads, CRM, consent and opt-outs, " +
  "projects, reports, KPI snapshots, AI usage and costs, knowledge base and prompt versions.";

export async function pruneOld(db: Db, now = new Date()) {
  const before = (days: number) => new Date(now.getTime() - days * DAY);
  const n = (r: unknown) => (r as { rowCount?: number }).rowCount ?? (Array.isArray(r) ? r.length : 0);
  const out: Record<string, number> = {};

  out.events = n(await db.delete(agentEvents).where(lt(agentEvents.createdAt, before(90))));
  const oldRuns = db.select({ id: runs.id }).from(runs).where(and(lt(runs.createdAt, before(90)), inArray(runs.status, ["completed", "failed", "stopped"])));
  out.runSteps = n(await db.delete(runSteps).where(inArray(runSteps.runId, oldRuns)));
  out.outbound = n(await db.delete(outboundMessages).where(lt(outboundMessages.createdAt, before(180))));
  const oldDay = new Date(now.getTime() - 180 * DAY).toISOString().slice(0, 10);
  out.schedulerJobs = n(await db.delete(scheduledJobs).where(lt(scheduledJobs.day, oldDay)));
  out.schedulerDays = n(await db.delete(schedulerDays).where(lt(schedulerDays.day, oldDay)));
  out.inboxLoops = n(await db.delete(inboxLoops).where(lt(inboxLoops.day, oldDay)));
  out.sessions = n(await db.delete(session).where(lt(session.expiresAt, before(1))));
  out.verifications = n(await db.delete(verification).where(lt(verification.expiresAt, before(1))));
  out.rateLimits = n(await db.delete(rateLimit).where(lt(rateLimit.lastRequest, before(1).getTime())));
  return out;
}

export const pruneSummary = (o: Record<string, number>) =>
  Object.entries(o)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ") || "nothing to prune";
