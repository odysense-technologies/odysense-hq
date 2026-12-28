// Phase 5a: KPIs counted from records, owner targets, the cost dashboard and a run's timeline.
import { expect, test } from "@playwright/test";
import { resetOwner, signIn, sql } from "./helpers";

test.beforeAll(async () => {
  await resetOwner();
  await sql(`delete from hq.kpi_targets`);
  await sql(`delete from hq.call_list_items`);
  await sql(`delete from hq.call_lists`);
  await sql(`delete from hq.companies`);
  const [c] = await sql<{ id: string }>(`insert into hq.companies (name, name_key, source) values ('Gulf Bites', 'gulf bites|doha', 'sellbird') returning id`);
  const [l] = await sql<{ id: string }>(`insert into hq.call_lists (title) values ('Week 52') returning id`);
  await sql(`insert into hq.call_list_items (list_id, company_id, channel, talking_points, outcome, outcome_at) values ($1, $2, 'phone', 'Offer a QFlow demo with proof.', 'meeting', now())`, [l.id, c.id]);
  await sql(`delete from hq.usage_costs where run_id in (select id from hq.runs where trigger = 'e2e-cost')`);
  await sql(`delete from hq.runs where trigger = 'e2e-cost'`);
  const [r] = await sql<{ id: string }>(`insert into hq.runs (agent_id, trigger, status, cost_usd, step_count) values ('bd', 'e2e-cost', 'completed', 0.25, 2) returning id`);
  await sql(`insert into hq.run_steps (run_id, seq, name, status, finished_at) values ($1, 1, 'model', 'completed', now()), ($1, 2, 'tool:draft_email', 'completed', now())`, [r.id]);
  await sql(`insert into hq.usage_costs (agent_id, run_id, model, input_tokens, output_tokens, cost_usd) values ('bd', $1, 'claude-opus-5-5', 12000, 800, 0.25)`, [r.id]);
});

test("KPIs, targets, cost dashboard and run timeline", async ({ page }) => {
  await signIn(page);
  await page.goto("/kpis");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("kpi-sales.meetings_booked")).toHaveText("1");
  await page.getByLabel("Target for Meetings booked from call lists").fill("3");
  await page.getByLabel("Target for Meetings booked from call lists").press("Enter");
  await expect(page.getByTestId("kpis-sales")).toContainText("off target");
  expect((await sql<{ target: string }>(`select target from hq.kpi_targets where key = 'sales.meetings_booked'`))[0].target).toBe("3.00");

  await page.goto("/");
  await expect(page.getByTestId("agent-cards")).toContainText("Calls, visits and meetings logged");

  await page.goto("/budget");
  await expect(page.getByTestId("spend-chart")).toContainText("Business Development: USD");
  await expect(page.getByTestId("costly-runs")).toContainText("USD 0.25 · 2 steps");
  await page.getByTestId("costly-runs").getByRole("link", { name: /e2e-cost/ }).click();
  await expect(page.getByTestId("run-steps")).toContainText("tool:draft_email");
});
