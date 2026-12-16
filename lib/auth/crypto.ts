import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM with a 32-byte key given as 64 hex characters.
// Output: "v1.<iv>.<tag>.<ciphertext>", each part base64url.

function key(hex: string): Buffer {
  const k = Buffer.from(hex, "hex");
  if (k.length !== 32) throw new Error("Encryption key must be 32 bytes (64 hex characters)");
  return k;
}

export function encrypt(plain: string, hexKey: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(hexKey), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decrypt(payload: string, hexKey: string): string {
  const [v, iv, tag, ct] = payload.split(".");
  if (v !== "v1" || !iv || !tag || ct === undefined) throw new Error("Unrecognised ciphertext");
  const d = createDecipheriv("aes-256-gcm", key(hexKey), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}
