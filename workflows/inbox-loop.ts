// Polls the mailbox every 5 minutes for one Qatar day (Hobby crons can't run that often). Sleeping costs nothing.
import { sleep } from "workflow";

export async function inboxLoop(day: string) {
  "use workflow";
  for (let i = 0; i < 300; i++) {
    const r = await poll(day);
    if (r === "day-over") break;
    await sleep("5m");
  }
  return { day };
}

async function poll(day: string) {
  "use step";
  const { qatarDay } = await import("@/lib/scheduler");
  if (qatarDay() !== day) return "day-over";
  const { db } = await import("@/lib/db");
  const { pollOnce } = await import("@/lib/mail/poll");
  const r = await pollOnce(db());
  return "skipped" in r ? `skipped: ${r.skipped}` : "ok";
}
