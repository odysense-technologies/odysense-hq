import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { toolStep } from "@/lib/agents/loop";
import { alertFor, collectDeadlineAlerts, deadlineText, qaTemplate } from "@/lib/delivery";
import { setGitHubFetch } from "@/lib/github/client";
import { testDb } from "./helpers";

let db: Db;
let projectId: string;
const ghCalls: string[] = [];

beforeAll(async () => {
  db = await testDb();
  process.env.MAIL_FROM_BD = "Sarah Test <sarah@example.com>";
  process.env.GITHUB_TOKEN = "test-token";
  setGitHubFetch((async (input: string | URL | Request) => {
    const u = new URL(String(input));
    ghCalls.push(u.pathname);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (u.pathname === "/repos/acme/store/commits") return json([{ sha: "abcdef1234", commit: { message: "Checkout: add cash on delivery\n\nbody", author: { name: "Dev", date: "2026-12-16T10:00:00Z" } } }]);
    if (u.pathname === "/repos/acme/store/pulls") return json([{ number: 4, title: "COD", state: "closed", merged_at: "2026-12-16T11:00:00Z", updated_at: "2026-12-16T11:00:00Z" }]);
    if (u.pathname === "/repos/acme/store/issues") return json([{ number: 9, title: "Arabic menu overlaps", state: "open", updated_at: "2026-12-16T12:00:00Z" }]);
    return json({ message: "Not Found" }, 404);
  }) as typeof fetch);
  const [p] = await db.insert(schema.projects).values({ name: "Layla Abayas store", clientName: "Layla Abayas", repos: ["acme/store", "acme/private"] }).returning();
  projectId = p.id;
});
afterAll(() => setGitHubFetch(null));

async function run() {
  const [r] = await db.insert(schema.runs).values({ agentId: "delivery", trigger: "test", status: "running" }).returning();
  return r.id;
}
const tool = async <T = Record<string, unknown>>(name: string, input: unknown) =>
  (await toolStep(db, { agentId: "delivery", runId: await run(), call: { toolCallId: "c", toolName: name, input } })) as { ok: boolean; output: T & { error?: string } };

describe("deadline alerts", () => {
  it("sends the tightest new threshold once", () => {
    expect(alertFor("2026-12-17", "2026-12-30", [])).toBeNull();
    expect(alertFor("2026-12-17", "2026-12-24", [])).toBe("7d");
    expect(alertFor("2026-12-17", "2026-12-24", ["7d"])).toBeNull();
    expect(alertFor("2026-12-17", "2026-12-19", ["7d"])).toBe("3d");
    expect(alertFor("2026-12-17", "2026-12-18", [])).toBe("1d");
    expect(alertFor("2026-12-17", "2026-12-16", ["7d", "3d", "1d"])).toBe("overdue");
  });

  it("collects alerts and marks them, skipping done milestones", async () => {
    await db.insert(schema.milestones).values([
      { projectId, title: "Design sign-off", dueDate: "2026-12-18" },
      { projectId, title: "Launch", dueDate: "2027-01-20" },
      { projectId, title: "Kick-off", dueDate: "2026-12-01", status: "done" },
    ]);
    const first = await collectDeadlineAlerts(db, "2026-12-17");
    expect(first.map((a) => [a.milestone, a.level])).toEqual([["Design sign-off", "1d"]]);
    expect(deadlineText(first)).toMatch(/Layla Abayas store \(Layla Abayas\): Design sign-off, due 2026-12-18 \(1 day\)/);
    expect(await collectDeadlineAlerts(db, "2026-12-17")).toEqual([]);
    expect((await collectDeadlineAlerts(db, "2026-12-19")).map((a) => a.level)).toEqual(["overdue"]);
    expect(deadlineText([])).toBeNull();
  });
});

describe("Delivery agent", () => {
  it("builds the QA checklist for a bilingual store", async () => {
    const plain = qaTemplate({ kind: "website", bilingual: false });
    const store = qaTemplate({ kind: "ecommerce", bilingual: true });
    expect(store.length).toBeGreaterThan(plain.length);
    expect(store.some((i) => i.area === "Bilingual / RTL")).toBe(true);
    const qa = await tool<{ qa_checklist_id: string }>("create_qa_checklist", { project_id: projectId, release: "v1.0 launch", kind: "ecommerce", bilingual: true });
    const r = await tool<{ failed: number; pending: number }>("update_qa_item", { qa_checklist_id: qa.output.qa_checklist_id, n: 0, status: "fail", note: "Contact form 500s" });
    expect(r.output).toEqual({ failed: 1, pending: store.length - 1 });
  });

  it("numbers requirements, logs change requests without prices, tracks risks", async () => {
    expect((await tool<{ ref: string }>("save_requirement", { project_id: projectId, text: "Arabic and English storefront" })).output.ref).toBe("R1");
    expect((await tool<{ ref: string }>("save_requirement", { project_id: projectId, text: "MyFatoorah and cash on delivery" })).output.ref).toBe("R2");
    const cr = await tool<{ status: string }>("log_change_request", { project_id: projectId, title: "Gift wrapping option", detail: "Client asked for paid gift wrapping at checkout", impact: "About 2 days" });
    expect(cr.output.status).toMatch(/owner decides/);
    expect((await tool<{ risk_id: string }>("save_risk", { project_id: projectId, title: "Product photos late", likelihood: "high", impact: "medium", mitigation: "Launch with 20 hero products" })).output.risk_id).toBeTruthy();
    expect((await tool("save_risk", { project_id: projectId, title: "Incomplete" })).output.error).toMatch(/likelihood and impact/);
  });

  it("reads GitHub activity for linked repos and reports the ones it can't read", async () => {
    const r = await tool<{ repos: ({ untrusted: string; data: { commits: { message: string }[]; pull_requests: unknown[]; issues: unknown[] } } | { repo: string; error: string })[] }>("github_activity", { project_id: projectId, days: 30 });
    const [ok, bad] = r.output.repos;
    expect(ok).toMatchObject({ untrusted: "github", data: { commits: [{ message: "Checkout: add cash on delivery" }], pull_requests: [{ number: 4, state: "merged" }], issues: [{ number: 9 }] } });
    expect(bad).toMatchObject({ repo: "acme/private", error: expect.stringMatching(/404/) });
  });

  it("drafts client updates only to the owner-set client email, once at a time", async () => {
    const draft = { project_id: projectId, subject: "Weekly update: Layla Abayas store", body: "Hello Layla,\n\nThis week we finished checkout with cash on delivery. Next: design sign-off on 18 December.\n\nSarah", why: "Weekly status" };
    expect((await tool("draft_client_update", draft)).output.error).toMatch(/No client email/);
    await db.update(schema.projects).set({ clientEmail: "layla@laylaabayas.qa" }).where(eq(schema.projects.id, projectId));
    const r = await tool<{ drafted: { code: string } }>("draft_client_update", draft);
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, r.output.drafted.code));
    expect(a).toMatchObject({ kind: "email", emailKind: "status_update", status: "pending" });
    expect((a.payload as schema.EmailPayload).to).toEqual(["layla@laylaabayas.qa"]);
    expect((await tool("draft_client_update", draft)).output.error).toMatch(/already waiting/);
  });

  it("asks the owner through the CEO", async () => {
    const r = await tool<{ task_id: string }>("ask_owner", { question: "What's the agreed launch date for Layla Abayas?", project_id: projectId });
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, r.output.task_id));
    expect(t).toMatchObject({ assigneeAgentId: "ceo", createdByAgentId: "delivery" });
  });

  it("can't touch payments or the project's value", async () => {
    const ms = (await tool<{ milestones: { id: string; title: string }[] }>("get_project", { project_id: projectId })).output.milestones;
    const r = await tool("save_milestone", { project_id: projectId, milestone_id: ms[0].id, status: "in_progress", payment_qar: 5000 });
    // Unknown fields are stripped by the schema: status changes, payment doesn't.
    expect(r.ok).toBe(true);
    const [m] = await db.select().from(schema.milestones).where(eq(schema.milestones.id, ms[0].id));
    expect(m).toMatchObject({ status: "in_progress", paymentQar: null });
  });
});
