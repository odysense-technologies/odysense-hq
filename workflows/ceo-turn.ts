// One CEO turn as a durable workflow: a step per model call and per tool call, each guarded.
import { getWritable } from "workflow";
import type { CeoTurnInput } from "@/lib/agents/turn";
import type { ModelMessage } from "ai";

interface Call {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

const HARD_CAP = 40; // the guard's per-run step limit normally ends the loop first

export async function ceoTurn(input: CeoTurnInput) {
  "use workflow";
  const prep = await prepare(input);
  if (!prep.ok) {
    await reply(null, input, prep.reply ?? "", undefined, undefined);
    return { status: "refused" };
  }
  let msgs: ModelMessage[] = prep.messages;
  const texts: string[] = [];
  let stopped: string | undefined;
  let failed: string | undefined;
  try {
    for (let i = 0; i < HARD_CAP && !stopped; i++) {
      const r = await modelCall(prep.runId, prep.system, msgs, Boolean(input.stream));
      if (!r.ok) {
        stopped = r.reason;
        break;
      }
      if (r.text.trim()) texts.push(r.text.trim());
      msgs = [...msgs, ...r.responseMessages];
      if (!r.toolCalls.length) break;
      for (const c of r.toolCalls) {
        const t = await toolCall(prep.runId, c, Boolean(input.stream));
        if (!t.ok) {
          stopped = t.reason;
          break;
        }
        msgs = [
          ...msgs,
          { role: "tool", content: [{ type: "tool-result", toolCallId: c.toolCallId, toolName: c.toolName, output: { type: "json", value: (t.output ?? null) as never } }] },
        ];
      }
    }
  } catch (e) {
    failed = String(e instanceof Error ? e.message : e).slice(0, 300);
  }
  await reply(prep.runId, input, texts.join("\n\n"), stopped, failed);
  return { status: failed ? "failed" : stopped ? "stopped" : "completed" };
}

async function write(event: object) {
  const w = getWritable<string>().getWriter();
  try {
    await w.write(JSON.stringify(event) + "\n");
  } finally {
    w.releaseLock();
  }
}

async function prepare(input: CeoTurnInput) {
  "use step";
  const { db } = await import("@/lib/db");
  const { prepareTurn } = await import("@/lib/agents/turn");
  return prepareTurn(db(), input);
}

async function modelCall(runId: string, system: string, messages: ModelMessage[], stream: boolean) {
  "use step";
  const { db } = await import("@/lib/db");
  const { modelStep } = await import("@/lib/agents/loop");
  const r = await modelStep(db(), {
    agentId: "ceo",
    runId,
    system,
    messages,
    onDelta: stream ? (d) => write({ t: "d", v: d }) : undefined,
  });
  if (!r.ok) return { ok: false as const, reason: r.refusal.reason };
  if (stream && r.text.trim()) await write({ t: "d", v: "\n\n" });
  return { ok: true as const, text: r.text, toolCalls: r.toolCalls as Call[], responseMessages: r.responseMessages };
}

async function toolCall(runId: string, call: Call, stream: boolean) {
  "use step";
  const { db } = await import("@/lib/db");
  const { toolStep } = await import("@/lib/agents/loop");
  if (stream) await write({ t: "tool", v: call.toolName });
  const r = await toolStep(db(), { agentId: "ceo", runId, call });
  if (!r.ok) return { ok: false as const, reason: r.refusal.reason };
  return { ok: true as const, output: r.output };
}

async function reply(runId: string | null, input: CeoTurnInput, text: string, stopped?: string, failed?: string) {
  "use step";
  const { db } = await import("@/lib/db");
  const { finishTurn } = await import("@/lib/agents/turn");
  try {
    const body = await finishTurn(db(), { runId, input, text, stopped, failed });
    if (input.stream && body) await write({ t: "end", v: body });
  } finally {
    await getWritable<string>().close();
  }
}
