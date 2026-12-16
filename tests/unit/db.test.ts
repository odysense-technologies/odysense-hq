import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { seed } from "@/lib/db/seed";
import { recordUsage } from "@/lib/runtime/budget";
import { resumeAll, setAgentPaused, stopAll } from "@/lib/runtime/control";
import { checkRunnable } from "@/lib/runtime/guard";
import { beginStep, createRun, markRunning } from "@/lib/runtime/runs";

let db: Db;
const ctx = { actor: "owner@example.com" };

beforeAll(async () => {
  const pg = new PGlite();
  const d = drizzle(pg, { schema });
  await migrate(d, { migrationsFolder: "drizzle", migrationsSchema: "hq", migrationsTable: "__drizzle_migrations" });
  db = d as unknown as Db;
  await seed(db);
  await seed(db); // idempotent
});

describe("seed", () => {
  it("creates six agents and seven budget rows", async () => {
    expect(await db.select().from(schema.agents)).toHaveLength(6);
    const b = await db.select().from(schema.budgets);
    expect(b).toHaveLength(7);
    expect(b.reduce((s, r) => s + (r.agentId ? Number(r.monthlyUsd) : 0), 0)).toBe(20);
  });
});

describe("kill switch", () => {
  it("STOP ALL refuses the next step of a running run and blocks new runs", async () => {
    const r = await createRun(db, { agentId: "ceo", trigger: "test" });
    if (!r.ok) throw new Error("run refused");
    await markRunning(db, r.runId);
    await beginStep(db, r.runId, "tick 1");
    expect((await checkRunnable(db, { agentId: "ceo", runId: r.runId, tool: "dummy.tick", phase: "step" })).ok).toBe(true);

    const res = await stopAll(db, ctx, "portal");
    expect(res.runsStopped).toBe(1);
    const v = await checkRunnable(db, { agentId: "ceo", runId: r.runId, tool: "dummy.tick", phase: "step" });
    expect(v).toMatchObject({ ok: false, code: "system_paused" });
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, r.runId));
    expect(run.status).toBe("stopped");
    expect((await createRun(db, { agentId: "sales", trigger: "test" })).ok).toBe(false);

    await resumeAll(db, ctx, "portal");
    // The stopped run stays stopped after resume.
    expect(await checkRunnable(db, { agentId: "ceo", runId: r.runId, tool: "dummy.tick", phase: "step" })).toMatchObject({ ok: false, code: "run_cancelled" });
    expect((await createRun(db, { agentId: "sales", trigger: "test" })).ok).toBe(true);

    const audit = await db.select().from(schema.auditLog);
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["control.stop_all", "control.resume_all"]));
  });

  it("pausing one agent stops only its runs", async () => {
    const a = await createRun(db, { agentId: "marketing", trigger: "test" });
    const b = await createRun(db, { agentId: "delivery", trigger: "test" });
    if (!a.ok || !b.ok) throw new Error("run refused");
    await setAgentPaused(db, ctx, "marketing", true);
    expect(await checkRunnable(db, { agentId: "marketing", runId: a.runId, phase: "step" })).toMatchObject({ ok: false, code: "agent_paused" });
    expect((await checkRunnable(db, { agentId: "delivery", runId: b.runId, phase: "step" })).ok).toBe(true);
    await setAgentPaused(db, ctx, "marketing", false);
  });
});

describe("budget enforcement", () => {
  it("auto-pauses an agent that reaches its monthly cap", async () => {
    const r = await createRun(db, { agentId: "website", trigger: "test" });
    if (!r.ok) throw new Error("run refused");
    // Website cap is USD 2: 100k output tokens on Opus = USD 2.
    const cost = await recordUsage(db, { agentId: "website", runId: r.runId, model: "claude-opus-5-5", inputTokens: 0, outputTokens: 100_000 });
    expect(cost).toBe(2);
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, r.runId));
    expect(Number(run.costUsd)).toBe(2);
    expect(await checkRunnable(db, { agentId: "website", runId: r.runId, phase: "step" })).toMatchObject({ ok: false, code: "budget_agent" });
    const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, "website"));
    expect(agent.paused).toBe(true);
  });
});
