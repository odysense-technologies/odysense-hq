// A test agent that loops through steps so STOP ALL, pause and budgets can be
// exercised end to end. Each step checks the guard first, so a stop takes
// effect before the next step runs.
import { FatalError, getWorkflowMetadata, sleep } from "workflow";

export interface DummyInput {
  runId: string;
  agentId: string;
  steps: number;
  delaySeconds: number;
  useModel: boolean;
}

export async function dummyAgent(input: DummyInput) {
  "use workflow";
  const { workflowRunId } = getWorkflowMetadata();
  await startDummy(input.runId, workflowRunId);
  for (let i = 1; i <= input.steps; i++) {
    const r = await dummyStep(input, i);
    if (r.stopped) return { status: "stopped", at: i, reason: r.reason };
    if (i < input.steps) await sleep(`${input.delaySeconds}s`);
  }
  await finishDummy(input.runId, "completed");
  return { status: "completed", steps: input.steps };
}

async function startDummy(runId: string, workflowRunId: string) {
  "use step";
  const { db } = await import("@/lib/db");
  const { attachWorkflowRun, markRunning } = await import("@/lib/runtime/runs");
  await attachWorkflowRun(db(), runId, workflowRunId);
  await markRunning(db(), runId);
}

async function dummyStep(input: DummyInput, i: number): Promise<{ stopped: false } | { stopped: true; reason: string }> {
  "use step";
  const { db } = await import("@/lib/db");
  const { checkRunnable } = await import("@/lib/runtime/guard");
  const { beginStep, endStep, finishRun } = await import("@/lib/runtime/runs");
  const { logEvent } = await import("@/lib/runtime/events");
  const d = db();

  const verdict = await checkRunnable(d, { agentId: input.agentId, runId: input.runId, tool: "dummy.tick", phase: "step" });
  if (!verdict.ok) {
    await logEvent(d, { agentId: input.agentId, runId: input.runId, level: "warn", type: "step.refused", message: `Step ${i} refused: ${verdict.reason}`, data: { code: verdict.code } });
    await finishRun(d, input.runId, "stopped", verdict.reason);
    return { stopped: true, reason: verdict.reason };
  }

  const step = await beginStep(d, input.runId, `tick ${i}`);
  try {
    let note = `Tick ${i} of ${input.steps}`;
    if (input.useModel && process.env.ANTHROPIC_API_KEY) {
      const { callModel } = await import("@/lib/runtime/model");
      const { agents } = await import("@/lib/db/schema");
      const { eq } = await import("drizzle-orm");
      const [a] = await d.select().from(agents).where(eq(agents.id, input.agentId));
      const r = await callModel(d, {
        agentId: input.agentId,
        runId: input.runId,
        model: a.model,
        effort: "low",
        system: "You are a test agent in Odysense HQ. Reply in one short sentence.",
        prompt: `This is step ${i} of ${input.steps} of a system test. Say that the step ran.`,
        maxOutputTokens: 200,
      });
      note = r.text.slice(0, 300);
    }
    await endStep(d, step.id, "completed", { note });
    await logEvent(d, { agentId: input.agentId, runId: input.runId, type: "step.completed", message: note });
    return { stopped: false };
  } catch (e) {
    await endStep(d, step.id, "failed", { error: String(e) });
    await logEvent(d, { agentId: input.agentId, runId: input.runId, level: "error", type: "step.failed", message: String(e) });
    await finishRun(d, input.runId, "failed", String(e).slice(0, 500));
    throw new FatalError(`Step ${i} failed`);
  }
}

async function finishDummy(runId: string, status: "completed") {
  "use step";
  const { db } = await import("@/lib/db");
  const { finishRun } = await import("@/lib/runtime/runs");
  await finishRun(db(), runId, status);
}
