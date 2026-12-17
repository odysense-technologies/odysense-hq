// Delivery & PM core: QA checklist templates, deadline alerts (7d / 3d / 1d / overdue) and GitHub activity for a project's
// linked repositories. Alerts are deterministic (no model call).
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "../db";
import { milestones, projects, type QaItem } from "../db/schema";
import { gh } from "../github/client";

export const PROJECT_STATUSES = ["planning", "active", "on_hold", "done", "cancelled"] as const;
export const REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/** The standard release checklist. Bilingual/RTL and e-commerce checks are added when they apply. */
export function qaTemplate(opts: { kind: "website" | "ecommerce" | "app" | "software"; bilingual: boolean }): QaItem[] {
  const c = (area: string, check: string): QaItem => ({ area, check, status: "pending", note: null });
  const items: QaItem[] = [
    c("Functional", "Every page and screen in scope loads without errors"),
    c("Functional", "Forms submit, validate and deliver (email / database) end to end"),
    c("Functional", "Links, navigation and redirects work; no 404s"),
    c("Responsive", "Phone (375px), tablet and desktop layouts; no horizontal scroll"),
    c("Cross-browser", "Latest Chrome, Safari (incl. iOS), Edge and Firefox"),
    c("Performance", "Mobile PageSpeed / Lighthouse checked; images compressed; no blocking scripts"),
    c("Accessibility", "Alt text, colour contrast, keyboard navigation, form labels"),
    c("SEO", "Titles, descriptions, canonical, sitemap and robots; analytics firing"),
    c("Content", "Client-approved copy and images; no placeholder text; spelling checked"),
    c("Security", "HTTPS, no secrets in client code, admin accounts and backups in place"),
  ];
  if (opts.kind === "ecommerce")
    items.push(
      c("E-commerce", "Test orders with each payment method (incl. cash on delivery) and refunds"),
      c("E-commerce", "Shipping rates, taxes/VAT, stock and order emails"),
      c("E-commerce", "Checkout on mobile end to end"),
    );
  if (opts.kind === "app") items.push(c("App", "Install, login and core flows on real iOS and Android devices"), c("App", "Store listing, screenshots and privacy details ready"));
  if (opts.bilingual)
    items.push(
      c("Bilingual / RTL", "Arabic pages mirror correctly (RTL layout, icons and arrows flipped)"),
      c("Bilingual / RTL", "Language switch keeps the page; hreflang set; Arabic font and line height"),
      c("Bilingual / RTL", "Every English string has its Arabic version (no mixed-language screens)"),
    );
  return items;
}

const DAY = 86400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** Thresholds a milestone has newly crossed: the tightest one only, so a late-added milestone doesn't send three alerts. */
export function alertFor(today: string, due: string, sent: string[]): "7d" | "3d" | "1d" | "overdue" | null {
  const left = daysBetween(today, due);
  const level = left < 0 ? "overdue" : left <= 1 ? "1d" : left <= 3 ? "3d" : left <= 7 ? "7d" : null;
  return level && !sent.includes(level) ? level : null;
}

/** Milestones that need an alert today; marks them so each threshold is sent once. */
export async function collectDeadlineAlerts(db: Db, today: string) {
  const rows = await db
    .select({ m: milestones, p: { id: projects.id, name: projects.name, clientName: projects.clientName } })
    .from(milestones)
    .innerJoin(projects, eq(projects.id, milestones.projectId))
    .where(and(ne(milestones.status, "done"), inArray(projects.status, ["active", "planning"])))
    .orderBy(asc(milestones.dueDate));
  const out: { project: string; client: string; milestone: string; due: string; level: string; daysLeft: number }[] = [];
  for (const { m, p } of rows) {
    if (!m.dueDate) continue;
    const level = alertFor(today, m.dueDate, m.alertsSent);
    if (!level) continue;
    // Crossing a tighter threshold also covers the looser ones.
    const order = ["7d", "3d", "1d", "overdue"];
    const covered = order.slice(0, order.indexOf(level) + 1);
    await db
      .update(milestones)
      .set({ alertsSent: [...new Set([...m.alertsSent, ...covered])] })
      .where(eq(milestones.id, m.id));
    out.push({ project: p.name, client: p.clientName, milestone: m.title, due: m.dueDate, level, daysLeft: daysBetween(today, m.dueDate) });
  }
  return out;
}

export function deadlineText(alerts: Awaited<ReturnType<typeof collectDeadlineAlerts>>) {
  if (!alerts.length) return null;
  const line = (a: (typeof alerts)[number]) =>
    `• ${a.project} (${a.client}): ${a.milestone}, ${a.level === "overdue" ? `overdue since ${a.due}` : `due ${a.due} (${a.daysLeft === 0 ? "today" : `${a.daysLeft} day${a.daysLeft === 1 ? "" : "s"}`})`}`;
  return [`Deadlines (${alerts.length}):`, ...alerts.map(line), "Details: https://hq.odysense.com/projects"].join("\n");
}

/** Commits, pull requests and issues on a linked repository since a date. Needs GITHUB_TOKEN access to that repository. */
export async function repoActivity(repo: string, sinceIso: string) {
  if (!REPO_RE.test(repo)) throw new Error(`Bad repository name: ${repo}`);
  const [commits, pulls, issues] = await Promise.all([
    gh<{ sha: string; commit: { message: string; author: { name: string; date: string } } }[]>("GET", `/repos/${repo}/commits?since=${encodeURIComponent(sinceIso)}&per_page=30`),
    gh<{ number: number; title: string; state: string; merged_at: string | null; updated_at: string }[]>("GET", `/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=20`),
    gh<{ number: number; title: string; state: string; updated_at: string; pull_request?: unknown }[]>("GET", `/repos/${repo}/issues?state=all&since=${encodeURIComponent(sinceIso)}&per_page=30`),
  ]);
  return {
    repo,
    commits: commits.map((c) => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split("\n")[0].slice(0, 120), author: c.commit.author.name, date: c.commit.author.date })),
    pull_requests: pulls.filter((p) => p.updated_at >= sinceIso).map((p) => ({ number: p.number, title: p.title, state: p.merged_at ? "merged" : p.state })),
    issues: issues.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, state: i.state })),
  };
}
