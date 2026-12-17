// THE ONLY CODE THAT MERGES INTO THE WEBSITE. Like sendEmail(): the owner must have approved this exact change, the stored
// payload must still hash to what was approved, and the pull request's head must still be the approved commit
// (GitHub re-checks that too, because the merge call carries the SHA).
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db";
import { approvals, websiteChanges } from "../db/schema";
import { hashPayload } from "../approvals/hash";
import { audit, type AuditContext } from "../audit";
import { logEvent } from "../runtime/events";
import { getPullRequest, GitHubError, mergePullRequest } from "../github/client";

export interface PrPayload {
  repo: string;
  number: number;
  url: string;
  headSha: string;
  title: string;
  branch: string;
  files: string[];
}

export type MergeResult = { ok: true; sha: string; alreadyMerged?: boolean } | { ok: false; code: string; message: string };

export async function mergeWebsitePR(db: Db, approvalId: string, ctx: AuditContext): Promise<MergeResult> {
  const [a] = await db.select().from(approvals).where(eq(approvals.id, approvalId));
  if (!a || a.kind !== "pr_merge") return { ok: false, code: "not_found", message: "No such website change" };
  if (a.status === "sent") return { ok: true, sha: a.sentMessageId ?? "", alreadyMerged: true };
  // "failed" = an approved merge that GitHub refused or that errored; pressing Merge again retries it, with every check re-run.
  if (!["approved", "failed"].includes(a.status) || !a.approvedHash) return { ok: false, code: "not_approved", message: "The owner hasn't approved this change" };
  if (hashPayload(a.kind, a.payload) !== a.approvedHash) {
    await logEvent(db, { agentId: a.agentId, level: "error", type: "website.hash_mismatch", message: `Refused to merge ${a.code}: the change record was altered after approval` });
    return { ok: false, code: "hash_mismatch", message: "The change changed after it was approved; review it again" };
  }
  const p = a.payload as unknown as PrPayload;
  let pr;
  try {
    pr = await getPullRequest(p.number);
  } catch (e) {
    return { ok: false, code: "github_error", message: e instanceof GitHubError ? e.message : String(e) };
  }
  if (pr.merged) {
    await db.update(approvals).set({ status: "sent", sentAt: new Date(), sentMessageId: pr.head.sha }).where(eq(approvals.id, a.id));
    return { ok: true, sha: pr.head.sha, alreadyMerged: true };
  }
  if (pr.state !== "open") return { ok: false, code: "closed", message: "The pull request is closed" };
  if (pr.head.sha !== p.headSha) {
    await logEvent(db, { agentId: a.agentId, level: "warn", type: "website.head_moved", message: `Not merging #${p.number}: new commits since approval (${p.headSha.slice(0, 7)} → ${pr.head.sha.slice(0, 7)})` });
    return { ok: false, code: "head_moved", message: "New commits were pushed after you approved; it needs a fresh review" };
  }
  const claimed = await db
    .update(approvals)
    .set({ status: "sending" })
    .where(and(eq(approvals.id, a.id), inArray(approvals.status, ["approved", "failed"])))
    .returning({ id: approvals.id });
  if (!claimed.length) return { ok: false, code: "in_progress", message: "Already merging" };
  try {
    const r = await mergePullRequest(p.number, p.headSha, `${p.title} (#${p.number})`);
    await db.update(approvals).set({ status: "sent", sentAt: new Date(), sentMessageId: r.sha }).where(eq(approvals.id, a.id));
    await db.update(websiteChanges).set({ status: "merged", headSha: p.headSha }).where(and(eq(websiteChanges.kind, "pr"), eq(websiteChanges.number, p.number)));
    await logEvent(db, { agentId: a.agentId, type: "website.merged", message: `Merged website PR #${p.number}: ${p.title}` });
    await audit(db, ctx, "website.merged", a.id, { number: p.number, sha: p.headSha });
    return { ok: true, sha: r.sha };
  } catch (e) {
    const message = e instanceof GitHubError ? e.message : String(e);
    await db.update(approvals).set({ status: "failed", error: message.slice(0, 500) }).where(eq(approvals.id, a.id));
    await logEvent(db, { agentId: a.agentId, level: "error", type: "website.merge_failed", message: `Merging #${p.number} failed: ${message}` });
    return { ok: false, code: "github_error", message };
  }
}
