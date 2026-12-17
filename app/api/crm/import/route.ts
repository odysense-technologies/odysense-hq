import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { importCsv } from "@/lib/crm";
import { db } from "@/lib/db";

export const maxDuration = 60;

// CSV import (Sellbird `companies` / `export`, or any sheet with company, website, city, phone, signals… columns).
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a CSV file");
    if (file.size > 2_000_000) throw new HttpError(400, "The file is over 2 MB");
    const source = String(form.get("source") || "sellbird") === "manual" ? "manual" : "sellbird";
    const d = db();
    const result = await importCsv(d, await file.text(), source);
    if ("error" in result) throw new HttpError(400, result.error as string);
    await audit(d, auditCtx(owner), "crm.import", null, { name: file.name, ...result });
    return Response.json({ ok: true, result });
  } catch (e) {
    return errorResponse(e);
  }
}
