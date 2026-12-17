// Phase 3a: email cases (edit, Send once, through a real local SMTP server) and internal approvals over WhatsApp.
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { SMTPServer } from "smtp-server";
import { hashPayload } from "../../lib/approvals/hash";
import { sign } from "../../lib/wasl/webhook";
import { resetOwner, signIn, sql } from "./helpers";

const mails: { subject: string; raw: string }[] = [];
const wa: { body: { message?: string; template_name?: string; components?: { parameters: { text: string }[] }[] } }[] = [];
let smtp: SMTPServer;
let wasl: Server;

test.beforeAll(async () => {
  await resetOwner();
  for (const t of ["approvals", "messages", "outbound_messages", "runs"]) await sql(`delete from hq.${t}`);
  smtp = new SMTPServer({
    disabledCommands: ["STARTTLS"],
    authOptional: true,
    onAuth: (_auth, _s, cb) => cb(null, { user: "e2e" }),
    onData(stream, _s, cb) {
      let raw = "";
      stream.on("data", (c) => (raw += c));
      stream.on("end", () => {
        mails.push({ subject: /^Subject: (.*)$/m.exec(raw)?.[1]?.trim() ?? "", raw });
        cb();
      });
    },
  });
  await new Promise<void>((r) => smtp.listen(2526, "127.0.0.1", r));
  wasl = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      wa.push({ body: JSON.parse(raw || "{}") });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ meta_message_id: `wamid.${wa.length}` }));
    });
  });
  await new Promise<void>((r) => wasl.listen(3199, "127.0.0.1", r));
});

test.afterAll(async () => {
  await new Promise<void>((r) => smtp.close(() => r()));
  await new Promise((r) => wasl.close(r));
});

test("an email case is edited, sent once with Send, and can't be sent again", async ({ page, request }) => {
  const payload = {
    from: "Sarah Test <sarah@example.com>",
    to: ["client@example.org"],
    cc: [],
    bcc: [],
    subject: "Re: Website for our restaurant",
    text: "Hello,\n\nThanks for reaching out. Here is how we can help.\n\nSarah",
    attachments: [],
  };
  const [row] = await sql<{ id: string }>(
    `insert into hq.approvals (code, kind, email_kind, title, summary, why, risk, agent_id, payload, payload_hash, expires_at)
     values ('E2E1', 'email', 'reply', 'Reply to restaurant inquiry', 'First reply to a website lead', 'Lead asked for a quote', 'low', 'bd', $1, $2, now() + interval '3 days') returning id`,
    [JSON.stringify(payload), hashPayload("email", payload)],
  );

  await signIn(page);
  await page.goto("/approvals");
  await page.getByText("Reply to restaurant inquiry").click();
  await expect(page.getByTestId("email-preview")).toContainText("client@example.org");

  await page.getByTestId("edit-email").click();
  await page.getByLabel("Subject").fill("Re: Website for your restaurant");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByTestId("email-preview")).toContainText("Re: Website for your restaurant");
  await expect(page.getByTestId("email-preview")).toContainText("edited 1×");

  await page.getByTestId("send-email").click();
  await expect(page.getByTestId("approval-status")).toHaveText("sent");
  expect(mails).toHaveLength(1);
  expect(mails[0].subject).toBe("Re: Website for your restaurant");
  expect(mails[0].raw).toContain(`Message-ID: <hq-${row.id}@example.com>`);
  await expect(page.getByTestId("send-email")).toHaveCount(0);

  // A second Send (e.g. a replayed request) doesn't send again.
  const [{ payload_hash }] = await sql<{ payload_hash: string }>(`select payload_hash from hq.approvals where id = $1`, [row.id]);
  const again = await page.request.post(`/api/approvals/${row.id}`, { data: { action: "send", hash: payload_hash }, headers: { origin: "http://localhost:3100" } });
  expect((await again.json()).alreadySent).toBe(true);
  expect(mails).toHaveLength(1);
  // Without a session nothing can be sent.
  expect((await request.post(`/api/approvals/${row.id}`, { data: { action: "send", hash: payload_hash } })).status()).toBe(401);
});

test("the CEO asks for a decision; the owner approves it on WhatsApp by code", async ({ page, request }) => {
  await signIn(page);
  await page.goto("/chat");
  await page.getByLabel("Message").fill("decide: Focus Marketing on QFlow this week");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-messages")).toContainText("Done (request_approval)", { timeout: 30_000 });

  const [a] = await sql<{ code: string; status: string }>(`select code, status from hq.approvals where kind = 'internal' order by created_at desc limit 1`);
  expect(a.status).toBe("pending");
  // The owner hasn't written on WhatsApp in this test, so the heads-up is the approval template, with the code.
  await expect.poll(() => wa.find((m) => m.body.template_name === "hq_approval_request")).toBeTruthy();
  const tpl = wa.find((m) => m.body.template_name === "hq_approval_request")!;
  expect(tpl.body.components![0].parameters.map((p) => p.text)).toContain(a.code);

  const body = JSON.stringify({
    event: "message_received",
    message: { from: "97400000001", id: `wamid.approve.${Date.now()}`, type: "text", text: { body: `APPROVE ${a.code}` } },
  });
  const { timestamp, signature } = sign(body, "e2e-webhook-secret");
  await request.post("/api/wasl/webhook", { data: body, headers: { "content-type": "application/json", "x-wasl-timestamp": timestamp, "x-wasl-signature": signature } });
  await expect.poll(async () => (await sql<{ status: string }>(`select status from hq.approvals where code = $1`, [a.code]))[0].status).toBe("approved");
  await expect.poll(() => wa.some((m) => (m.body.message ?? "").startsWith(`Approved ${a.code}`))).toBe(true);

  await page.goto("/approvals");
  await expect(page.getByTestId("approvals-waiting")).toContainText("Nothing waiting for you.");
});

test("inbox, leads and the mailbox check are wired up", async ({ page }) => {
  await signIn(page);
  await page.goto("/inbox");
  await expect(page.getByTestId("threads")).toBeVisible();
  await page.goto("/leads");
  await expect(page.getByTestId("leads")).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByTestId("mailbox")).toContainText("Watcher today");
  await page.getByTestId("check-mail").click();
  // No IMAP account here, and the fake leads server only runs in the 3c tests: the check runs and reports either result.
  await expect(page.getByText(/0 new message\(s\)|leads:/)).toBeVisible();
});
