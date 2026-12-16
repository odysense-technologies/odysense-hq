import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { start } from "workflow/api";
import { db } from "@/lib/db";
import { schedulerDays } from "@/lib/db/schema";
import { logEvent } from "@/lib/runtime/events";
import { jobsForDay, qatarDay } from "@/lib/scheduler";
import { dailyScheduler } from "@/workflows/daily-scheduler";
import { ensureInboxLoop } from "@/lib/mail/watcher";

export const dynamic = "force-dynamic";

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  if (!secret) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const have = Buffer.from(got);
  return want.length === have.length && timingSafeEqual(want, have);
}

// Vercel cron (once a day, 03:05 UTC = 06:05 Qatar). Starts that day's scheduler once.
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const d = db();
  const day = qatarDay();
  await ensureInboxLoop(d, day);
  const claimed = await d.insert(schedulerDays).values({ day }).onConflictDoNothing().returning({ day: schedulerDays.day });
  if (!claimed.length) return Response.json({ day, started: false, reason: "already scheduled" });
  const run = await start(dailyScheduler, [day]);
  await d.update(schedulerDays).set({ workflowRunId: run.runId }).where(eq(schedulerDays.day, day));
  const jobs = jobsForDay(day);
  await logEvent(d, { type: "schedule.day_started", message: `Scheduler started for ${day}: ${jobs.map((j) => j.kind).join(", ") || "no jobs (weekend)"}` });
  return Response.json({ day, started: true, jobs: jobs.map((j) => j.kind) });
}
