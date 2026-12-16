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
}
