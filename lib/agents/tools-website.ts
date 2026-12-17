// Website Manager tools. It changes odysense.com only through pull requests that the owner approves in HQ; merging is done
// by lib/website/merge.ts after that approval. It must read the website's CLAUDE.md (its rulebook) before proposing a change.
import { randomBytes } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { createApproval } from "../approvals";
import { approvals, runSteps, websiteChanges } from "../db/schema";
import {
  branchSha,
  commitChecks,
  createBranch,
  createIssue,
  getPullRequest,
  listDir,
  openPullRequest,
  pullRequestFiles,
  putFile,
  readFile,
  repoInfo,
  websiteRepo,
} from "../github/client";
import { addedLines, arabicTwinFlag, scanText, type RuleFlag } from "../website/rules";
import type { PrPayload } from "../website/merge";
import { def, type ToolDef } from "./tool-def";

const MAX_FILE = 200_000;
// Never touched by the agent: verification and IndexNow key files, CI, dependencies.
const FORBIDDEN = [/^\.github\//, /^package(-lock)?\.json$/, /^public\/googled6e8611648213367\.html$/, /^public\/fef5c264e59917ec1437b4d43bce08f0\.txt$/, /^\.env/, /^vercel\.json$/];
const SITE = "https://odysense.com";

export const safePath = (p: string) => /^[\w./\-[\]()]+$/.test(p) && !p.includes("..") && !p.startsWith("/");

async function scanPullRequest(number: number) {
  const files = await pullRequestFiles(number);
  const flags: RuleFlag[] = files.flatMap((f) => scanText(f.filename, addedLines(f.patch)));
  const twin = arabicTwinFlag(files.map((f) => f.filename));
  if (twin) flags.push(twin);
  if (files.some((f) => f.filename === "next.config.ts")) flags.push({ rule: "Redirect or config change: approval-gated on the website", file: "next.config.ts", excerpt: "next.config.ts changed" });
  return { files: files.map((f) => f.filename), flags };
}

async function approvalFor(
  db: Parameters<ToolDef["execute"]>[0]["db"],
  x: { agentId: string; runId: string; pr: { number: number; html_url: string; title: string; head: { sha: string; ref: string } }; files: string[]; flags: RuleFlag[]; why: string },
) {
  // A newer commit replaces an older pending approval for the same PR.
  const old = await db.select().from(approvals).where(and(eq(approvals.kind, "pr_merge"), eq(approvals.status, "pending"), like(approvals.title, `%#${x.pr.number}:%`)));
  for (const o of old) {
    if ((o.payload as unknown as PrPayload).headSha !== x.pr.head.sha) {
      await db.update(approvals).set({ status: "rejected", reason: "Replaced: new commits on the pull request", decidedBy: "system", decidedVia: "github", decidedAt: new Date() }).where(eq(approvals.id, o.id));
    } else return o;
  }
  const payload: PrPayload = { repo: websiteRepo(), number: x.pr.number, url: x.pr.html_url, headSha: x.pr.head.sha, title: x.pr.title, branch: x.pr.head.ref, files: x.files };
  return createApproval(db, {
    kind: "pr_merge",
    title: `Website PR #${x.pr.number}: ${x.pr.title}`.slice(0, 200),
    summary: x.flags.length ? `Rule checks to review: ${x.flags.map((f) => `${f.rule} (${f.file})`).join("; ")}` : `${x.files.length} file(s) changed. Rule checks passed.`,
    why: x.why,
    risk: x.flags.length ? "high" : "medium",
    agentId: x.agentId,
    runId: x.runId,
    payload: payload as unknown as Record<string, unknown>,
  });
}

export const WEBSITE_TOOLS: ToolDef[] = [
  def({
    name: "read_site_rules",
    description: "Read the website's CLAUDE.md: the rulebook for every change (design system, Arabic twin, SEO rules, redirects, approval-gated topics). Read it first, every run.",
    input: z.object({}),
    execute: async () => {
      const f = await readFile("CLAUDE.md");
      return { rules: f.text.slice(0, 80_000) };
    },
  }),
  def({
    name: "list_site_files",
    description: "List files in a folder of the website repository (main branch).",
    input: z.object({ path: z.string().max(200).refine(safePath, "Bad path") }),
    execute: async (_c, i) => ({ files: await listDir(i.path) }),
  }),
  def({
    name: "read_site_file",
    description: "Read a file from the website repository (main branch, or a branch you created).",
    input: z.object({ path: z.string().min(1).max(200).refine(safePath, "Bad path"), ref: z.string().max(100).optional() }),
    execute: async (_c, i) => {
      const f = await readFile(i.path, i.ref);
      return { path: i.path, size: f.size, text: f.text.slice(0, 120_000), truncated: f.text.length > 120_000 };
    },
  }),
  def({
    name: "propose_content_change",
    description:
      "Change content on odysense.com: give the complete new contents of each file. HQ creates a branch, commits, opens a pull request, checks the site's " +
      "hard rules and asks the owner to approve. Nothing goes live until the owner approves and HQ merges. For code changes use request_code_change.",
    input: z.object({
      title: z.string().min(5).max(100).describe("PR title, e.g. 'Blog: Shopify development in Qatar (EN + AR)'"),
      summary: z.string().min(20).max(4000).describe("What changed and why, for the owner"),
      files: z.array(z.object({ path: z.string().min(1).max(200).refine(safePath, "Bad path"), content: z.string().max(MAX_FILE) })).min(1).max(10),
    }),
    execute: async ({ db, agentId, runId }, i) => {
      const [read] = await db.select({ id: runSteps.id }).from(runSteps).where(and(eq(runSteps.runId, runId), eq(runSteps.name, "tool:read_site_rules"), eq(runSteps.status, "completed")));
      if (!read) return { error: "Read the site rules first (read_site_rules), then propose the change" };
      const bad = i.files.find((f) => FORBIDDEN.some((re) => re.test(f.path)));
      if (bad) return { error: `${bad.path} can't be changed by the Website Manager` };
      const info = await repoInfo();
      const base = info.default_branch;
      const slug = i.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "change";
      const branch = `hq/${slug}-${randomBytes(3).toString("hex")}`;
      await createBranch(branch, await branchSha(base));
      for (const f of i.files) await putFile(f.path, f.content, `${i.title}: ${f.path}`, branch);
      const pr = await openPullRequest({
        head: branch,
        base,
        title: i.title,
        body: `${i.summary}\n\n---\nOpened by Odysense HQ (Website Manager). Merged only through HQ after the owner's approval.`,
      });
      const scan = await scanPullRequest(pr.number);
      await db.insert(websiteChanges).values({ kind: "pr", number: pr.number, url: pr.html_url, title: pr.title, branch, headSha: pr.head.sha, flags: scan.flags }).onConflictDoNothing();
      const a = await approvalFor(db, { agentId, runId, pr, files: scan.files, flags: scan.flags, why: i.summary });
      await db.update(websiteChanges).set({ approvalId: a.id }).where(and(eq(websiteChanges.kind, "pr"), eq(websiteChanges.number, pr.number)));
      return { pull_request: pr.html_url, number: pr.number, approval: a.code, rule_flags: scan.flags };
    },
  }),
  def({
    name: "request_code_change",
    description:
      "Ask for a code change on the website (components, layout, features): opens a GitHub issue with your spec that tags @claude, so the Claude Code " +
      "GitHub Action implements it and opens a pull request. Later, use check_pull_request on that PR to review it and send it for approval.",
    input: z.object({ title: z.string().min(5).max(100), spec: z.string().min(50).max(12_000).describe("Precise spec: what, where, acceptance criteria, what not to touch") }),
    execute: async ({ db }, i) => {
      const issue = await createIssue(
        i.title,
        `${i.spec}\n\n---\n@claude please implement this. Follow CLAUDE.md (design system, Arabic twin, SEO and approval rules). ` +
          `Open a pull request and don't merge it: the owner approves and merges from Odysense HQ.`,
      );
      await db.insert(websiteChanges).values({ kind: "issue", number: issue.number, url: issue.html_url, title: i.title }).onConflictDoNothing();
      return { issue: issue.html_url, number: issue.number };
    },
  }),
  def({
    name: "check_pull_request",
    description:
      "Review a website pull request: changed files, rule checks, CI and Vercel preview status (with the preview URL). If it's ready, it's sent to the " +
      "owner for approval (a new commit replaces an older approval).",
    input: z.object({ number: z.number().int().min(1), why: z.string().min(5).max(1000).describe("For the owner: what this PR does and whether it matches the spec") }),
    execute: async ({ db, agentId, runId }, i) => {
      const pr = await getPullRequest(i.number);
      if (pr.state !== "open") return { state: pr.state, merged: pr.merged };
      // Only branches in the website repository itself (HQ's or Claude Code's), never a fork from outside.
      if (pr.head.repo?.full_name?.toLowerCase() !== websiteRepo().toLowerCase()) return { error: "This pull request comes from outside the website repository; HQ only handles its own branches" };
      const [scan, checks] = await Promise.all([scanPullRequest(pr.number), commitChecks(pr.head.sha)]);
      await db
        .insert(websiteChanges)
        .values({ kind: "pr", number: pr.number, url: pr.html_url, title: pr.title, branch: pr.head.ref, headSha: pr.head.sha, flags: scan.flags })
        .onConflictDoUpdate({ target: [websiteChanges.kind, websiteChanges.number], set: { headSha: pr.head.sha, flags: scan.flags, title: pr.title } });
      const a = await approvalFor(db, { agentId, runId, pr, files: scan.files, flags: scan.flags, why: i.why });
      return { number: pr.number, head: pr.head.sha.slice(0, 7), files: scan.files, rule_flags: scan.flags, checks: checks.checks, preview: checks.previewUrl, vercel: checks.vercelState, approval: a.code };
    },
  }),
  def({
    name: "site_health_check",
    description: "Check that odysense.com's key pages, the Arabic home page, sitemap.xml and robots.txt answer, how fast, and that a sample of sitemap URLs isn't broken.",
    input: z.object({ sample: z.number().int().min(0).max(40).optional() }),
    execute: async (_c, i) => {
      const probe = async (url: string) => {
        const t = Date.now();
        try {
          const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
          return { url, status: r.status, ms: Date.now() - t };
        } catch (e) {
          return { url, status: 0, ms: Date.now() - t, error: String(e).slice(0, 100) };
        }
      };
      const key = await Promise.all(["/", "/ar/", "/contact/", "/ecommerce-development-company-qatar/", "/sitemap.xml", "/robots.txt", "/llms.txt"].map((p) => probe(SITE + p)));
      let sampled: Awaited<ReturnType<typeof probe>>[] = [];
      try {
        const xml = await (await fetch(`${SITE}/sitemap.xml`, { signal: AbortSignal.timeout(15_000) })).text();
        const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
        const pick = urls.sort(() => Math.random() - 0.5).slice(0, i.sample ?? 20);
        sampled = await Promise.all(pick.map(probe));
      } catch {}
      const broken = sampled.filter((s) => s.status !== 200);
      return { key, sampled: sampled.length, broken };
    },
  }),
];
