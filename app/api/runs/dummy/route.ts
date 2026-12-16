import { start } from "workflow/api";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { attachWorkflowRun, createRun, finishRun } from "@/lib/runtime/runs";
import { dummyAgent } from "@/workflows/dummy-agent";

const Body = z.object({
  agentId: z.string().max(40).default("ceo"),
  steps: z.number().int().min(1).max(30).default(10),
  delaySeconds: z.number().int().min(1).max(60).default(3),
  useModel: z.boolean().default(false),
});

// Starts the test agent. With useModel and an Anthropic key, each step makes one small model call.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json().catch(() => ({})));
    const d = db();
    const r = await createRun(d, { agentId: body.agentId, trigger: "test", input: body });
    if (!r.ok) return Response.json({ error: r.verdict.reason, code: r.verdict.code }, { status: 409 });
    try {
      const run = await start(dummyAgent, [{ runId: r.runId, ...body }]);
      await attachWorkflowRun(d, r.runId, run.runId);
    } catch (e) {
      await finishRun(d, r.runId, "failed", `Could not start: ${String(e)}`);
      throw e;
    }
    await audit(d, auditCtx(owner), "run.dummy_started", r.runId, body);
    return Response.json({ runId: r.runId });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
