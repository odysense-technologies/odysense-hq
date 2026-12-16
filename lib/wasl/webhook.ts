import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const MAX_SKEW_SECONDS = 300;

/** Verifies X-WASL-Signature = "sha256=" + hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`), within 5 minutes. */
export function verifySignature(rawBody: string, timestamp: string | null, signature: string | null, secret: string, nowMs = Date.now()) {
  if (!timestamp || !signature || !/^\d{9,11}$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(signature.trim());
  if (!m) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  const given = Buffer.from(m[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function sign(rawBody: string, secret: string, timestamp = Math.floor(Date.now() / 1000).toString()) {
  return { timestamp, signature: `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}` };
}

export const MIN_URL_KEY_LENGTH = 32;

/** Constant-time check of the `key` query parameter against WASL_WEBHOOK_TOKEN. */
export function verifyUrlKey(url: string, expected: string | undefined) {
  if (!expected || expected.length < MIN_URL_KEY_LENGTH) return false;
  let given: string | null;
  try {
    given = new URL(url).searchParams.get("key");
  } catch {
    return false;
  }
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type WebhookAuth = { ok: true; method: "signature" | "url-key" } | { ok: false; status: 401 | 503; reason: string };

/**
 * WASL webhook authentication. An HMAC signature is used when WASL sends one and WASL_WEBHOOK_SECRET is set.
 * WASL has no signing option yet, so the fallback is a long random key in the webhook URL (WASL_WEBHOOK_TOKEN).
 */
export function authenticateWebhook(
  x: { url: string; rawBody: string; timestamp: string | null; signature: string | null },
  env: { secret?: string; urlKey?: string },
  nowMs = Date.now(),
): WebhookAuth {
  const hasSecret = Boolean(env.secret);
  const hasKey = Boolean(env.urlKey && env.urlKey.length >= MIN_URL_KEY_LENGTH);
  if (!hasSecret && !hasKey) return { ok: false, status: 503, reason: "not configured" };
  if (hasSecret && x.signature) {
    return verifySignature(x.rawBody, x.timestamp, x.signature, env.secret!, nowMs)
      ? { ok: true, method: "signature" }
      : { ok: false, status: 401, reason: "bad signature" };
  }
  if (hasKey && verifyUrlKey(x.url, env.urlKey)) return { ok: true, method: "url-key" };
  return { ok: false, status: 401, reason: hasKey ? "missing or wrong key" : "missing signature" };
}

export const InboundSchema = z.object({
  event: z.string(),
  timestamp: z.string().optional(),
  phone_number_id: z.string().optional(),
  message: z
    .object({
      id: z.string().min(1).max(200),
      from: z.string().min(5).max(20),
      timestamp: z.string().optional(),
      type: z.string(),
      text: z.object({ body: z.string().max(10_000) }).optional(),
    })
    .optional(),
  contact: z.object({ wa_id: z.string().optional(), profile_name: z.string().optional() }).optional(),
});
export type Inbound = z.infer<typeof InboundSchema>;

/** Digits only, e.g. "+974 5555 0000" -> "97455550000". */
export const normalizeNumber = (n: string) => n.replace(/\D/g, "");

export const hashNumber = (n: string) => createHash("sha256").update(normalizeNumber(n)).digest("hex").slice(0, 16);
