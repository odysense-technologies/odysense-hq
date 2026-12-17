// Start and finish of a CEO turn (one owner message or one scheduled job = one run).
import type { ModelMessage } from "ai";
import type { Db } from "../db";
import { eq } from "drizzle-orm";
import { messages, reports, runs } from "../db/schema";
import { finishRun, markRunning, createRun } from "../runtime/runs";
import { logEvent } from "../runtime/events";
import { loadLimits } from "../runtime/budget";
import { sendWhatsAppToOwner } from "../wasl/owner";
import { jobTemplate } from "../scheduler";
import { activePrompt, threadMessages } from "./loop";
import { modelAvailable } from "./model-provider";


export interface CeoTurnInput {
  trigger: "chat" | "whatsapp" | "schedule";
  replyChannel: "web" | "whatsapp";
  /** Scheduled jobs: the instruction becomes the final user turn. */
  instruction?: string;
  job?: { kind: "morning_brief" | "weekly_report"; periodKey: string; title: string };
  stream?: boolean;
}

export type Prepared =
  | { ok: true; runId: string; system: string; messages: ModelMessage[]; maxSteps: number }
  | { ok: false; reply: string | null };

export async function prepareTurn(db: Db, input: CeoTurnInput): Promise<Prepared> {
  if (!modelAvailable()) {
    await logEvent(db, { agentId: "ceo", level: "warn", type: "run.refused", message: "ANTHROPIC_API_KEY is not set" });
    return {
      ok: false,
      reply: input.trigger === "schedule" ? null : "I can't think yet: the Anthropic API key isn't set. Add ANTHROPIC_API_KEY to the odysense-hq project in Vercel and I'll be ready.",
    };
  }
  const r = await createRun(db, { agentId: "ceo", trigger: input.trigger, input: { replyChannel: input.replyChannel, job: input.job?.kind ?? null } });
  if (!r.ok) {
    if (input.trigger === "schedule") return { ok: false, reply: null };
    const why =
      r.verdict.code === "system_paused"
        ? "STOP ALL is active, so I'm not working. Resume from the HQ header (it asks for your authenticator code) or reply RESUME ALL."
        : r.verdict.code === "agent_paused"
          ? "I'm paused. Resume me from my page in HQ or reply RESUME CEO."
          : `I can't start: ${r.verdict.reason}.`;
    return { ok: false, reply: why };
  }
  await markRunning(db, r.runId);
  const [prompt, limits] = await Promise.all([activePrompt(db, "ceo"), loadLimits(db, "ceo")]);
  const extra = input.instruction ? `[Scheduled job: ${input.job?.title ?? "task"}] ${input.instruction}` : undefined;
  return { ok: true, runId: r.runId, system: prompt.systemPrompt, messages: await threadMessages(db, extra), maxSteps: limits.maxStepsPerRun };
}

/** Saves the reply into the shared thread, delivers it on WhatsApp if needed, and closes the run. */
export async function finishTurn(db: Db, x: { runId: string | null; input: CeoTurnInput; text: string; stopped?: string; failed?: string }) {
  // A turn refused before it started with nothing to say (e.g. a scheduled job during STOP ALL) leaves no trace.
  if (!x.runId && !x.text.trim()) return null;
  const body =
    x.text.trim() ||
    (x.failed ? "Something went wrong on my side and I couldn't finish. It's in the Logs; try again in a minute." : x.stopped ? `I stopped: ${x.stopped}.` : "Done.");

  if (x.input.job && x.text.trim()) {
    await db
      .insert(reports)
      .values({ kind: x.input.job.kind, periodKey: x.input.job.periodKey, title: x.input.job.title, body: x.text.trim(), runId: x.runId })
      .onConflictDoUpdate({ target: [reports.kind, reports.periodKey], set: { body: x.text.trim(), runId: x.runId, title: x.input.job.title } });
  }
  // The reply is dated when its turn started, so it sorts right after the message it answers and before anything the owner
  // sent while it was still being written (otherwise the next turn would see the CEO's reply as the last word and miss the new message).
  const [run] = x.runId ? await db.select({ at: runs.createdAt }).from(runs).where(eq(runs.id, x.runId)) : [];
  await db.insert(messages).values({ channel: x.input.replyChannel, role: "ceo", body, runId: x.runId, ...(run ? { createdAt: run.at } : {}) });

  if (x.input.replyChannel === "whatsapp") {
    const key = x.runId ? `run:${x.runId}` : `msg:${Date.now()}`;
    const template = x.input.job && x.text.trim() ? await jobTemplate(db, x.input.job, x.text) : undefined;
    await sendWhatsAppToOwner(db, { text: body, idempotencyKey: key, template });
  }
  if (x.runId) await finishRun(db, x.runId, x.failed ? "failed" : x.stopped ? "stopped" : "completed", x.failed ?? x.stopped);
  return body;
}
