// Phase 3c acceptance: a website lead arrives, BD drafts a reply on its own, nothing is sent until the owner presses Send.
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { SMTPServer } from "smtp-server";
import { resetOwner, signIn, sql } from "./helpers";

const mails: { raw: string }[] = [];
let smtp: SMTPServer;
let leadsApi: Server;
let leadsCalls = 0;

test.beforeAll(async () => {
  await resetOwner();
  for (const t of ["approvals", "leads", "tasks", "runs", "documents", "follow_ups", "outbound_messages"]) await sql(`delete from hq.${t}`);
  smtp = new SMTPServer({
    disabledCommands: ["STARTTLS"],
    authOptional: true,
    onAuth: (_a, _s, cb) => cb(null, { user: "e2e" }),
    onData(stream, _s, cb) {
      let raw = "";
      stream.on("data", (c) => (raw += c));
      stream.on("end", () => (mails.push({ raw }), cb()));
    },
  });
  await new Promise<void>((r) => smtp.listen(2526, "127.0.0.1", r));
  leadsApi = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      leadsCalls++;
      const body = JSON.parse(raw || "{}");
      if (body.password !== "e2e-leads-password") return res.writeHead(401).end(JSON.stringify({ ok: false, error: "wrong-password" }));
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          ok: true,
          leads: [{ id: 501, createdAt: new Date().toISOString(), type: "contact", name: "Layla", email: "layla@example.org", phone: "", company: "Layla Abayas", service: "E-commerce", message: "We want an online abaya store", page: "/ecommerce/", lang: "en" }],
        }),
      );
    });
  });
  await new Promise<void>((r) => leadsApi.listen(3198, "127.0.0.1", r));
});

test.afterAll(async () => {
  await new Promise<void>((r) => smtp.close(() => r()));
  await new Promise((r) => leadsApi.close(r));
});

test("a website lead becomes a BD draft that waits for Send", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  await page.getByTestId("check-mail").click();
  await expect(page.getByText(/1 website lead\(s\)/)).toBeVisible({ timeout: 30_000 });
  expect(leadsCalls).toBeGreaterThan(0);

  // BD picks up the new task and drafts a reply (scripted model), all on its own.
  await expect.poll(async () => (await sql(`select 1 from hq.approvals where kind = 'email' and agent_id = 'bd'`)).length, { timeout: 60_000 }).toBe(1);
  expect(mails).toHaveLength(0);

  await page.goto("/leads");
  await expect(page.getByTestId("leads")).toContainText("Layla");
  await page.goto("/approvals");
  await page.getByTestId("approval-row").first().click();
  await expect(page.getByTestId("email-preview")).toContainText("layla@example.org");
  await expect(page.getByTestId("email-preview")).toContainText("Your website inquiry");
  expect(mails).toHaveLength(0);

  await page.getByTestId("send-email").click();
  await expect(page.getByTestId("approval-status")).toHaveText("sent");
  expect(mails).toHaveLength(1);
  expect(mails[0].raw).toContain("To: layla@example.org");

  // The lead isn't drafted twice: a second check finds nothing new.
  await page.goto("/settings");
  await page.getByTestId("check-mail").click();
  await expect(page.getByText(/0 website lead\(s\)/)).toBeVisible({ timeout: 30_000 });
  expect((await sql(`select 1 from hq.approvals where kind = 'email'`)).length).toBe(1);
});

test("the knowledge base and price checks are visible", async ({ page }) => {
  await signIn(page);
  await page.goto("/knowledge");
  await expect(page.getByTestId("kb-docs")).toContainText("E-commerce capabilities");
  await expect(page.getByRole("cell", { name: "E-commerce store" })).toBeVisible();
  await page.getByText("Company facts").click();
  await expect(page.getByLabel("Content")).toHaveValue(/Never mention CBQ/);
});
