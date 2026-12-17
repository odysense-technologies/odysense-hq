// Phase 4d: the owner adds a project and a paid milestone, and decides a change request the Delivery agent logged.
import { expect, test } from "@playwright/test";
import { resetOwner, signIn, sql } from "./helpers";

test.beforeAll(async () => {
  await resetOwner();
  await sql(`delete from hq.projects`);
});

test("Projects: add, milestone, change request", async ({ page }) => {
  await signIn(page);
  await page.goto("/projects");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("projects")).toContainText("No projects yet");
  await page.getByLabel("Project", { exact: true }).fill("Layla Abayas online store");
  await page.getByLabel("Client", { exact: true }).fill("Layla Abayas");
  await page.getByLabel("Client email (for status updates)").fill("layla@example.org");
  await page.getByLabel("Due").fill("2027-01-31");
  await page.getByLabel("GitHub repositories (owner/name, comma-separated)").fill("acme/store");
  await page.getByTestId("save-project").click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Layla Abayas online store" })).toBeVisible();

  await page.getByPlaceholder("Milestone").fill("Design sign-off");
  await page.getByPlaceholder("Payment (QAR)").fill("4000");
  await page.getByRole("button", { name: "Add milestone" }).click();
  await expect(page.getByTestId("milestones")).toContainText("QAR 4,000 unpaid");
  await page.getByRole("button", { name: "Mark paid" }).click();
  await expect(page.getByTestId("milestones")).toContainText("QAR 4,000 paid");

  // A change request as the Delivery agent logs it.
  const [p] = await sql<{ id: string; repos: string[]; client_email: string }>(`select id, repos, client_email from hq.projects`);
  expect(p).toMatchObject({ repos: ["acme/store"], client_email: "layla@example.org" });
  await sql(`insert into hq.change_requests (project_id, title, detail, impact) values ($1, 'Gift wrapping', 'Paid gift wrapping at checkout', 'About 2 days')`, [p.id]);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText(/R1.*Gift wrapping/)).toBeVisible();
});
