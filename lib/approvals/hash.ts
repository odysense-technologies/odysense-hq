import { createHash } from "node:crypto";
import type { EmailPayload } from "../db/schema";

const norm = (list: string[] | undefined) => (list ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean).sort();

/** The exact fields that leave HQ when an email is sent, in a fixed order. Anything that changes these changes the hash. */
export function canonicalEmail(p: EmailPayload) {
  return {
    from: p.from.trim(),
    to: norm(p.to),
    cc: norm(p.cc),
    bcc: norm(p.bcc),
    subject: p.subject,
    text: p.text,
    inReplyTo: p.inReplyTo ?? null,
    references: p.references ?? [],
    attachments: [...(p.attachments ?? [])].map((a) => ({ name: a.name, sha256: a.sha256 })).sort((a, b) => a.sha256.localeCompare(b.sha256)),
  };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function hashPayload(kind: string, payload: unknown): string {
  const canonical = kind === "email" ? canonicalEmail(payload as EmailPayload) : payload;
  return createHash("sha256").update(stable({ kind, payload: canonical })).digest("hex");
}
