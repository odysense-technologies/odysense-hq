import { createHash, randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { readStoredFile } from "@/lib/files";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED = /^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/(plain|csv|markdown)|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))$/;

// Upload a chat attachment to private Blob storage.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new HttpError(503, "File storage isn't connected yet");
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file");
    if (file.size > MAX_BYTES) throw new HttpError(413, "Files are limited to 15 MB");
    if (!ALLOWED.test(file.type)) throw new HttpError(415, "That file type isn't supported");
    const bytes = Buffer.from(await file.arrayBuffer());
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const safeName = file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
    const blob = await put(`chat/${randomUUID()}/${safeName}`, bytes, { access: "private", contentType: file.type });
    await audit(db(), auditCtx(owner), "file.uploaded", blob.pathname, { size: file.size, sha256 });
    return Response.json({ name: safeName, url: blob.pathname, size: file.size, sha256 });
  } catch (e) {
    return errorResponse(e);
  }
}

// Download a stored attachment (owner only).
export async function GET(req: Request) {
  try {
    await requireOwnerApi(req);
    const p = new URL(req.url).searchParams.get("p") ?? "";
    if (!/^(local\/)?(chat\/[0-9a-f-]{36}|mail\/[0-9a-f]{24}|docs\/[0-9a-f-]{36})\/[\w.\- ]+$/.test(p)) throw new HttpError(400, "Bad path");
    const r = await readStoredFile(p);
    if (!r) throw new HttpError(404, "Not found");
    const name = p.split("/").pop()!;
    return new Response(new Uint8Array(r.bytes), {
      headers: {
        "Content-Type": r.contentType ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${name.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
