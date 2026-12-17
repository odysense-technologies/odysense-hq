// The guarded agent loop, as plain functions. workflows/ceo-turn.ts wraps each one in a durable step:
// one step per model call, one step per tool call, and the guard runs at the start of every one.
import { and, asc, desc, eq, like, sql } from "drizzle-orm";
import { streamText, tool, type ModelMessage } from "ai";
import type { Db } from "../db";
import { agentPromptVersions, agents, messages, runSteps } from "../db/schema";
import { recordUsage } from "../runtime/budget";
import { getSystemState } from "../runtime/control";
import { logEvent } from "../runtime/events";
import { checkRunnable, type GuardVerdict } from "../runtime/guard";
import { beginStep, endStep } from "../runtime/runs";
import { languageModel } from "./model-provider";
import { allowedProviderTools, allowedTools, toolByName, WEB_MAX_USES } from "./tools";
import { anthropic } from "@ai-sdk/anthropic";

export const HISTORY_LIMIT = 30;
export const MAX_OUTPUT_TOKENS = 4000;

export interface ToolCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

export type Refusal = Exclude<GuardVerdict, { ok: true }>;

const QATAR = "Asia/Qatar";
export const qatarStamp = (d: Date) =>
  d.toLocaleString("en-GB", { timeZone: QATAR, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export async function activePrompt(db: Db, agentId: string) {
  const [p] = await db
    .select()
    .from(agentPromptVersions)
    .where(and(eq(agentPromptVersions.agentId, agentId), eq(agentPromptVersions.active, true)))
    .orderBy(desc(agentPromptVersions.version))
    .limit(1);
  if (!p) throw new Error(`No active prompt for ${agentId}`);
  return p;
}

/**
 * The shared owner <-> CEO thread as model messages. Owner messages carry their channel and time;
 * the final user turn gets a context block (time, STOP ALL) after the cached prefix.
 */
export async function threadMessages(db: Db, extraUserText?: string): Promise<ModelMessage[]> {
  const rows = (await db.select().from(messages).orderBy(desc(messages.createdAt)).limit(HISTORY_LIMIT)).reverse();
  const out: ModelMessage[] = [];
  for (const m of rows) {
    if (m.role === "owner") {
      const files = m.attachments?.length ? `\n[Attached: ${m.attachments.map((a) => `${a.name} (${Math.ceil(a.size / 1024)} KB)`).join(", ")}]` : "";
      const via = m.channel === "whatsapp" ? "WhatsApp" : "HQ chat";
      out.push({ role: "user", content: `[${via}, ${qatarStamp(m.createdAt)}] ${m.body}${files}` });
    } else if (m.role === "ceo" && m.body.trim()) {
      out.push({ role: "assistant", content: m.body });
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  const state = await getSystemState(db);
  const context = `<hq_context>Now: ${qatarStamp(new Date())} (Qatar). STOP ALL: ${state.paused ? "ACTIVE" : "off"}.</hq_context>`;
  if (extraUserText) out.push({ role: "user", content: `${extraUserText}\n\n${context}` });
  else if (out.length && out[out.length - 1].role === "user") {
    const last = out[out.length - 1] as { role: "user"; content: string };
    out[out.length - 1] = { role: "user", content: `${last.content}\n\n${context}` };
  } else out.push({ role: "user", content: context });
  return out;
}

export interface ModelStepResult {
  ok: true;
  text: string;
  toolCalls: ToolCall[];
  responseMessages: ModelMessage[];
  finishReason: string;
  costUsd: number;
}

/** One model call: guard, stream, record usage. onDelta receives text as it arrives. */
export async function modelStep(
  db: Db,
  x: { agentId: string; runId: string; system: string; messages: ModelMessage[]; onDelta?: (t: string) => Promise<void> | void },
): Promise<ModelStepResult | { ok: false; refusal: Refusal }> {
  const v = await checkRunnable(db, { agentId: x.agentId, runId: x.runId, phase: "step" });
  if (!v.ok) return { ok: false, refusal: v };

  const [agent] = await db.select().from(agents).where(eq(agents.id, x.agentId));
  const offered = await allowedTools(db, x.agentId);
  const web = await allowedProviderTools(db, x.agentId);
  const step = await beginStep(db, x.runId, "model");
  try {
    const result = streamText({
      model: languageModel(agent.model),
      system: { role: "system", content: x.system, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
      messages: x.messages,
      tools: {
        ...Object.fromEntries(offered.map((t) => [t.name, tool({ description: t.description, inputSchema: t.input })])),
        ...(web.includes("web_search") ? { web_search: anthropic.tools.webSearch_20260318({ maxUses: WEB_MAX_USES, blockedDomains: ["linkedin.com"] }) } : {}),
        ...(web.includes("web_fetch") ? { web_fetch: anthropic.tools.webFetch_20260318({ maxUses: WEB_MAX_USES, blockedDomains: ["linkedin.com"] }) } : {}),
      },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      providerOptions: { anthropic: { effort: agent.effort as "low" | "medium" | "high", fallbacks: "default" } },
    });
    let text = "";
    for await (const delta of result.textStream) {
      text += delta;
      await x.onDelta?.(delta);
    }
    const [toolCalls, response, usage, finishReason] = await Promise.all([result.toolCalls, result.response, result.usage, result.finishReason]);
    const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
    const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
    const input = usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
    const output = usage.outputTokens ?? 0;
    // Web search/fetch ran on Anthropic's side: count searches for the cost, and don't run them again as HQ tools.
    const webSearches = toolCalls.filter((c) => c.providerExecuted && c.toolName === "web_search").length;
    const costUsd = await recordUsage(db, {
      agentId: x.agentId,
      runId: x.runId,
      model: agent.model,
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      webSearches,
    });
    const calls = toolCalls.filter((c) => !c.providerExecuted).map((c) => ({ toolCallId: c.toolCallId, toolName: c.toolName, input: c.input }));
    await endStep(db, step.id, "completed", { finishReason, tokens: { input, output, cacheRead, cacheWrite }, toolCalls: calls.map((c) => c.toolName) });
    await logEvent(db, {
      agentId: x.agentId,
      runId: x.runId,
      type: "model.call",
      message: `${agent.model} (${agent.effort}): ${input} in, ${cacheRead} cached, ${output} out${webSearches ? `, ${webSearches} web search(es)` : ""}, USD ${costUsd.toFixed(4)}${calls.length ? ` → ${calls.map((c) => c.toolName).join(", ")}` : ""}`,
      data: { finishReason },
    });
    if (finishReason === "content-filter") {
      await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "warn", type: "model.refusal", message: "The model declined this request" });
    }
    return { ok: true, text, toolCalls: calls, responseMessages: response.messages as ModelMessage[], finishReason, costUsd };
  } catch (e) {
    await endStep(db, step.id, "failed", { error: String(e).slice(0, 500) });
    await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "error", type: "model.error", message: String(e).slice(0, 500) });
    throw e;
  }
}

/** One tool call: guard (incl. allowlist and tool-call limit), validate, execute, log. Never throws for a bad call. */
export async function toolStep(db: Db, x: { agentId: string; runId: string; call: ToolCall }): Promise<{ ok: true; output: unknown } | { ok: false; refusal: Refusal }> {
  const [{ n: toolCalls }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(runSteps)
    .where(and(eq(runSteps.runId, x.runId), like(runSteps.name, "tool:%")));
  const v = await checkRunnable(db, { agentId: x.agentId, runId: x.runId, tool: x.call.toolName, toolCalls, phase: "step" });
  if (!v.ok) {
    if (v.code === "tool_not_allowed" || v.code === "tool_limit") {
      // Refuse this call but let the model continue (it gets the error as the tool result).
      await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "warn", type: "tool.refused", message: `${x.call.toolName}: ${v.reason}` });
      return { ok: true, output: { error: v.reason } };
    }
    return { ok: false, refusal: v };
  }
  const def = toolByName(x.call.toolName);
  const step = await beginStep(db, x.runId, `tool:${x.call.toolName}`);
  if (!def) {
    await endStep(db, step.id, "refused", { error: "unknown tool" });
    return { ok: true, output: { error: `Unknown tool ${x.call.toolName}` } };
  }
  const parsed = def.input.safeParse(x.call.input);
  if (!parsed.success) {
    const error = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    await endStep(db, step.id, "failed", { error });
    await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "warn", type: "tool.invalid_input", message: `${x.call.toolName}: ${error}` });
    return { ok: true, output: { error: `Invalid input: ${error}` } };
  }
  try {
    const output = await def.execute({ db, agentId: x.agentId, runId: x.runId }, parsed.data);
    await endStep(db, step.id, "completed", { input: parsed.data });
    await logEvent(db, { agentId: x.agentId, runId: x.runId, type: "tool.call", message: `${x.call.toolName}(${JSON.stringify(parsed.data).slice(0, 200)})` });
    return { ok: true, output };
  } catch (e) {
    await endStep(db, step.id, "failed", { error: String(e).slice(0, 500) });
    await logEvent(db, { agentId: x.agentId, runId: x.runId, level: "error", type: "tool.error", message: `${x.call.toolName}: ${String(e).slice(0, 300)}` });
    return { ok: true, output: { error: "The tool failed; try again later or tell the owner." } };
  }
}

export function toolResultMessage(call: ToolCall, output: unknown): ModelMessage {
  return {
    role: "tool",
    content: [{ type: "tool-result", toolCallId: call.toolCallId, toolName: call.toolName, output: { type: "json", value: (output ?? null) as never } }],
  };
}

/** Steps already taken by a run (the step limit counts model and tool steps). */
export async function runStepCount(db: Db, runId: string) {
  const rows = await db.select({ seq: runSteps.seq }).from(runSteps).where(eq(runSteps.runId, runId)).orderBy(asc(runSteps.seq));
  return rows.length;
}
