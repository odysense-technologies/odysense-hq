import { readFile, rm } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { Client } from "pg";
import { currentStep, totpCodeAt } from "../../lib/auth/totp";

export const OWNER = process.env.E2E_OWNER_EMAIL ?? "owner@example.com";
const MAILBOX = ".hq-dev-mailbox.json";

export async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(q, params)).rows as T[];
  } finally {
    await c.end();
  }
}

/** A code from a time-step newer than `afterStep` (replay protection refuses reused steps). */
export async function freshCode(secret: string, afterStep: number) {
  while (currentStep() <= afterStep) await new Promise((r) => setTimeout(r, 1000));
  return { code: totpCodeAt(secret), step: currentStep() };
}

export async function resetOwner() {
  enrolled = null;
  await sql(`delete from hq.rate_limit`);
  await sql(`delete from hq."user"`);
  await sql(`update hq.system_state set paused = false where id = 1`);
  await sql(`update hq.agents set paused = false`);
  await rm(MAILBOX, { force: true });
}

let enrolled: { secret: string; step: number } | null = null;

/** Magic link, then the authenticator: enrols on first sign-in, enters a fresh code afterwards. */
export async function signIn(page: Page) {
  await rm(MAILBOX, { force: true });
  // The magic-link limit (5 per 5 minutes) is real; tests sign in more often than that.
  await sql(`delete from hq.rate_limit`);
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER);
  await page.getByRole("button", { name: /sign-in link/i }).click();
  await expect(page.getByTestId("login-sent")).toBeVisible();
  const { url } = JSON.parse(await readFile(MAILBOX, "utf8"));
  await page.goto(url);
  await expect(page).toHaveURL(/\/mfa$/);
  const setup = page.getByTestId("totp-secret");
  const prompt = page.getByText("Enter the 6-digit code from your authenticator app.");
  await expect(setup.or(prompt)).toBeVisible();
  let secret: string;
  if (await setup.isVisible()) secret = (await setup.textContent())!.trim();
  else if (enrolled) secret = enrolled.secret;
  else throw new Error("Owner is enrolled but this test run doesn't know the secret; call resetOwner() first");
  const { code, step } = await freshCode(secret, enrolled?.secret === secret ? enrolled.step : 0);
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("agent-cards")).toBeVisible();
  enrolled = { secret, step };
  return enrolled;
}
