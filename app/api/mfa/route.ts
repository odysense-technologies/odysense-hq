import QRCode from "qrcode";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { assertSameOrigin, auditCtx, errorResponse, getOwner, HttpError } from "@/lib/auth/guard";
import { beginEnrollment, checkCode, markSessionVerified } from "@/lib/auth/mfa";
import { db } from "@/lib/db";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enroll") }),
  z.object({ action: z.literal("verify"), code: z.string().min(6).max(8) }),
]);

// Signed in but not yet past TOTP: set up the authenticator, or enter a code.
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const owner = await getOwner(req.headers);
    if (!owner) throw new HttpError(401, "Sign in required");
    const body = Body.parse(await req.json());
    const d = db();

    if (body.action === "enroll") {
      if (owner.mfaEnrolled) throw new HttpError(409, "An authenticator is already set up");
      const { secret, uri } = await beginEnrollment(d, owner.userId, owner.email);
      await audit(d, auditCtx(owner), "mfa.enroll_started");
      return Response.json({ secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
    }

    const r = await checkCode(d, owner.userId, body.code);
    if (!r.ok) {
      await audit(d, auditCtx(owner), "mfa.failed", null, { reason: r.reason });
      const msg = r.reason === "locked" ? "Too many wrong codes. Try again in 15 minutes." : r.reason === "no-factor" ? "Set up your authenticator first." : "That code didn't work.";
      return Response.json({ error: msg }, { status: r.reason === "locked" ? 429 : 400 });
    }
    await markSessionVerified(d, owner.sessionId);
    await audit(d, auditCtx(owner), owner.mfaEnrolled ? "mfa.verified" : "mfa.enrolled");
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
