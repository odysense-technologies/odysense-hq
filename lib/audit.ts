import type { Db } from "./db";
import { auditLog } from "./db/schema";
import { redactDeep } from "./runtime/redact";

export interface AuditContext {
  actor: string;
  sessionId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export async function audit(db: Db, ctx: AuditContext, action: string, target?: string | null, data?: unknown) {
  await db.insert(auditLog).values({
    actor: ctx.actor,
    action,
    target: target ?? null,
    data: data === undefined ? null : redactDeep(data),
    sessionId: ctx.sessionId ?? null,
    ip: ctx.ip ?? null,
    userAgent: ctx.userAgent?.slice(0, 300) ?? null,
  });
}
