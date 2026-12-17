// Google service-account access tokens (JWT bearer flow) for Search Console and GA4. The key comes from
// GSC_SERVICE_ACCOUNT_B64 (base64 of the JSON key) and is never logged.
import { createSign } from "node:crypto";

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const cache = new Map<string, { token: string; exp: number }>();

export function googleConfigured() {
  return Boolean(process.env.GSC_SERVICE_ACCOUNT_B64);
}

function account(): ServiceAccount {
  const b64 = process.env.GSC_SERVICE_ACCOUNT_B64;
  if (!b64) throw new Error("GSC_SERVICE_ACCOUNT_B64 isn't set");
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as ServiceAccount;
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export async function googleToken(scope: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const hit = cache.get(scope);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const sa = account();
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope, aud, iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
  const res = await fetchImpl(aud, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google token refused: ${j.error ?? res.status} ${j.error_description ?? ""}`.trim());
  cache.set(scope, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

export async function googleJson<T>(url: string, scope: string, body?: unknown): Promise<T> {
  const token = await googleToken(scope);
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; status?: string } };
  if (!res.ok) throw new Error(`Google API ${res.status}: ${j.error?.message ?? j.error?.status ?? "error"}`.slice(0, 300));
  return j;
}
