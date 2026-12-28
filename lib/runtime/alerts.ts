// Error alerts to the owner on WhatsApp. At most one per error type per Qatar day and three per hour, and never about the
// WhatsApp channel itself (a failing send would otherwise alert about itself). Alerting never throws.
import { and, gte, like, sql } from "drizzle-orm";
import type { Db } from "../db";
import { agentEvents, outboundMessages } from "../db/schema";
import { redact } from "./redact";

export const ALERTS_PER_HOUR = 3;
const SKIP = /^(whatsapp\.|alert\.)/;

export function alertKey(type: string, now = new Date()) {
  const qatarDay = new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  return `alert:${type}:${qatarDay}`;
}

export async function alertOnError(db: Db, e: { type: string; message: string; agentId?: string | null }, now = new Date()) {
  if (SKIP.test(e.type)) return { sent: false, reason: "skipped" as const };
  try {
    const hourAgo = new Date(now.getTime() - 3600_000);
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(outboundMessages)
      .where(and(like(outboundMessages.idempotencyKey, "alert:%"), gte(outboundMessages.createdAt, hourAgo)));
    if (n >= ALERTS_PER_HOUR) return { sent: false, reason: "hourly_cap" as const };
    const [{ errors }] = await db
      .select({ errors: sql<number>`count(*)::int` })
      .from(agentEvents)
      .where(and(sql`${agentEvents.level} = 'error'`, gte(agentEvents.createdAt, hourAgo)));
    const text = [
      `HQ error${e.agentId ? ` (${e.agentId})` : ""}: ${e.type}`,
      redact(e.message).slice(0, 300),
      errors > 1 ? `${errors} errors in the last hour.` : "",
      "Logs: https://hq.odysense.com/logs",
    ]
      .filter(Boolean)
      .join("\n");
    const { sendWhatsAppToOwner, TEMPLATES } = await import("../wasl/owner");
    // Outside WhatsApp's 24-hour window the approved urgent-alert template carries it, with a link to the logs.
    const template = {
      name: TEMPLATES.urgentAlert(),
      body: [`HQ error: ${e.type}${e.agentId ? ` (${e.agentId})` : ""}`, redact(e.message).slice(0, 200) || "See the logs", errors > 1 ? `Check the logs (${errors} errors this hour)` : "Check the logs"],
      button: "logs",
    };
    const r = await sendWhatsAppToOwner(db, { text, idempotencyKey: alertKey(e.type, now), template });
    return r.sent ? { sent: true as const } : { sent: false, reason: "not_sent" as const };
  } catch {
    return { sent: false, reason: "failed" as const };
  }
}
