import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { computeAll, fmt, KPIS, kpiDigest, snapshotKpis, windowFor } from "@/lib/kpis";
import { runJob, weeklyInstruction } from "@/lib/scheduler";
import { toolStep } from "@/lib/agents/loop";
import { testDb } from "./helpers";

let db: Db;
const DAY = "2026-12-24"; // a Thursday
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  db = await testDb();
  // Tasks: two done in the window (one on time, one late), one blocked, one done long ago.
  await db.insert(schema.tasks).values([
    { title: "On time", assigneeAgentId: "sales", status: "done", dueAt: at("2026-12-23T12:00:00Z"), updatedAt: at("2026-12-22T10:00:00Z") },
    { title: "Late", assigneeAgentId: "bd", status: "done", dueAt: at("2026-12-20T12:00:00Z"), updatedAt: at("2026-12-21T10:00:00Z") },
    { title: "Stuck", assigneeAgentId: "website", status: "blocked" },
    { title: "Old", assigneeAgentId: "bd", status: "done", updatedAt: at("2026-11-01T10:00:00Z") },
    { title: "Qualified prospect: Gulf Bites", assigneeAgentId: "bd", createdByAgentId: "sales", createdAt: at("2026-12-23T08:00:00Z") },
  ]);
  // A lead answered 3 hours later in its thread.
  const [t] = await db.insert(schema.emailThreads).values({ subject: "Store quote", subjectKey: "store quote", counterpart: "noor@noor.qa", lastMessageAt: at("2026-12-22T09:00:00Z") }).returning();
  await db.insert(schema.leads).values({ source: "email", externalId: t.id, email: "noor@noor.qa", threadId: t.id, receivedAt: at("2026-12-22T06:00:00Z") });
  await db.insert(schema.emailMessages).values({
    threadId: t.id, folder: "sent", uid: 1, messageId: "<r1@x>", direction: "out", fromAddr: "sarah@example.com", toAddrs: ["noor@noor.qa"], subject: "Re: Store quote", text: "Hello", sentAt: at("2026-12-22T09:00:00Z"),
  });
  // Sales activity and a meeting.
  const [c] = await db.insert(schema.companies).values({ name: "Gulf Bites", nameKey: "gulf bites|doha", source: "sellbird", createdAt: at("2026-12-21T08:00:00Z") }).returning();
  await db.insert(schema.activities).values([
    { companyId: c.id, kind: "call", summary: "Spoke to the manager", by: "owner", at: at("2026-12-23T08:00:00Z") },
    { companyId: c.id, kind: "note", summary: "Agent note", by: "sales", at: at("2026-12-23T08:00:00Z") },
  ]);
  const [l] = await db.insert(schema.callLists).values({ title: "Week 52" }).returning();
  await db.insert(schema.callListItems).values({ listId: l.id, companyId: c.id, channel: "phone", talkingPoints: "x".repeat(20), outcome: "meeting", outcomeAt: at("2026-12-23T09:00:00Z") });
  // Delivery: one milestone done on time, one overdue, one QA failure.
  const [p] = await db.insert(schema.projects).values({ name: "Store", clientName: "Noor" }).returning();
  await db.insert(schema.milestones).values([
    { projectId: p.id, title: "Design", dueDate: "2026-12-20", status: "done", doneAt: at("2026-12-19T15:00:00Z") },
    { projectId: p.id, title: "Launch", dueDate: "2026-12-22" },
  ]);
  await db.insert(schema.qaChecklists).values({ projectId: p.id, release: "v1", items: [{ area: "Functional", check: "Forms", status: "fail", note: null }, { area: "SEO", check: "Titles", status: "pass", note: null }] });
  // Spend: inside and outside the 7-day window.
  await db.insert(schema.usageCosts).values([
    { agentId: "ceo", model: "claude-opus-5-5", costUsd: "0.40", createdAt: at("2026-12-23T08:00:00Z") },
    { agentId: "bd", model: "claude-opus-5-5", costUsd: "0.10", createdAt: at("2026-12-01T08:00:00Z") },
  ]);
});

describe("KPIs", () => {
  it("windows end at Qatar midnight after the day", () => {
    const w = windowFor(DAY, 7);
    expect(w.end.toISOString()).toBe("2026-12-24T21:00:00.000Z");
    expect(w.start.toISOString()).toBe("2026-12-17T21:00:00.000Z");
  });

  it("computes every KPI from the records", async () => {
    const v = await computeAll(db, DAY);
    expect(Object.keys(v)).toHaveLength(KPIS.length);
    expect(v).toMatchObject({
      "ceo.tasks_done": 2,
      "ceo.on_time_pct": 50,
      "ceo.blocked": 1,
      "sales.companies_added": 1,
      "sales.contacts_made": 1,
      "sales.meetings_booked": 1,
      "sales.handed_to_bd": 1,
      "bd.leads": 1,
      "bd.first_reply_hours": 3,
      "delivery.milestones_on_time_pct": 100,
      "delivery.overdue": 1,
      "delivery.qa_failures": 1,
      "cost.spend_7d": 0.4,
      "marketing.aeo_cited_pct": null,
      "website.pr_lead_hours": null,
    });
  });

  it("snapshots once per day and refreshes on a re-run", async () => {
    await snapshotKpis(db, DAY);
    await db.insert(schema.tasks).values({ title: "Another", assigneeAgentId: "ceo", status: "blocked" });
    await snapshotKpis(db, DAY);
    const rows = await db.select().from(schema.kpiSnapshots).where(eq(schema.kpiSnapshots.key, "ceo.blocked"));
    expect(rows.map((r) => Number(r.value))).toEqual([2]);
  });

  it("writes a digest with targets only where the owner set one", async () => {
    await db.insert(schema.kpiTargets).values({ key: "sales.meetings_booked", target: "2" });
    const d = await kpiDigest(db, DAY);
    expect(d.text).toMatch(/\[sales\] Meetings booked from call lists \(last 7 days\): 1.*target 2/);
    expect(d.text).toMatch(/\[bd\] Hours from enquiry to first reply \(median\) \(last 30 days\): 3 h$/m);
    expect(d.text).not.toMatch(/\[ceo\] Tasks done .*target/);
    expect(fmt("usd", 0.4)).toBe("USD 0.40");
  });
});

describe("weekly report and jobs", () => {
  it("gives the CEO the real KPI figures for the week that ended yesterday", async () => {
    const text = await weeklyInstruction(db, "2026-12-25"); // a Friday run covers the week to Thursday the 24th
    expect(text).toMatch(/KPIs for the week ending 2026-12-24:/);
    expect(text).toMatch(/\[ceo\] Tasks done \(last 7 days\): 2/);
    expect(text).toMatch(/\[bd\] New leads \(website and email\) \(last 7 days\): 1/);
    expect(text).toMatch(/\[cost\] AI spend \(last 7 days\): USD 0\.40/);
    const o = await runJob(db, "weekly_report", "2026-12-27", { manual: true });
    expect(o.startCeo?.instruction).toMatch(/KPIs for the week ending 2026-12-26:/);
  });

  it("stores the nightly snapshot even during STOP ALL", async () => {
    await db.update(schema.systemState).set({ paused: true });
    const o = await runJob(db, "kpi_snapshot", "2026-12-26", { manual: true });
    await db.update(schema.systemState).set({ paused: false });
    expect(o).toMatchObject({ status: "done", detail: `${KPIS.length} KPIs recorded` });
    const rows = await db.select().from(schema.kpiSnapshots).where(eq(schema.kpiSnapshots.day, "2026-12-26"));
    expect(rows).toHaveLength(KPIS.length);
  });

  it("lets the CEO read the KPIs", async () => {
    const [r] = await db.insert(schema.runs).values({ agentId: "ceo", trigger: "test", status: "running" }).returning();
    const out = (await toolStep(db, { agentId: "ceo", runId: r.id, call: { toolCallId: "c", toolName: "get_kpis", input: { day: DAY } } })) as { ok: boolean; output: { kpis: string } };
    expect(out.ok).toBe(true);
    expect(out.output.kpis).toMatch(/Meetings booked from call lists/);
  });
});
