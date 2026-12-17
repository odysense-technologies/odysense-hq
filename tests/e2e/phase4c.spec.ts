// Phase 4c: the owner imports a Sellbird CSV, works a Sales call list, and records an opt-out.
import { expect, test } from "@playwright/test";
import { resetOwner, signIn, sql } from "./helpers";

test.beforeAll(async () => {
  await resetOwner();
  for (const t of ["call_list_items", "call_lists", "activities", "contacts", "companies", "suppression_list"]) await sql(`delete from hq.${t}`);
});

test("CRM: import, call list outcome, opt-out", async ({ page }) => {
  await signIn(page);
  await page.goto("/crm");
  await page.waitForLoadState("networkidle"); // the import form is a client component: let it hydrate first
  await page.getByTestId("csv-file").setInputFiles({
    name: "sellbird-companies.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("business_name,website,city,phone,signals\nGulf Bites,gulfbites.qa,Doha,4444 1234,NO_WEBSITE;RUNNING_META_ADS\nDoha Dental,dohadental.qa,Doha,4400 1122,NO_ONLINE_BOOKING\n"),
  });
  await page.getByTestId("csv-import").click();
  await expect(page.getByText(/2 rows: 2 new companies/)).toBeVisible();
  await expect(page.getByTestId("companies")).toContainText("Gulf Bites");

  // A call list as Sales would make it.
  const [c] = await sql<{ id: string }>(`select id from hq.companies where domain = 'gulfbites.qa'`);
  const [l] = await sql<{ id: string }>(`insert into hq.call_lists (title, agent_id) values ('Week 51: restaurants', 'sales') returning id`);
  await sql(`insert into hq.call_list_items (list_id, company_id, channel, talking_points) values ($1, $2, 'phone', 'Running Meta ads with no website: offer a fast site, proof Eleganza.')`, [l.id, c.id]);

  await page.reload();
  await page.getByRole("link", { name: /Week 51: restaurants/ }).click();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("call-item")).toContainText("+97444441234");
  await page.getByLabel("Outcome").selectOption("meeting");
  await page.getByPlaceholder("Note (optional)").fill("Tuesday 10:00 at their Lusail branch");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  await expect.poll(async () => (await sql<{ stage: string }>(`select stage from hq.companies where id = $1`, [c.id]))[0].stage).toBe("meeting");

  await page.goto(`/crm/${c.id}`);
  await expect(page.getByTestId("history")).toContainText("Tuesday 10:00");

  await page.goto("/crm/opt-outs");
  await page.waitForLoadState("networkidle");
  await page.getByPlaceholder("Address, number or domain").fill("Someone@Example.org");
  await page.getByPlaceholder("Reason").fill("Asked on the phone");
  await page.getByRole("button", { name: "Add opt-out" }).click();
  await expect(page.getByTestId("opt-outs")).toContainText("someone@example.org");
});
