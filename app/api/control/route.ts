import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { checkCode } from "@/lib/auth/mfa";
import { db } from "@/lib/db";
import { resumeAll, setAgentPaused, stopAll } from "@/lib/runtime/control";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stop_all"), reason: z.string().max(300).optional() }),
  z.object({ action: z.literal("resume_all"), code: z.string().min(6).max(8) }),
  z.object({ action: z.literal("pause_agent"), agentId: z.string().max(40) }),
  z.object({ action: z.literal("resume_agent"), agentId: z.string().max(40) }),
]);

export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json());
    const d = db();
    const ctx = auditCtx(owner);
    switch (body.action) {
      case "stop_all":
        // Stopping is always allowed with the session: in an emergency it must be one click.
        return Response.json(await stopAll(d, ctx, "portal", body.reason || "STOP ALL"));
      case "resume_all": {
        // Restarting needs a fresh authenticator code.
        const r = await checkCode(d, owner.userId, body.code);
        if (!r.ok) {
          await audit(d, ctx, "control.resume_all_refused", null, { reason: r.reason });
          throw new HttpError(r.reason === "locked" ? 429 : 400, r.reason === "locked" ? "Too many wrong codes. Try again later." : "That code didn't work.");
        }
        await resumeAll(d, ctx, "portal");
        return Response.json({ ok: true });
      }
      case "pause_agent":
        return Response.json(await setAgentPaused(d, ctx, body.agentId, true));
      case "resume_agent":
        return Response.json(await setAgentPaused(d, ctx, body.agentId, false));
    }
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    if (e instanceof Error && e.message === "Unknown agent") return Response.json({ error: e.message }, { status: 404 });
    return errorResponse(e);
  }
}
