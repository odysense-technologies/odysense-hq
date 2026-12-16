import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { inboxLoops } from "../db/schema";
import { qatarDay } from "../scheduler";

/** Starts today's inbox watcher once (daily cron, or "Start" in Settings). */
export async function ensureInboxLoop(db: Db, day = qatarDay()) {
  const claimed = await db.insert(inboxLoops).values({ day }).onConflictDoNothing().returning({ day: inboxLoops.day });
  if (!claimed.length) return { started: false };
  const { start } = await import("workflow/api");
  const { inboxLoop } = await import("@/workflows/inbox-loop");
  const run = await start(inboxLoop, [day]);
  await db.update(inboxLoops).set({ workflowRunId: run.runId }).where(eq(inboxLoops.day, day));
  return { started: true, runId: run.runId };
}
