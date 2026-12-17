import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { byId, createApproval } from "@/lib/approvals";
import { importWebsiteLeads } from "@/lib/leads/website";
import { parseMail, subjectKey } from "@/lib/mail/parse";
import { pollOnce } from "@/lib/mail/poll";
import type { Folder, MailProvider, RawMail } from "@/lib/mail/provider";
import { ruleTriage } from "@/lib/mail/triage";
import { resumeAll, stopAll } from "@/lib/runtime/control";
import { testDb } from "./helpers";

let db: Db;
const ME = "sarah@example.com";

function raw(x: { from: string; to: string; subject: string; body: string; id: string; inReplyTo?: string; date?: string; headers?: string[] }): Buffer {
  return Buffer.from(
    [
      `From: ${x.from}`,
      `To: ${x.to}`,
      `Subject: ${x.subject}`,
      `Message-ID: ${x.id}`,
      ...(x.inReplyTo ? [`In-Reply-To: ${x.inReplyTo}`, `References: ${x.inReplyTo}`] : []),
      `Date: ${x.date ?? new Date().toUTCString()}`,
      ...(x.headers ?? []),
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      x.body,
    ].join("\r\n"),
  );
}

/** In-memory mailbox with real IMAP semantics: UIDs per folder, UIDVALIDITY. */
class FakeMailbox {
  folders: Record<Folder, { uidValidity: number; mails: RawMail[] }> = { INBOX: { uidValidity: 1, mails: [] }, Sent: { uidValidity: 1, mails: [] } };
  add(folder: Folder, source: Buffer) {
    const f = this.folders[folder];
    f.mails.push({ uid: (f.mails.at(-1)?.uid ?? 0) + 1, source });
  }
  provider(): MailProvider {
    return {
      fetchNew: async (folder, since, opts) => {
        const f = this.folders[folder];
        const from = since.uidValidity === f.uidValidity ? since.lastUid : 0;
        const mails = f.mails.filter((m) => m.uid > from).slice(0, opts.limit);
        return { uidValidity: f.uidValidity, mails, highestUid: mails.at(-1)?.uid ?? from };
      },
      close: async () => {},
    };
  }
}

let box: FakeMailbox;

beforeAll(async () => {
  process.env.HQ_FAKE_MODEL = "1";
  process.env.IMAP_USER = ME;
  db = await testDb();
  box = new FakeMailbox(); // one mailbox for the suite: UIDs keep growing, like a real folder
});


describe("parsing", () => {
  it("reads headers, text and bulk markers", async () => {
    const m = await parseMail(
      raw({ from: "News <news@shop.test>", to: ME, subject: "Weekly deals", body: "Hi", id: "<n1@shop.test>", headers: ["List-Unsubscribe: <mailto:x@shop.test>"] }),
      "x",
    );
    expect(m).toMatchObject({ messageId: "<n1@shop.test>", from: { address: "news@shop.test", name: "News" }, to: [ME], subject: "Weekly deals", bulk: true });
    expect(subjectKey("RE: Fwd: Re:  Quote for   Store")).toBe("quote for store");
    expect(ruleTriage("no-reply@bank.test", false)?.category).toBe("newsletter");
    expect(ruleTriage("ahmed@client.test", false)).toBeNull();
  });
});

describe("mailbox polling", () => {
  it("stores, threads and triages a new lead, then creates the BD task and the lead", async () => {
    box.add("INBOX", raw({ from: "Ahmed <ahmed@restaurant.test>", to: ME, subject: "Quote for an online store", body: "Hello, we need an online store with delivery. What's the price?", id: "<l1@restaurant.test>" }));
    box.add("INBOX", raw({ from: "Deals <deals@shop.test>", to: ME, subject: "Big sale", body: "50% off", id: "<b1@shop.test>", headers: ["Precedence: bulk"] }));
    const r = await pollOnce(db, async () => box.provider());
    expect(r).toMatchObject({ fetched: 2, stored: 2, inbound: 2, triaged: 2, modelCalls: 1, errors: [] });

    const threads = await db.select().from(schema.emailThreads);
    const lead = threads.find((t) => t.subject === "Quote for an online store")!;
    expect(lead).toMatchObject({ category: "lead", status: "needs_reply", counterpart: "ahmed@restaurant.test" });
    expect(threads.find((t) => t.subject === "Big sale")).toMatchObject({ category: "newsletter" });
    expect(await db.select().from(schema.leads).where(eq(schema.leads.threadId, lead.id))).toHaveLength(1);
    const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.assigneeAgentId, "bd"));
    expect(tasks.map((t) => t.title)).toContain("Reply to lead: Quote for an online store");
    const costs = await db.select().from(schema.usageCosts).where(eq(schema.usageCosts.agentId, "bd"));
    expect(costs).toHaveLength(1); // the bulk mail cost nothing

    // A second poll fetches nothing new and costs nothing.
    expect(await pollOnce(db, async () => box.provider())).toMatchObject({ fetched: 0, stored: 0, modelCalls: 0 });
  });

  it("when Sarah replies herself, the thread is answered and the pending draft is dropped", async () => {
    box.add("INBOX", raw({ from: "Mona <mona@clinic.test>", to: ME, subject: "Website for our clinic", body: "Can you build our website?", id: "<c1@clinic.test>" }));
    await pollOnce(db, async () => box.provider());
    const [t] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.subject, "Website for our clinic"));
    const draft = await createApproval(
      db,
      { kind: "email", emailKind: "reply", title: "Reply to Mona", summary: "Draft", threadId: t.id, agentId: "bd", payload: { from: ME, to: ["mona@clinic.test"], cc: [], bcc: [], subject: "Re: Website for our clinic", text: "Hi Mona", attachments: [] } },
      { notify: false },
    );
    // Sarah answers from her own mail client; it shows up in Sent.
    box.add("Sent", raw({ from: `Sarah <${ME}>`, to: "mona@clinic.test", subject: "Re: Website for our clinic", body: "Hi Mona, yes!", id: "<s1@example.com>", inReplyTo: "<c1@clinic.test>" }));
    const r = await pollOnce(db, async () => box.provider());
    expect(r).toMatchObject({ superseded: 1 });
    expect(await byId(db, draft.id)).toMatchObject({ status: "rejected", reason: "Sarah already replied in this thread" });
    const [after] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.id, t.id));
    expect(after).toMatchObject({ status: "answered", answeredBy: "sarah" });
    expect(await db.select().from(schema.emailMessages).where(eq(schema.emailMessages.threadId, t.id))).toHaveLength(2);
  });

  it("an email sent by HQ doesn't count as Sarah's reply", async () => {
    box.add("INBOX", raw({ from: "Omar <omar@cafe.test>", to: ME, subject: "Menu app", body: "We want a QR menu app", id: "<o1@cafe.test>" }));
    await pollOnce(db, async () => box.provider());
    const [t] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.subject, "Menu app"));
    const other = await createApproval(
      db,
      { kind: "email", title: "Second draft", summary: "x", threadId: t.id, payload: { from: ME, to: ["omar@cafe.test"], cc: [], bcc: [], subject: "Re: Menu app", text: "x", attachments: [] } },
      { notify: false },
    );
    box.add("Sent", raw({ from: ME, to: "omar@cafe.test", subject: "Re: Menu app", body: "Hello Omar", id: "<hq-11111111-1111-1111-1111-111111111111@example.com>", inReplyTo: "<o1@cafe.test>" }));
    await pollOnce(db, async () => box.provider());
    expect((await byId(db, other.id))?.status).toBe("pending");
    const [after] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.id, t.id));
    expect(after.answeredBy).toBe("hq");
  });

  it("re-syncs when the folder's UIDVALIDITY changes, without duplicates", async () => {
    box.add("INBOX", raw({ from: "Zed <zed@x.test>", to: ME, subject: "Hello", body: "Hi", id: "<z1@x.test>" }));
    await pollOnce(db, async () => box.provider());
    box.folders.INBOX.uidValidity = 2; // server renumbered the folder
    const r = await pollOnce(db, async () => box.provider());
    expect(r).toMatchObject({ fetched: box.folders.INBOX.mails.length, stored: 0 });
  });

  it("does nothing during STOP ALL", async () => {
    await stopAll(db, { actor: "test" }, "portal");
    expect(await pollOnce(db, async () => box.provider())).toEqual({ skipped: "STOP ALL is active" });
    await resumeAll(db, { actor: "test" }, "portal");
  });
});

describe("website leads", () => {
  it("imports new leads once; only recent ones become tasks", async () => {
    process.env.WEBSITE_LEADS_PASSWORD = "x".repeat(16);
    const now = Date.now();
    const leadsPayload = {
      ok: true,
      leads: [
        { id: 101, createdAt: new Date(now - 3600_000).toISOString(), type: "contact", name: "Fatima", email: "f@x.test", phone: "+974 5555 0001", company: "Boutique", service: "E-commerce", message: "Store please", page: "/ecommerce/", lang: "en" },
        { id: 7, createdAt: new Date(now - 20 * 86400_000).toISOString(), type: "callback", name: "Old lead", email: "", phone: "+974 5555 0002", company: "", service: "", message: "", page: "/", lang: "ar" },
      ],
    };
    let body: unknown;
    const f = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify(leadsPayload), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await importWebsiteLeads(db, f)).toEqual({ added: 2 });
    expect(body).toMatchObject({ action: "list" });
    expect(await importWebsiteLeads(db, f)).toEqual({ added: 0 });
    const tasks = (await db.select().from(schema.tasks)).map((t) => t.title);
    expect(tasks).toContain("Reply to website lead: Fatima (E-commerce)");
    expect(tasks.some((t) => t.includes("Old lead"))).toBe(false);
  });
});
