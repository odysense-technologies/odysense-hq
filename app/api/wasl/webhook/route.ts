import { after } from "next/server";
import { start } from "workflow/api";
import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";
import { logEvent } from "@/lib/runtime/events";
import { executeCommand, parseCommand } from "@/lib/wasl/commands";
import { sendWhatsAppToOwner } from "@/lib/wasl/owner";
import { authenticateWebhook, hashNumber, InboundSchema, normalizeNumber } from "@/lib/wasl/webhook";
import { ceoTurn } from "@/workflows/ceo-turn";

export const dynamic = "force-dynamic";

const ok = () => Response.json({ ok: true });

// Inbound WhatsApp messages forwarded by WASL. Authenticated by HMAC signature, or (until WASL signs webhooks)
// by a secret key in the URL; duplicates are ignored and only the owner's number is acted on.
export async function POST(req: Request) {
  const owner = normalizeNumber(process.env.OWNER_WHATSAPP_NUMBER ?? "");
  if (!owner) return Response.json({ error: "Webhook not configured" }, { status: 503 });

  const raw = await req.text();
  if (raw.length > 64_000) return Response.json({ error: "Too large" }, { status: 413 });
  const auth = authenticateWebhook(
    { url: req.url, rawBody: raw, timestamp: req.headers.get("x-wasl-timestamp"), signature: req.headers.get("x-wasl-signature") },
    { secret: process.env.WASL_WEBHOOK_SECRET, urlKey: process.env.WASL_WEBHOOK_TOKEN },
  );
  if (!auth.ok) {
    if (auth.status === 503) return Response.json({ error: "Webhook not configured" }, { status: 503 });
    await logEvent(db(), { level: "warn", type: "whatsapp.rejected", message: `Rejected a webhook call (${auth.reason})` });
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const d = db();

  let payload;
  try {
    payload = InboundSchema.parse(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Bad payload" }, { status: 400 });
  }
  const m = payload.message;
  if (payload.event !== "message_received" || !m) return ok();

  if (normalizeNumber(m.from) !== owner) {
    // Customers may write to the same number: record that it happened, never what they wrote.
    await logEvent(d, { level: "info", type: "whatsapp.ignored_sender", message: `Ignored a ${m.type} message from a non-owner number`, data: { sender: hashNumber(m.from) } });
    return ok();
  }

  const text = m.type === "text" ? (m.text?.body ?? "").trim() : "";
  const body = text || `[${m.type} message]`;
  const inserted = await d
    .insert(messages)
    .values({ channel: "whatsapp", role: "owner", body, externalId: m.id })
    .onConflictDoNothing()
    .returning({ id: messages.id });
  if (!inserted.length) return ok(); // duplicate delivery

  await logEvent(d, { agentId: "ceo", type: "whatsapp.owner_message", message: `Owner message on WhatsApp (${m.type}, ${text.length} chars)` });

  if (!text) {
    const replyText = "I can only read text on WhatsApp for now. Send files in the HQ chat.";
    await d.insert(messages).values({ channel: "whatsapp", role: "ceo", body: replyText });
    after(() => sendWhatsAppToOwner(d, { text: replyText, idempotencyKey: `cmd:${m.id}` }).then(() => undefined));
    return ok();
  }

  const command = parseCommand(text);
  if (command) {
    const replyText = await executeCommand(d, command);
    await d.insert(messages).values({ channel: "whatsapp", role: "ceo", body: replyText });
    after(() => sendWhatsAppToOwner(d, { text: replyText, idempotencyKey: `cmd:${m.id}` }).then(() => undefined));
    return ok();
  }

  await start(ceoTurn, [{ trigger: "whatsapp", replyChannel: "whatsapp" }]);
  return ok();
}
