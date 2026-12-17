// An agent working one task: a step per model call and per tool call, each guarded (same loop as the CEO).
import type { ModelMessage } from "ai";

interface Call {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

const HARD_CAP = 30;

export async function agentTask(input: { agentId: string; taskId: string }) {
  "use workflow";
  const prep = await prepare(input.agentId, input.taskId);
  if (!prep.ok) return { status: "refused", reason: prep.reason };
  let msgs: ModelMessage[] = prep.messages;
  const texts: string[] = [];
  let stopped: string | undefined;
  let failed: string | undefined;
  try {
    for (let i = 0; i < HARD_CAP && !stopped; i++) {
      const r = await modelCall(input.agentId, prep.runId, prep.system, msgs);
      if (!r.ok) {
        stopped = r.reason;
        break;
      }
      if (r.text.trim()) texts.push(r.text.trim());
      msgs = [...msgs, ...r.responseMessages];
      if (!r.toolCalls.length) break;
      for (const c of r.toolCalls) {
        const t = await toolCall(input.agentId, prep.runId, c);
        if (!t.ok) {
          stopped = t.reason;
          break;
        }
        msgs = [...msgs, { role: "tool", content: [{ type: "tool-result", toolCallId: c.toolCallId, toolName: c.toolName, output: { type: "json", value: (t.output ?? null) as never } }] }];
      }
    }
  } catch (e) {
    failed = String(e instanceof Error ? e.message : e).slice(0, 300);
  }
  await finish(input.agentId, input.taskId, prep.runId, texts.join("\n\n"), stopped, failed);
  return { status: failed ? "failed" : stopped ? "stopped" : "completed" };
}

async function prepare(agentId: string, taskId: string) {
  "use step";
  const { db } = await import("@/lib/db");
  const { prepareTaskRun } = await import("@/lib/agents/task-run");
  return prepareTaskRun(db(), agentId, taskId);
}

async function modelCall(agentId: string, runId: string, system: string, messages: ModelMessage[]) {
  "use step";
  const { db } = await import("@/lib/db");
  const { modelStep } = await import("@/lib/agents/loop");
  const r = await modelStep(db(), { agentId, runId, system, messages });
  if (!r.ok) return { ok: false as const, reason: r.refusal.reason };
  return { ok: true as const, text: r.text, toolCalls: r.toolCalls as Call[], responseMessages: r.responseMessages };
}

async function toolCall(agentId: string, runId: string, call: Call) {
  "use step";
  const { db } = await import("@/lib/db");
  const { toolStep } = await import("@/lib/agents/loop");
  const r = await toolStep(db(), { agentId, runId, call });
  if (!r.ok) return { ok: false as const, reason: r.refusal.reason };
  return { ok: true as const, output: r.output };
}

async function finish(agentId: string, taskId: string, runId: string, text: string, stopped?: string, failed?: string) {
  "use step";
  const { db } = await import("@/lib/db");
  const { finishTaskRun } = await import("@/lib/agents/task-run");
  await finishTaskRun(db(), { agentId, taskId, runId, text, stopped, failed });
}
