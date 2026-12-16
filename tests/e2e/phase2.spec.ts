// Phase 2: CEO chat (scripted model), WhatsApp in and out (fake WASL server), cron, run-now, prompt editor.
import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { sign } from "../../lib/wasl/webhook";
import { resetOwner, signIn, sql } from "./helpers";

const WEBHOOK_SECRET = "e2e-webhook-secret";
const OWNER_NUMBER = "97400000001";
let wasl: Server;
const sent: { path: string; body: { to: string; message?: string; template_name?: string } }[] = [];

test.beforeAll(async () => {
  await resetOwner();
  // Earlier local runs count towards the CEO's daily run limit; start clean.
  for (const t of ["messages", "tasks", "outbound_messages", "reports", "scheduler_days", "scheduled_jobs", "runs"]) await sql(`delete from hq.${t}`);
  wasl = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      sent.push({ path: req.url ?? "", body: JSON.parse(raw || "{}") });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ meta_message_id: `wamid.${sent.length}`, status: "queued" }));
    });
  });
  await new Promise<void>((r) => wasl.listen(3199, "127.0.0.1", r));
});

test.afterAll(async () => {
  await new Promise((r) => wasl.close(r));
});

let msgSeq = 0;
function inbound(text: string, from = OWNER_NUMBER, id = `wamid.in.${Date.now()}.${msgSeq++}`) {
  const body = JSON.stringify({
    event: "message_received",
    timestamp: new Date().toISOString(),
    phone_number_id: "123",
    message: { from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } },
    contact: { wa_id: from, profile_name: "Test" },
  });
  const { timestamp, signature } = sign(body, WEBHOOK_SECRET);
  return { body, headers: { "content-type": "application/json", "x-wasl-timestamp": timestamp, "x-wasl-signature": signature }, id };
}

async function waitForSent(match: (s: (typeof sent)[number]) => boolean, timeout = 30_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const hit = sent.find(match);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Nothing matching was sent to WASL. Sent: ${JSON.stringify(sent.map((s) => [s.path, s.body.message?.slice(0, 60) ?? s.body.template_name]))}`);
}

test("CEO chat streams replies and uses tools", async ({ page }) => {
  await signIn(page);
  await page.goto("/chat");
  await page.getByLabel("Message").fill("hello from the browser");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-messages")).toContainText("Noted: hello from the browser", { timeout: 30_000 });

  await page.getByLabel("Message").fill("task: Draft the QFlow case study");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-messages")).toContainText("Done (create_task). Anything else?", { timeout: 30_000 });
  await page.goto("/tasks");
  await expect(page.getByTestId("open-tasks")).toContainText("Draft the QFlow case study");

  const [run] = await sql<{ status: string; cost_usd: string }>(`select status, cost_usd from hq.runs where trigger = 'chat' order by created_at desc limit 1`);
  expect(run.status).toBe("completed");
  expect(Number(run.cost_usd)).toBeGreaterThan(0);
});

test("WhatsApp webhook: signature, strangers, commands, replies, duplicates", async ({ page, request }) => {
  // Unsigned and stale requests are refused.
  const unsigned = inbound("STATUS");
  expect((await request.post("/api/wasl/webhook", { data: unsigned.body, headers: { "content-type": "application/json" } })).status()).toBe(401);

  // A stranger is ignored, and their text is never stored.
  const stranger = inbound("hello, I want a website", "97455550000");
  expect((await request.post("/api/wasl/webhook", { data: stranger.body, headers: stranger.headers })).status()).toBe(200);
  expect(await sql(`select 1 from hq.messages where body like '%want a website%'`)).toHaveLength(0);

  // STATUS is answered without the model.
  const status = inbound("STATUS");
  expect((await request.post("/api/wasl/webhook", { data: status.body, headers: status.headers })).status()).toBe(200);
  const statusReply = await waitForSent((s) => s.path === "/messages-send" && (s.body.message ?? "").includes("All systems running"));
  expect(statusReply.body.to).toBe(`+${OWNER_NUMBER}`);

  // Ordinary text goes to the CEO, and the reply comes back on WhatsApp.
  const hello = inbound("hello from WhatsApp");
  await request.post("/api/wasl/webhook", { data: hello.body, headers: hello.headers });
  await waitForSent((s) => (s.body.message ?? "").includes("Noted: hello from WhatsApp"));

  // A repeated delivery of the same message is processed once.
  const before = (await sql(`select 1 from hq.messages where role = 'owner'`)).length;
  await request.post("/api/wasl/webhook", { data: hello.body, headers: hello.headers });
  expect((await sql(`select 1 from hq.messages where role = 'owner'`)).length).toBe(before);

  // STOP ALL from WhatsApp shows in the portal; RESUME ALL undoes it.
  const stop = inbound("stop all");
  await request.post("/api/wasl/webhook", { data: stop.body, headers: stop.headers });
  await waitForSent((s) => (s.body.message ?? "").startsWith("Stopped."));
  await signIn(page);
  await expect(page.getByTestId("paused-banner")).toContainText("via whatsapp");
  const resume = inbound("RESUME ALL");
  await request.post("/api/wasl/webhook", { data: resume.body, headers: resume.headers });
  await waitForSent((s) => (s.body.message ?? "").startsWith("Resumed."));
  await page.reload();
  await expect(page.getByTestId("paused-banner")).toHaveCount(0);

  // The thread shows both channels.
  await page.goto("/chat");
  await expect(page.getByTestId("chat-messages")).toContainText("hello from WhatsApp");
  await expect(page.getByTestId("chat-messages")).toContainText("CEO · WhatsApp");
});

test("WhatsApp webhook with the URL key (WASL without signing); test send from Settings", async ({ page, request }) => {
  const KEY = "e2e-url-key-0123456789abcdef0123456789abcdef";
  const m = inbound("STATUS");
  const plain = { "content-type": "application/json" };
  expect((await request.post(`/api/wasl/webhook?key=wrong`, { data: m.body, headers: plain })).status()).toBe(401);
  expect((await request.post(`/api/wasl/webhook?key=${KEY}`, { data: m.body, headers: plain })).status()).toBe(200);
  await waitForSent((s) => (s.body.message ?? "").includes("All systems running") && s.body.to === `+${OWNER_NUMBER}`);

  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByTestId("webhook-url")).toContainText("/api/wasl/webhook?key=••••");
  await expect(page.getByTestId("webhook-url")).not.toContainText(KEY);
  const before = sent.length;
  await page.getByTestId("whatsapp-test").click();
  await expect.poll(() => sent.length).toBeGreaterThan(before);
  expect(sent[sent.length - 1].body.message ?? "").toContain("Test from Odysense HQ");
});

test("cron starts the day's scheduler once; run-now writes the brief", async ({ page, request }) => {
  expect((await request.get("/api/cron/daily")).status()).toBe(401);
  const auth = { authorization: "Bearer e2e-cron-secret-0123456789" };
  const first = await (await request.get("/api/cron/daily", { headers: auth })).json();
  expect(first.started).toBe(true);
  const second = await (await request.get("/api/cron/daily", { headers: auth })).json();
  expect(second.started).toBe(false);

  // With the 24h window closed (no recent owner WhatsApp message), the brief goes as the approved template.
  await sql(`delete from hq.messages where channel = 'whatsapp' and role = 'owner'`);
  await signIn(page);
  await page.goto("/settings");
  await page.getByTestId("run-morning_brief").click();
  await expect.poll(async () => (await sql(`select 1 from hq.reports where kind = 'morning_brief'`)).length, { timeout: 30_000 }).toBe(1);
  await page.goto("/reports");
  await expect(page.getByRole("link", { name: /Morning brief/ })).toBeVisible();
  const tpl = (await waitForSent((s) => s.body.template_name === "hq_morning_brief")).body as unknown as {
    components: { type: string; parameters: { text: string }[] }[];
  };
  const bodyParams = tpl.components.find((c) => c.type === "body")!.parameters.map((p) => p.text);
  expect(bodyParams).toHaveLength(5);
  expect(bodyParams[0]).toBe("Owner");
  const day = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  expect(tpl.components.find((c) => c.type === "button")!.parameters[0].text).toBe(`r-${day}`);
  await page.goto(`/go/r-${day}`);
  await expect(page.getByRole("heading", { name: /Morning brief/ })).toBeVisible();
});

test("prompt editor saves a version and rolls back", async ({ page }) => {
  // Start from the seeded prompt: drop edits left by earlier local runs.
  await sql(`delete from hq.agent_prompt_versions where agent_id = 'ceo' and created_by <> 'seed'`);
  await sql(
    `update hq.agent_prompt_versions set active = (version = (select max(version) from hq.agent_prompt_versions where agent_id = 'ceo' and created_by = 'seed')) where agent_id = 'ceo'`,
  );
  await signIn(page);
  await page.goto("/agents/ceo");
  const box = page.getByLabel("System prompt");
  const original = await box.inputValue();
  await box.fill(original + "\n\nAlways sign off with the word Cheers.");
  await page.getByPlaceholder("What changed (optional)").fill("e2e edit");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText(/e2e edit/)).toBeVisible();
  const [active] = await sql<{ system_prompt: string; created_by: string }>(`select system_prompt, created_by from hq.agent_prompt_versions where agent_id = 'ceo' and active`);
  expect(active.system_prompt).toContain("Cheers");
  // Roll back to the newest seeded version (listed first among the seeded ones).
  await page.locator("form", { hasText: "From agents/ceo/prompt.md" }).getByRole("button", { name: "Activate" }).first().click();
  await expect.poll(async () => (await sql<{ system_prompt: string }>(`select system_prompt from hq.agent_prompt_versions where agent_id = 'ceo' and active`))[0].system_prompt.includes("Cheers")).toBe(false);
});
