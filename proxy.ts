import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// Optimistic gate: no session cookie, no portal. Every page, action and route
// handler still checks the session and TOTP server-side.
const PUBLIC = [/^\/login\/?$/, /^\/api\/auth\//, /^\/api\/health\/?$/, /^\/api\/cron\//, /^\/api\/wasl\/webhook\/?$/];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  if (getSessionCookie(request, { cookiePrefix: "hq" })) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico|icon.png|fonts/|.well-known/workflow/).*)" }],
};
