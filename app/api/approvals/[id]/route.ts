import { z } from "zod";
import { approve, byId, editEmail, reject, retry, snooze } from "@/lib/approvals";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { mergeWebsitePR } from "@/lib/website/merge";

const Emails = z.array(z.string().trim().email()).max(20);
const Body = z.discriminatedUnion("action", [
  // Email: approve exactly what was shown (hash) and send in one step.
  z.object({ action: z.literal("send"), hash: z.string().length(64) }),
  // Website change: approve exactly what was shown and merge (only if the PR's head is still the approved commit).
  z.object({ action: z.literal("merge"), hash: z.string().length(64) }),
  z.object({ action: z.literal("approve"), hash: z.string().length(64).nullable() }),
  z.object({ action: z.literal("reject"), reason: z.string().max(1000).default("") }),
  z.object({ action: z.literal("snooze"), hours: z.number().int().min(1).max(168) }),
  z.object({ action: z.literal("edit"), to: Emails.min(1), cc: Emails, subject: z.string().min(1).max(300), text: z.string().min(1).max(50_000) }),
  z.object({ action: z.literal("retry") }),
]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "Bad id");
    const body = Body.parse(await req.json());
    const d = db();
    const ctx = auditCtx(owner);
    const a = await byId(d, id);
    if (!a) throw new HttpError(404, "Not found");

    switch (body.action) {
      case "send": {
        if (a.kind !== "email") throw new HttpError(400, "Not an email");
        if (a.status === "pending") {
          const r = await approve(d, ctx, id, "portal", body.hash);
          if (!r.ok) throw new HttpError(409, r.message);
        }
        const s = await sendEmail(d, id, ctx);
        if (!s.ok) throw new HttpError(s.code === "hash_mismatch" || s.code === "in_progress" ? 409 : s.code === "smtp_error" ? 502 : 400, s.message);
        return Response.json({ ok: true, alreadySent: Boolean(s.alreadySent) });
      }
      case "merge": {
        if (a.kind !== "pr_merge") throw new HttpError(400, "Not a website change");
        if (a.status === "pending") {
          const r = await approve(d, ctx, id, "portal", body.hash);
          if (!r.ok) throw new HttpError(409, r.message);
        }
        const m = await mergeWebsitePR(d, id, ctx);
        if (!m.ok) throw new HttpError(m.code === "github_error" ? 502 : 409, m.message);
        return Response.json({ ok: true, alreadySent: Boolean(m.alreadyMerged) });
      }
      case "approve": {
        if (a.kind === "email") throw new HttpError(400, "Use Send for emails");
        if (a.kind === "pr_merge") throw new HttpError(400, "Use Merge for website changes");
        const r = await approve(d, ctx, id, "portal", body.hash);
        if (!r.ok) throw new HttpError(409, r.message);
        return Response.json({ ok: true });
      }
      case "reject": {
        const r = await reject(d, ctx, id, "portal", body.reason);
        if (!r.ok) throw new HttpError(409, r.message);
        return Response.json({ ok: true });
      }
      case "snooze":
        if (!(await snooze(d, ctx, id, body.hours))) throw new HttpError(409, "Only pending items can be snoozed");
        return Response.json({ ok: true });
      case "edit": {
        const r = await editEmail(d, ctx, id, { to: body.to, cc: body.cc, subject: body.subject, text: body.text });
        if (!r.ok) throw new HttpError(409, r.message);
        return Response.json({ ok: true, hash: r.approval.payloadHash });
      }
      case "retry": {
        if (!(await retry(d, ctx, id))) throw new HttpError(409, "Only failed, unchanged emails can be retried");
        const s = await sendEmail(d, id, ctx);
        if (!s.ok) throw new HttpError(502, s.message);
        return Response.json({ ok: true });
      }
    }
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: e.issues[0]?.message ?? "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
