// Text from a stored PDF, Word or text file (RFPs, briefs). The text is untrusted: callers wrap it before a model sees it.
import { readStoredFile } from "../files";

export const MAX_DOC_CHARS = 40_000;

export async function readDocumentText(blobPath: string): Promise<{ ok: true; text: string; truncated: boolean } | { ok: false; error: string }> {
  const f = await readStoredFile(blobPath);
  if (!f) return { ok: false, error: "File not found" };
  const name = blobPath.toLowerCase();
  let text: string;
  try {
    if (name.endsWith(".pdf") || f.contentType === "application/pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(f.bytes));
      const r = await extractText(pdf, { mergePages: true });
      text = Array.isArray(r.text) ? r.text.join("\n") : r.text;
    } else if (name.endsWith(".docx")) {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: f.bytes })).value;
    } else if (/\.(txt|md|csv)$/.test(name) || (f.contentType ?? "").startsWith("text/")) {
      text = f.bytes.toString("utf8");
    } else {
      return { ok: false, error: "Only PDF, Word (.docx) and text files can be read" };
    }
  } catch (e) {
    return { ok: false, error: `Couldn't read the file: ${String(e).slice(0, 200)}` };
  }
  text = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const truncated = text.length > MAX_DOC_CHARS;
  return { ok: true, text: truncated ? text.slice(0, MAX_DOC_CHARS) : text, truncated };
}
