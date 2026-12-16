// Login (magic link + TOTP) -> start the test agent -> STOP ALL -> resume.
// Needs a production build, a database and OWNER_EMAIL in .env.local, and no RESEND_API_KEY
// (the sign-in link is then written to .hq-dev-mailbox.json).
import { readFile, rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { currentStep, totpCodeAt } from "../../lib/auth/totp";

const OWNER = process.env.E2E_OWNER_EMAIL ?? "owner@example.com";
const MAILBOX = ".hq-dev-mailbox.json";

async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, params)).rows as T[];
  } finally {
    await c.end();
  }
}

/** A code from a time-step newer than `afterStep` (replay protection refuses reused steps). */
async function freshCode(secret: string, afterStep: number) {
  while (currentStep() <= afterStep) await new Promise((r) => setTimeout(r, 1000));
  return { code: totpCodeAt(secret), step: currentStep() };
}

test.beforeAll(async () => {
  // Fresh owner state: no user, no factor, system running.
  await sql(`delete from hq."user"`);
  await sql(`update hq.system_state set paused = false where id = 1`);
  await sql(`update hq.agents set paused = false`);
  await rm(MAILBOX, { force: true });
});

test("unauthenticated requests are refused", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  expect((await request.get("/api/chat")).status()).toBe(401);
  expect((await request.post("/api/control", { data: { action: "stop_all" } })).status()).toBe(401);
});

test("login -> TOTP -> test agent -> STOP ALL -> resume", async ({ page }) => {
  // 1. Magic link
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByRole("button", { name: /sign-in link/i }).click();
  await expect(page.getByTestId("login-sent")).toBeVisible();
  const { url } = JSON.parse(await readFile(MAILBOX, "utf8"));
  await page.goto(url);
  await expect(page).toHaveURL(/\/mfa$/);

  // Portal pages and APIs stay closed until TOTP.
  expect((await page.request.get("/api/chat")).status()).toBe(403);

  // 2. Enrol TOTP
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  let { code, step } = await freshCode(secret, 0);
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /team today/i })).toBeVisible();
  await expect(page.getByTestId("agent-cards").locator("a")).toHaveCount(6);
  await expect(page.getByTestId("live-indicator")).toHaveText(/Live/);

  // 3. Start the test agent and watch steps stream in.
  await page.getByTestId("run-test").click();
  await expect(page.getByTestId("log-rows")).toContainText("Tick 1 of 10", { timeout: 30_000 });

  // 4. STOP ALL
  await page.getByTestId("stop-all").click();
  await page.getByTestId("confirm-control").click();
  await expect(page.getByTestId("paused-banner")).toBeVisible();
  const stoppedAt = new Date();

  const [run] = await sql<{ id: string; status: string; step_count: number }>(
    `select id, status, step_count from hq.runs where trigger = 'test' order by created_at desc limit 1`,
  );
  expect(run.status).toBe("stopped");
  const stepsAtStop = run.step_count;

  // Wait longer than the agent's step interval (3 s): no new step may start.
  await page.waitForTimeout(8000);
  const later = await sql<{ n: number }>(`select count(*)::int as n from hq.run_steps where run_id = $1 and started_at > $2`, [run.id, stoppedAt]);
  expect(later[0].n).toBe(0);
  const [after] = await sql<{ step_count: number }>(`select step_count from hq.runs where id = $1`, [run.id]);
  expect(after.step_count).toBe(stepsAtStop);

  // New runs are refused while stopped.
  const refused = await page.request.post("/api/runs/dummy", { data: { steps: 1 }, headers: { origin: "http://localhost:3100" } });
  expect(refused.status()).toBe(409);

  // 5. Resume needs a fresh authenticator code.
  ({ code, step } = await freshCode(secret, step));
  await page.getByTestId("resume-all").click();
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByTestId("confirm-control").click();
  await expect(page.getByTestId("stop-all")).toBeVisible();
  await expect(page.getByTestId("paused-banner")).toHaveCount(0);

  const audit = await sql<{ action: string }>(`select action from hq.audit_log order by id`);
  expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["mfa.enrolled", "run.dummy_started", "control.stop_all", "control.resume_all"]));
});
