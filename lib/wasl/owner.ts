import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "../db";
import { messages, outboundMessages } from "../db/schema";
import { logEvent } from "../runtime/events";
import { sendTemplate, sendText, splitMessage, templateText, WaslError, waslConfigFromEnv, type TemplateComponent, type WaslConfig } from "./client";

// Meta's customer-service window is 24h from the owner's last WhatsApp message; keep an hour of margin.
export const WINDOW_HOURS = 23;

export const TEMPLATES = {
  morningBrief: () => process.env.WASL_TEMPLATE_MORNING_BRIEF || "hq_morning_brief",
  approvalRequest: () => process.env.WASL_TEMPLATE_APPROVAL_REQUEST || "hq_approval_request",
  urgentAlert: () => process.env.WASL_TEMPLATE_URGENT_ALERT || "hq_urgent_alert",
  weeklyReport: () => process.env.WASL_TEMPLATE_WEEKLY_REPORT || "hq_weekly_report",
  updateWaiting: () => process.env.WASL_TEMPLATE_UPDATE_WAITING || "hq_update_waiting",
};

export const ownerName = () => process.env.OWNER_NAME?.trim() || "there";

export async function windowOpen(db: Db, now = new Date()) {
  const since = new Date(now.getTime() - WINDOW_HOURS * 3600_000);
  const [m] = await db
    .select({ at: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.channel, "whatsapp"), eq(messages.role, "owner"), gte(messages.createdAt, since)))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return Boolean(m);
}

export interface TemplateSpec {
  name: string;
  body: string[];
  button?: string; // the value for the URL button's {{1}} (e.g. "r-20261216")
}

export function templateComponents(t: TemplateSpec): TemplateComponent[] {
  const c: TemplateComponent[] = [{ type: "body", parameters: t.body.map((b) => ({ type: "text", text: templateText(b) })) }];
  if (t.button) c.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: t.button }] });
  return c;
}

export type SendResult = { sent: true; via: "text" | "template"; parts: number } | { sent: false; reason: string };

/**
 * The only way HQ messages the owner on WhatsApp. Free text while the 24h window is open; otherwise the given
 * template (or hq_update_waiting). Each part has an idempotency key, so a retried step never sends twice.
 */
export async function sendWhatsAppToOwner(
  db: Db,
  x: { text: string; idempotencyKey: string; template?: TemplateSpec; forceTemplate?: boolean },
  cfgOverride?: WaslConfig,
): Promise<SendResult> {
  const cfg = cfgOverride ?? waslConfigFromEnv();
  const to = process.env.OWNER_WHATSAPP_NUMBER;
  if (!cfg || !to) {
    await logEvent(db, { agentId: "ceo", level: "warn", type: "whatsapp.not_configured", message: "WhatsApp message not sent: WASL_SECRET or OWNER_WHATSAPP_NUMBER is missing" });
    return { sent: false, reason: "not_configured" };
  }
  const toE164 = `+${to.replace(/\D/g, "")}`;

  const already = async (key: string) => {
    const [row] = await db.select().from(outboundMessages).where(eq(outboundMessages.idempotencyKey, key));
    return row?.status === "sent";
  };
  const record = async (key: string, kind: "text" | "template", body: string, templateName: string | null) => {
    await db.insert(outboundMessages).values({ idempotencyKey: key, kind, body, templateName }).onConflictDoNothing();
  };
  const mark = async (key: string, ok: boolean, detail: string) => {
    const [row] = await db.select({ attempts: outboundMessages.attempts }).from(outboundMessages).where(eq(outboundMessages.idempotencyKey, key));
    await db
      .update(outboundMessages)
      .set(ok ? { status: "sent", providerMessageId: detail, attempts: (row?.attempts ?? 0) + 1 } : { status: "failed", error: detail.slice(0, 500), attempts: (row?.attempts ?? 0) + 1 })
      .where(eq(outboundMessages.idempotencyKey, key));
  };
  const onError = async (e: unknown) => {
    if (e instanceof WaslError && e.status === 402) {
      await logEvent(db, { agentId: "ceo", level: "error", type: "whatsapp.no_credits", message: "WASL is out of credits: WhatsApp messages can't be sent until it's topped up" });
    }
  };

  const sendViaTemplate = async (): Promise<SendResult> => {
    const t = x.template ?? { name: TEMPLATES.updateWaiting(), body: [ownerName(), "1 update"] };
    const key = `${x.idempotencyKey}:template`;
    if (await already(key)) return { sent: true, via: "template", parts: 1 };
    await record(key, "template", JSON.stringify(t.body), t.name);
    try {
      const r = await sendTemplate(cfg, toE164, t.name, templateComponents(t), key);
      await mark(key, true, r.providerMessageId);
      await logEvent(db, { agentId: "ceo", type: "whatsapp.sent", message: `Template ${t.name} sent to the owner` });
      return { sent: true, via: "template", parts: 1 };
    } catch (e) {
      await mark(key, false, String(e));
      await onError(e);
      await logEvent(db, { agentId: "ceo", level: "error", type: "whatsapp.failed", message: `Template ${t.name} failed: ${String(e).slice(0, 300)}` });
      return { sent: false, reason: e instanceof WaslError ? e.code : "error" };
    }
  };

  if (x.forceTemplate || !(await windowOpen(db))) return sendViaTemplate();

  const parts = splitMessage(x.text);
  for (const [i, part] of parts.entries()) {
    const key = `${x.idempotencyKey}:${i}`;
    if (await already(key)) continue;
    await record(key, "text", part, null);
    try {
      const r = await sendText(cfg, toE164, part, key);
      await mark(key, true, r.providerMessageId);
    } catch (e) {
      await mark(key, false, String(e));
      await onError(e);
      if (e instanceof WaslError && e.windowExpired && i === 0) return sendViaTemplate();
      await logEvent(db, { agentId: "ceo", level: "error", type: "whatsapp.failed", message: `WhatsApp text failed: ${String(e).slice(0, 300)}` });
      return { sent: false, reason: e instanceof WaslError ? e.code : "error" };
    }
  }
  await logEvent(db, { agentId: "ceo", type: "whatsapp.sent", message: `WhatsApp reply sent to the owner (${parts.length} part${parts.length === 1 ? "" : "s"})` });
  return { sent: true, via: "text", parts: parts.length };
}
