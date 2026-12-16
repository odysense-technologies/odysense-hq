import { simpleParser, type AddressObject } from "mailparser";

export interface ParsedMail {
  messageId: string;
  inReplyTo: string | null;
  references: string[];
  from: { address: string; name: string | null };
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  date: Date;
  bulk: boolean;
  attachments: { filename: string; contentType: string; content: Buffer; size: number }[];
}

const addrs = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ?? "").toLowerCase())).filter(Boolean);

const MAX_TEXT = 50_000;

export async function parseMail(source: Buffer, fallbackId: string): Promise<ParsedMail> {
  const m = await simpleParser(source, { skipHtmlToText: false, skipTextToHtml: true, skipImageLinks: true });
  const from = m.from?.value[0];
  const refs = Array.isArray(m.references) ? m.references : m.references ? [m.references] : [];
  const header = (k: string) => String(m.headers.get(k) ?? "").toLowerCase();
  const bulk =
    // mailparser folds List-* headers (List-Unsubscribe, List-Id…) into one "list" entry.
    m.headers.has("list") ||
    m.headers.has("list-unsubscribe") ||
    m.headers.has("list-id") ||
    /bulk|list|junk/.test(header("precedence")) ||
    (header("auto-submitted") !== "" && header("auto-submitted") !== "no");
  const text = (m.text ?? (typeof m.html === "string" ? m.html.replace(/<[^>]+>/g, " ") : "")).replace(/\r\n/g, "\n").trim();
  return {
    messageId: (m.messageId ?? `<${fallbackId}@hq.local>`).trim(),
    inReplyTo: m.inReplyTo?.trim() ?? null,
    references: refs.map((r) => r.trim()),
    from: { address: (from?.address ?? "unknown@unknown").toLowerCase(), name: from?.name || null },
    to: addrs(m.to),
    cc: addrs(m.cc),
    subject: m.subject?.trim() || "(no subject)",
    text: text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\n[…truncated]" : text,
    date: m.date ?? new Date(),
    bulk,
    attachments: m.attachments
      .filter((a) => a.contentDisposition !== "inline" || !a.contentId)
      .map((a) => ({ filename: a.filename || "attachment", contentType: a.contentType, content: a.content, size: a.size })),
  };
}

/** "Re: RE: Fwd: Quote" -> "quote" */
export function subjectKey(s: string) {
  let k = s.trim();
  for (;;) {
    const next = k.replace(/^\s*(re|fw|fwd|aw|wg|رد|إعادة توجيه)\s*(\[\d+\])?\s*:\s*/i, "");
    if (next === k) break;
    k = next;
  }
  return k.replace(/\s+/g, " ").toLowerCase();
}
