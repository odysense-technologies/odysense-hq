// Phase 5b: every page is reachable on a phone, and the retention job runs from Settings and keeps business records.
import { expect, test } from "@playwright/test";
import { resetOwner, signIn, sql } from "./helpers";

test.beforeAll(async () => {
  await resetOwner();
});

test("phone navigation reaches every section through More", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  for (const [label, path] of [["CRM", "/crm"], ["KPIs", "/kpis"], ["Projects", "/projects"], ["Settings", "/settings"]] as const) {
    await page.getByTestId("nav-more-mobile").click();
    await page.getByRole("menuitem", { name: label }).click();
    await page.waitForURL(`**${path}`);
    await page.waitForLoadState("networkidle");
  }
});

test("retention runs from Settings and keeps the audit log", async ({ page }) => {
  await sql(`insert into hq.agent_events (type, message, created_at) values ('e2e.old', 'old event', now() - interval '200 days')`);
  await sql(`delete from hq.audit_log where action = 'e2e.old_action'`);
  await sql(`insert into hq.audit_log (actor, action, created_at) values ('e2e', 'e2e.old_action', now() - interval '400 days')`);
  await signIn(page);
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("retention")).toContainText("Activity log");
  await page.getByTestId("run-retention").click();
  await expect(page.getByText(/Data retention: done/)).toBeVisible();
  expect(await sql(`select 1 from hq.agent_events where type = 'e2e.old'`)).toHaveLength(0);
  expect(await sql(`select 1 from hq.audit_log where action = 'e2e.old_action'`)).toHaveLength(1);
});
