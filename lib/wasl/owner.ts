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

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 600);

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
  // WASL expects the button index as a number (its docs: "index": 0); a string "0" is refused with (#100) Invalid parameter.
  if (t.button) c.push({ type: "button", sub_type: "url", index: 0, parameters: [{ type: "text", text: t.button }] });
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
      await mark(key, false, errText(e));
      await onError(e);
      await logEvent(db, { agentId: "ceo", level: "error", type: "whatsapp.failed", message: `Template ${t.name} failed: ${errText(e)}` });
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
      await mark(key, false, errText(e));
      await onError(e);
      if (e instanceof WaslError && e.windowExpired && i === 0) return sendViaTemplate();
      await logEvent(db, { agentId: "ceo", level: "error", type: "whatsapp.failed", message: `WhatsApp text failed: ${errText(e)}` });
      return { sent: false, reason: e instanceof WaslError ? e.code : "error" };
    }
  }
  await logEvent(db, { agentId: "ceo", type: "whatsapp.sent", message: `WhatsApp reply sent to the owner (${parts.length} part${parts.length === 1 ? "" : "s"})` });
  return { sent: true, via: "text", parts: parts.length };
}

/** Sample values for each template, matching docs/whatsapp-templates.md. */
export function templateSamples(): TemplateSpec[] {
  const day = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  return [
    { name: TEMPLATES.morningBrief(), body: [ownerName(), "0 items", "Template test: no real data", "Check that this template arrives", "None"], button: `r-${day}` },
    { name: TEMPLATES.approvalRequest(), body: ["CEO agent", "Template test, nothing to approve", "Low", "TEST"], button: "a-TEST" },
    { name: TEMPLATES.urgentAlert(), body: ["Template test, not a real alert", "None", "No action needed"], button: "inbox" },
    { name: TEMPLATES.weeklyReport(), body: ["this week (test)", "Not tracked yet", "Not tracked yet", "Not tracked yet", "Template test"], button: `r-${day}` },
    { name: TEMPLATES.updateWaiting(), body: [ownerName(), "a template test"] },
  ];
}

/** Sends every template once and reports WASL's exact answer for each (Settings → Test templates). */
export async function testTemplates(db: Db, cfgOverride?: WaslConfig) {
  const cfg = cfgOverride ?? waslConfigFromEnv();
  const to = process.env.OWNER_WHATSAPP_NUMBER;
  if (!cfg || !to) return [{ name: "all", ok: false, detail: "WASL_SECRET or OWNER_WHATSAPP_NUMBER is missing" }];
  const results: { name: string; ok: boolean; detail: string }[] = [];
  const stamp = Date.now();
  for (const t of templateSamples()) {
    try {
      const r = await sendTemplate(cfg, `+${to.replace(/\D/g, "")}`, t.name, templateComponents(t), `template-test:${stamp}:${t.name}`);
      results.push({ name: t.name, ok: true, detail: `sent (${r.providerMessageId || "queued"})` });
    } catch (e) {
      results.push({ name: t.name, ok: false, detail: errText(e) });
    }
  }
  await logEvent(db, {
    agentId: "ceo",
    level: results.every((r) => r.ok) ? "info" : "warn",
    type: "whatsapp.template_test",
    message: results.map((r) => `${r.name}: ${r.ok ? "ok" : r.detail}`).join(" · ").slice(0, 3000),
  });
  return results;
}
