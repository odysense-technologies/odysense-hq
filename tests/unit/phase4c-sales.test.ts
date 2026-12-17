import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { approve, byId } from "@/lib/approvals";
import { toolStep } from "@/lib/agents/loop";
import { importCsv, isOptOut, linkLead, normDomain, normPhone, parseCsv, suppress, suppressedOf, upsertCompany } from "@/lib/crm";
import { sendEmail, setMailTransport } from "@/lib/email/send";
import { testDb } from "./helpers";

let db: Db;
const owner = { actor: "owner@example.com" };
const sent: string[] = [];

beforeAll(async () => {
  db = await testDb();
  process.env.MAIL_FROM_BD = "Sarah Test <sarah@example.com>";
  setMailTransport({ sendMail: async (m) => (sent.push(String(m.to)), { messageId: String(m.messageId) }) });
});

async function run() {
  const [r] = await db.insert(schema.runs).values({ agentId: "sales", trigger: "test", status: "running" }).returning();
  return r.id;
}
const tool = async <T = Record<string, unknown>>(name: string, input: unknown) =>
  (await toolStep(db, { agentId: "sales", runId: await run(), call: { toolCallId: "c", toolName: name, input } })) as { ok: boolean; output: T & { error?: string }; error?: string };

describe("normalising", () => {
  it("phones, domains and opt-out wording", () => {
    expect(normPhone("3066 6516")).toBe("+97430666516");
    expect(normPhone("00966 50 123 4567")).toBe("+966501234567");
    expect(normDomain("https://www.Eleganza.com/shop?x=1")).toBe("eleganza.com");
    expect(normDomain("sales@rafealine.com")).toBe("rafealine.com");
    expect(isOptOut("Re: Your store", "Please unsubscribe me from these emails")).toBe(true);
    expect(isOptOut("Re: quote", "Thanks, please send the proposal")).toBe(false);
  });
  it("parses quoted CSV", () => {
    expect(parseCsv('company,notes\n"Acme, Doha","said ""hi"""\r\n\nB,x\n')).toEqual([
      ["company", "notes"],
      ["Acme, Doha", 'said "hi"'],
      ["B", "x"],
    ]);
  });
});

describe("CRM", () => {
  it("de-duplicates companies by domain and fills in only what's missing", async () => {
    const a = await upsertCompany(db, { name: "Layla Abayas", website: "https://laylaabayas.qa", city: "Doha", country: "Qatar" }, "research");
    const b = await upsertCompany(db, { name: "Layla Abaya Boutique", website: "laylaabayas.qa/", industry: "Fashion", city: "Lusail" }, "sellbird");
    expect(a.created).toBe(true);
    expect(b).toMatchObject({ created: false, company: { id: a.company.id, industry: "Fashion", city: "Doha", country: "qa" } });
  });

  it("imports a Sellbird CSV: dedupes, records signals, skips opt-outs, never grants email consent", async () => {
    await suppress(db, { kind: "domain", value: "optedout.qa", reason: "asked us", source: "owner" });
    const csv = [
      "business_name,website,city,phone,signals,contact_name,email",
      "Gulf Bites,gulfbites.qa,Doha,4444 1234,NO_WEBSITE;RUNNING_META_ADS,Omar,omar@gulfbites.qa",
      "Gulf Bites,https://www.gulfbites.qa,Doha,,NO_WEBSITE,,",
      "Quiet Co,optedout.qa,Doha,,TECH_STACK,,",
      ",nocompany.qa,,,,,",
    ].join("\n");
    const r = await importCsv(db, csv);
    expect(r).toMatchObject({ rows: 4, companiesCreated: 1, companiesMatched: 1, contactsAdded: 1, skippedSuppressed: 1, skippedEmpty: 1 });
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.domain, "gulfbites.qa"));
    expect(c.signals.map((s) => s.type)).toEqual(["NO_WEBSITE", "RUNNING_META_ADS"]);
    expect(c.phone).toBe("+97444441234");
    const [p] = await db.select().from(schema.contacts).where(eq(schema.contacts.email, "omar@gulfbites.qa"));
    expect(p.consent).toBe("none");
  });

  it("an inbound website lead becomes a contact who contacted us", async () => {
    const [l] = await db
      .insert(schema.leads)
      .values({ source: "website", externalId: "w-1", name: "Noor", email: "noor@noorflowers.qa", phone: "5555 0000", company: "Noor Flowers", page: "/ecommerce/", receivedAt: new Date("2026-12-10T09:00:00Z") })
      .returning();
    const r = await linkLead(db, { ...l, source: "website" });
    const [p] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, r!.contactId));
    expect(p).toMatchObject({ consent: "inbound", consentSource: "Website form (/ecommerce/)", leadId: l.id });
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.id, r!.companyId!));
    expect(c).toMatchObject({ name: "Noor Flowers", domain: "noorflowers.qa", source: "inbound" });
  });
});

describe("Sales agent", () => {
  it("records research, refuses LinkedIn and opted-out companies", async () => {
    const saved = await tool<{ company_id: string }>("save_company", { name: "Doha Dental Studio", website: "dohadental.qa", country: "qa", city: "Doha", industry: "Clinic", phone: "4400 1122" });
    expect(saved.output.company_id).toBeTruthy();
    const id = saved.output.company_id;
    expect((await tool("add_contact", { company_id: id, name: "Dr. Sara", role: "Owner", source_url: "https://www.linkedin.com/in/x" })).output.error).toMatch(/LinkedIn/);
    expect((await tool<{ may_email: boolean }>("add_contact", { company_id: id, name: "Dr. Sara", role: "Owner", phone: "4400 1123", source_url: "https://dohadental.qa/team" })).output.may_email).toBe(false);
    expect((await tool("record_signal", { company_id: id, type: "no_online_booking", detail: "Booking only by phone on the site", url: "https://dohadental.qa" })).ok).toBe(true);
    expect((await tool<{ score: number }>("score_company", { company_id: id, fit: 40, intent: 30, reasoning: "Doha clinic, phone-only booking, active ads", stage: "to_contact" })).output.score).toBe(70);
    expect((await tool("save_company", { name: "Quiet Co", website: "https://optedout.qa", country: "qa" })).output.error).toMatch(/opted out/);
  });

  it("call lists leave out opt-outs and not-a-fit companies", async () => {
    const [dental] = await db.select().from(schema.companies).where(eq(schema.companies.domain, "dohadental.qa"));
    const bad = (await upsertCompany(db, { name: "Not For Us", city: "Doha" }, "research")).company;
    await db.update(schema.companies).set({ stage: "not_a_fit" }).where(eq(schema.companies.id, bad.id));
    const blocked = (await upsertCompany(db, { name: "Stop Calling", city: "Doha", phone: "4411 2233" }, "research")).company;
    await suppress(db, { kind: "phone", value: "44112233", reason: "asked us", source: "owner" });
    const r = await tool<{ entries: number; skipped: string[]; call_list_id: string }>("create_call_list", {
      title: "Week 51: clinics",
      items: [dental, bad, blocked].map((c) => ({ company_id: c.id, channel: "phone", talking_points: "Phone-only booking; offer online booking with proof from QSeat." })),
    });
    expect(r.output.entries).toBe(1);
    expect(r.output.skipped).toHaveLength(2);
    const items = await db.select().from(schema.callListItems).where(eq(schema.callListItems.listId, r.output.call_list_id));
    expect(items.map((i) => i.companyId)).toEqual([dental.id]);
  });

  it("drafts outreach only with recorded consent, adds the opt-out line, and the owner still sends", async () => {
    const [omar] = await db.select().from(schema.contacts).where(eq(schema.contacts.email, "omar@gulfbites.qa"));
    const draft = { contact_id: omar.id, subject: "Online ordering for Gulf Bites", body: "Hello Omar,\n\nYou asked about online ordering at the expo; here are the details you wanted.\n\nSarah", evidence: "Asked for details at our booth" };
    expect((await tool("draft_outreach_case", draft)).output.error).toMatch(/No recorded consent/);

    await db.update(schema.contacts).set({ consent: "opted_in", consentSource: "Asked for details at Build Your House expo", consentAt: new Date("2026-12-15T12:00:00Z") }).where(eq(schema.contacts.id, omar.id));
    const ok = await tool<{ drafted: { code: string } }>("draft_outreach_case", draft);
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, ok.output.drafted.code));
    expect(a).toMatchObject({ kind: "email", emailKind: "outreach", status: "pending" });
    expect((a.payload as schema.EmailPayload).text).toMatch(/reply "unsubscribe"/);
    expect(a.summary).toMatch(/Opted in: Asked for details at Build Your House expo, 2026-12-15/);
    expect(sent).toHaveLength(0);
    expect((await tool("draft_outreach_case", draft)).output.error).toMatch(/already waiting/);

    // They opt out before the owner sends: the send is refused.
    await approve(db, owner, a.id, "portal", a.payloadHash);
    await suppress(db, { kind: "email", value: "Omar@GulfBites.qa", reason: "Replied unsubscribe", source: "email_reply" });
    expect(await sendEmail(db, a.id, owner)).toMatchObject({ ok: false, code: "suppressed" });
    expect(sent).toHaveLength(0);
    expect((await byId(db, a.id))?.status).toBe("approved");
    expect(await suppressedOf(db, { emails: ["someone@gulfbites.qa"] })).toEqual([]);
  });

  it("hands interested companies to BD", async () => {
    const [dental] = await db.select().from(schema.companies).where(eq(schema.companies.domain, "dohadental.qa"));
    const r = await tool<{ task_id: string }>("hand_off_to_bd", { company_id: dental.id, summary: "Meeting booked for Tuesday; they want online booking and a refreshed site." });
    const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, r.output.task_id));
    expect(t).toMatchObject({ assigneeAgentId: "bd" });
    const [c] = await db.select().from(schema.companies).where(eq(schema.companies.id, dental.id));
    expect(c.stage).toBe("handed_to_bd");
  });
});
