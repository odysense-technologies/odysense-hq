import { anthropic } from "@ai-sdk/anthropic";
import { generateText } from "ai";
import type { Db } from "../db";
import { recordUsage } from "./budget";
import { logEvent } from "./events";

/**
 * One guarded model call that records its token usage and cost.
 * Phase 1 uses it only for the dummy agent; Phase 2 replaces it with the WorkflowAgent loop.
 */
export async function callModel(
  db: Db,
  x: { agentId: string; runId: string | null; model: string; effort: "low" | "medium" | "high"; system: string; prompt: string; maxOutputTokens?: number },
) {
  const res = await generateText({
    model: anthropic(x.model),
    system: x.system,
    prompt: x.prompt,
    maxOutputTokens: x.maxOutputTokens ?? 400,
    providerOptions: { anthropic: { effort: x.effort, fallbacks: "default" } },
  });
  const u = res.usage;
  const cacheRead = u.inputTokenDetails.cacheReadTokens ?? 0;
  const cacheWrite = u.inputTokenDetails.cacheWriteTokens ?? 0;
  const input = u.inputTokenDetails.noCacheTokens ?? Math.max(0, (u.inputTokens ?? 0) - cacheRead - cacheWrite);
  const output = u.outputTokens ?? 0;
  const cost = await recordUsage(db, {
    agentId: x.agentId,
    runId: x.runId,
    model: x.model,
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  });
  await logEvent(db, {
    agentId: x.agentId,
    runId: x.runId,
    type: "model.call",
    message: `${x.model} (${x.effort}): ${input} in / ${output} out, USD ${cost.toFixed(4)}`,
    data: { finishReason: res.finishReason },
  });
  return { text: res.text, finishReason: res.finishReason, costUsd: cost };
}
