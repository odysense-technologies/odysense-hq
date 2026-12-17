// Phase 4b: a website change waits for the owner in HQ; with GitHub unreachable the merge fails safely and can be retried.
import { expect, test } from "@playwright/test";
import { hashPayload } from "../../lib/approvals/hash";
import { resetOwner, signIn, sql } from "./helpers";

const payload = {
  repo: "odysense-technologies/odysense-website",
  number: 77,
  url: "https://github.com/odysense-technologies/odysense-website/pull/77",
  headSha: "abc1234def5678",
  title: "Blog: Shopify development in Qatar",
  branch: "hq/blog-shopify-1a2b3c",
  files: ["lib/blog.ts", "lib/ar/blog.ts"],
};

test.beforeAll(async () => {
  await resetOwner();
  for (const t of ["approvals", "website_changes"]) await sql(`delete from hq.${t}`);
  const [a] = await sql<{ id: string }>(
    `insert into hq.approvals (code, kind, title, summary, risk, agent_id, payload, payload_hash, expires_at)
     values ('W4B7', 'pr_merge', 'Website PR #77: Blog: Shopify development in Qatar', '2 file(s) changed. Rule checks passed.', 'medium', 'website', $1::jsonb, $2, now() + interval '3 days')
     returning id`,
    [JSON.stringify(payload), hashPayload("pr_merge", payload)],
  );
  await sql(
    `insert into hq.website_changes (kind, number, url, title, branch, head_sha, approval_id) values ('pr', 77, $1, $2, $3, $4, $5)`,
    [payload.url, payload.title, payload.branch, payload.headSha, a.id],
  );
});

test("a website change is reviewed and merged only from HQ", async ({ page }) => {
  await signIn(page);
  await page.goto("/website");
  await expect(page.getByTestId("website-changes")).toContainText("Blog: Shopify development in Qatar");
  await page.getByRole("link", { name: "review" }).click();

  await expect(page.getByTestId("pr-preview")).toContainText("lib/ar/blog.ts");
  await expect(page.getByTestId("pr-preview")).toContainText("abc1234");
  await page.getByTestId("merge-pr").click();
  // No GitHub token in this environment: the merge is refused, nothing is marked merged, and it can be retried.
  await expect(page.getByText(/GITHUB_TOKEN/)).toBeVisible();
  await expect(page.getByTestId("approval-status")).toHaveText("approved");
  await expect(page.getByRole("button", { name: /Retry merge/ })).toBeVisible();
  expect((await sql(`select status from hq.approvals where code = 'W4B7'`))[0]).toMatchObject({ status: "approved" });

  await page.goto("/settings");
  await page.getByTestId("check-github").click();
  await expect(page.getByText(/GITHUB_TOKEN isn't set/)).toBeVisible();
});
