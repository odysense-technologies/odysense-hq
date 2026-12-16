// Started once a day by the Vercel cron. Sleeps (no compute) until each job's Qatar time, then runs it.
import { sleep } from "workflow";
import type { JobKind } from "@/lib/scheduler";

export async function dailyScheduler(day: string) {
  "use workflow";
  const jobs = await listJobs(day);
  for (const j of jobs) {
    await sleep(new Date(j.at));
    await fireJob(j.kind, day, j.at);
  }
  return { day, jobs: jobs.length };
}

async function listJobs(day: string) {
  "use step";
  const { jobsForDay } = await import("@/lib/scheduler");
  return jobsForDay(day);
}

async function fireJob(kind: JobKind, day: string, at: string) {
  "use step";
  const { db } = await import("@/lib/db");
  const { runJob } = await import("@/lib/scheduler");
  const o = await runJob(db(), kind, day, { scheduledAt: at });
  if (o.startCeo) {
    const { start } = await import("workflow/api");
    const { ceoTurn } = await import("@/workflows/ceo-turn");
    const { kind: jobKind, periodKey, title, instruction } = o.startCeo;
    await start(ceoTurn, [{ trigger: "schedule", replyChannel: "whatsapp", instruction, job: { kind: jobKind, periodKey, title } }]);
  }
  return o.status;
}
