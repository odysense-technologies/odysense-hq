// Private file storage: Vercel Blob in production; a local folder in development and tests (never in production).
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EmailAttachment } from "./db/schema";

const LOCAL_DIR = path.join(process.cwd(), ".hq-files");
const blobEnabled = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export async function storeFile(prefix: string, name: string, bytes: Buffer, contentType: string): Promise<EmailAttachment> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const safe = name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
  let blobPath: string;
  if (blobEnabled()) {
    const { put } = await import("@vercel/blob");
    blobPath = (await put(`${prefix}/${randomUUID()}/${safe}`, bytes, { access: "private", contentType })).pathname;
  } else {
    if (process.env.VERCEL_ENV === "production") throw new Error("File storage isn't connected (BLOB_READ_WRITE_TOKEN)");
    blobPath = `local/${prefix}/${randomUUID()}/${safe}`;
    const file = path.join(LOCAL_DIR, blobPath);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  return { name: safe, blobPath, sha256, size: bytes.length, contentType };
}

export async function readStoredFile(blobPath: string): Promise<{ bytes: Buffer; contentType: string | null } | null> {
  if (blobPath.startsWith("local/")) {
    if (process.env.VERCEL_ENV === "production") return null;
    const file = path.resolve(LOCAL_DIR, blobPath);
    if (!file.startsWith(LOCAL_DIR + path.sep)) return null;
    try {
      return { bytes: await readFile(file), contentType: null };
    } catch {
      return null;
    }
  }
  if (!blobEnabled()) return null;
  const { get } = await import("@vercel/blob");
  const r = await get(blobPath, { access: "private" });
  if (!r) return null;
  return { bytes: Buffer.from(await new Response(r.stream).arrayBuffer()), contentType: r.blob.contentType ?? null };
}
