import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { testTemplates } from "@/lib/wasl/owner";

// Settings → "Test templates": one message per template to the owner, with WASL's exact answer for each.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const d = db();
    const results = await testTemplates(d);
    await audit(d, auditCtx(owner), "whatsapp.template_test", null, { results });
    return Response.json({ results });
  } catch (e) {
    return errorResponse(e);
  }
}
