import type { Db } from "../db";
import { agentEvents } from "../db/schema";
import { redact, redactDeep } from "./redact";

export type EventLevel = "debug" | "info" | "warn" | "error";

export interface EventInput {
  agentId?: string | null;
  runId?: string | null;
  level?: EventLevel;
  type: string;
  message: string;
  data?: unknown;
}

export async function logEvent(db: Db, e: EventInput) {
  await db.insert(agentEvents).values({
    agentId: e.agentId ?? null,
    runId: e.runId ?? null,
    level: e.level ?? "info",
    type: e.type,
    message: redact(e.message).slice(0, 4000),
    data: e.data === undefined ? null : redactDeep(e.data),
  });
  // Errors reach the owner on WhatsApp (rate-limited; see alerts.ts). HQ_ALERTS=off in Vercel turns this off.
  if (e.level === "error" && process.env.HQ_ALERTS !== "off") {
    const { alertOnError } = await import("./alerts");
    await alertOnError(db, e);
  }
}
