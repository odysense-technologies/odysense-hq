import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";
import { ownerName, sendWhatsAppToOwner, TEMPLATES, windowOpen } from "@/lib/wasl/owner";

// "Send test WhatsApp" in Settings: proves the WASL key, the number and the templates work.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const d = db();
    const open = await windowOpen(d);
    const text = "Test from Odysense HQ: WhatsApp sending works. Reply STATUS to check that I can hear you too.";
    const r = await sendWhatsAppToOwner(d, {
      text,
      idempotencyKey: `test:${Date.now()}`,
      template: { name: TEMPLATES.updateWaiting(), body: [ownerName(), "a test message"] },
    });
    if (r.sent && r.via === "text") await d.insert(messages).values({ channel: "whatsapp", role: "ceo", body: text });
    await audit(d, auditCtx(owner), "whatsapp.test", null, { result: r, windowOpen: open });
    return Response.json({ ...r, windowOpen: open });
  } catch (e) {
    return errorResponse(e);
  }
}
