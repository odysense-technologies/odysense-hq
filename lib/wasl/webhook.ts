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

/** Digits only, e.g. "+974 3066 6516" -> "97430666516". */
export const normalizeNumber = (n: string) => n.replace(/\D/g, "");

export const hashNumber = (n: string) => createHash("sha256").update(normalizeNumber(n)).digest("hex").slice(0, 16);
