// Phase 4 acceptance: the CEO assigns a task to each agent and it runs end to end (model step, tool step, finish) with visible logs.
import { and, eq } from "drizzle-orm";
import type { ModelMessage } from "ai";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { modelStep, toolResultMessage, toolStep } from "@/lib/agents/loop";
import { finishTaskRun, prepareTaskRun } from "@/lib/agents/task-run";
import { setGitHubFetch } from "@/lib/github/client";
import { testDb } from "./helpers";

let db: Db;

beforeAll(async () => {
  process.env.HQ_FAKE_MODEL = "1";
  process.env.GITHUB_TOKEN = "test-token";
  setGitHubFetch((async () => new Response(JSON.stringify({ type: "file", content: Buffer.from("# Rules").toString("base64"), sha: "s", size: 7 }))) as unknown as typeof fetch);
  db = await testDb();
});
afterAll(() => setGitHubFetch(null));

const CASES: [agent: string, tool: string, input: object][] = [
  ["sales", "find_companies", {}],
  ["marketing", "list_seo_tracking", {}],
  ["website", "read_site_rules", {}],
  ["delivery", "list_projects", {}],
  ["bd", "kb_search", { query: "e-commerce prices" }],
];

it.each(CASES)("the CEO assigns %s a task and it runs end to end", async (agent, toolName, input) => {
  const [ceoRun] = await db.insert(schema.runs).values({ agentId: "ceo", trigger: "test", status: "running" }).returning();
  const created = (await toolStep(db, {
    agentId: "ceo",
    runId: ceoRun.id,
    call: { toolCallId: "c", toolName: "create_task", input: { title: `Acceptance: ${agent}`, detail: `use tool: ${toolName} ${JSON.stringify(input)}`, assignee: agent } },
  })) as { ok: boolean; output: { created: { id: string } } };
  expect(created.ok).toBe(true);
  const taskId = created.output.created.id;

  // The same steps the agent-task workflow runs.
  const prep = await prepareTaskRun(db, agent, taskId);
  if (!prep.ok) throw new Error(prep.reason);
  let msgs: ModelMessage[] = prep.messages;
  const texts: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await modelStep(db, { agentId: agent, runId: prep.runId, system: prep.system, messages: msgs });
    if (!r.ok) throw new Error(r.refusal.reason);
    if (r.text.trim()) texts.push(r.text);
    msgs = [...msgs, ...r.responseMessages];
    if (!r.toolCalls.length) break;
    for (const c of r.toolCalls) {
      const t = (await toolStep(db, { agentId: agent, runId: prep.runId, call: c })) as { ok: boolean; output: unknown };
      expect(t.ok).toBe(true);
      msgs = [...msgs, toolResultMessage(c, t.output)];
    }
  }
  await finishTaskRun(db, { agentId: agent, taskId, runId: prep.runId, text: texts.join("\n") });

  const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, prep.runId));
  expect(run.status).toBe("completed");
  const steps = await db.select().from(schema.runSteps).where(eq(schema.runSteps.runId, prep.runId));
  expect(steps.some((s) => s.name === `tool:${toolName}` && s.status === "completed")).toBe(true);
  const comments = await db.select().from(schema.taskComments).where(and(eq(schema.taskComments.taskId, taskId), eq(schema.taskComments.author, agent)));
  expect(comments[0]?.body).toMatch(new RegExp(`Done \\(${toolName}\\)`));
});
