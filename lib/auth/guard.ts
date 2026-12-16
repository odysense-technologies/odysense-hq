import { headers as nextHeaders } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "../db";
import { env } from "../env";
import { auth } from "./auth";
import { getFactor, isSessionVerified } from "./mfa";

export interface Owner {
  userId: string;
  email: string;
  sessionId: string;
  mfaEnrolled: boolean;
  mfaVerified: boolean;
  ip: string | null;
  userAgent: string | null;
}

export async function getOwner(h?: Headers): Promise<Owner | null> {
  const hdrs = h ?? (await nextHeaders());
  const s = await auth().api.getSession({ headers: hdrs });
  if (!s) return null;
  if (s.user.email.toLowerCase() !== env().OWNER_EMAIL) return null;
  const d = db();
  const [factor, verified] = await Promise.all([getFactor(d, s.user.id), isSessionVerified(d, s.session.id)]);
  return {
    userId: s.user.id,
    email: s.user.email,
    sessionId: s.session.id,
    mfaEnrolled: Boolean(factor?.confirmedAt),
    mfaVerified: verified && Boolean(factor?.confirmedAt),
    ip: hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: hdrs.get("user-agent"),
  };
}

/** Server components and actions: signed in AND past TOTP, or redirect. */
export async function requireOwner(): Promise<Owner> {
  const o = await getOwner();
  if (!o) redirect("/login");
  if (!o.mfaVerified) redirect("/mfa");
  return o;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Route handlers: same check, as a JSON error. Mutations also need a same-origin request. */
export async function requireOwnerApi(req: Request, opts: { mutation?: boolean } = {}): Promise<Owner> {
  if (opts.mutation) assertSameOrigin(req);
  const o = await getOwner(req.headers);
  if (!o) throw new HttpError(401, "Sign in required");
  if (!o.mfaVerified) throw new HttpError(403, "Authenticator code required");
  return o;
}

export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) throw new HttpError(403, "Missing origin");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Bad origin");
  }
  if (originHost !== host) throw new HttpError(403, "Cross-site request refused");
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
  console.error(e);
  return Response.json({ error: "Server error" }, { status: 500 });
}

export const auditCtx = (o: Owner) => ({ actor: o.email, sessionId: o.sessionId, ip: o.ip, userAgent: o.userAgent });
