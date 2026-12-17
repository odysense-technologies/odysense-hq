import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { approve, byId } from "@/lib/approvals";
import { hashPayload } from "@/lib/approvals/hash";
import { toolStep } from "@/lib/agents/loop";
import { setGitHubFetch } from "@/lib/github/client";
import { mergeWebsitePR } from "@/lib/website/merge";
import { arabicTwinFlag, addedLines, scanText } from "@/lib/website/rules";
import { executeCommand } from "@/lib/wasl/commands";
import { testDb } from "./helpers";

let db: Db;
const owner = { actor: "owner@example.com" };
const REPO = "/repos/odysense-technologies/odysense-website";

// A small stand-in for the GitHub REST API: one repository, its branches, files, pull requests and issues.
const gh = {
  files: new Map<string, string>([["main:CLAUDE.md", "# Odysense.com rules\nNever mention CBQ."], ["main:lib/blog.ts", "export const posts = [];\n"]]),
  branches: new Map<string, string>([["main", "base0000"]]),
  prs: new Map<number, { number: number; head: { sha: string; ref: string; repo: { full_name: string } }; title: string; state: string; merged: boolean; files: string[] }>(),
  merges: [] as { n: number; sha: string }[],
  issues: [] as { title: string; body: string }[],
  n: 40,
  commit: 0,
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

async function fakeGitHub(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(String(input));
  const path = decodeURIComponent(url.pathname);
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  if (path === REPO) return json({ default_branch: "main", private: false, permissions: { push: true } });
  if (path.startsWith(`${REPO}/git/ref/heads/`)) {
    const sha = gh.branches.get(path.slice(`${REPO}/git/ref/heads/`.length));
    return sha ? json({ object: { sha } }) : json({ message: "Not Found" }, 404);
  }
  if (path === `${REPO}/git/refs` && method === "POST") {
    gh.branches.set(body.ref.replace("refs/heads/", ""), body.sha);
    return json({}, 201);
  }
  if (path.startsWith(`${REPO}/contents/`)) {
    const file = path.slice(`${REPO}/contents/`.length);
    if (method === "PUT") {
      gh.files.set(`${body.branch}:${file}`, Buffer.from(body.content, "base64").toString("utf8"));
      const sha = `c${++gh.commit}`.padEnd(8, "0");
      gh.branches.set(body.branch, sha);
      return json({ commit: { sha } }, 201);
    }
    const text = gh.files.get(`${url.searchParams.get("ref") ?? "main"}:${file}`);
    return text === undefined ? json({ message: "Not Found" }, 404) : json({ type: "file", content: Buffer.from(text).toString("base64"), sha: "s", size: text.length });
  }
  if (path === `${REPO}/pulls` && method === "POST") {
    const number = ++gh.n;
    const files = [...gh.files.keys()].filter((k) => k.startsWith(`${body.head}:`)).map((k) => k.slice(body.head.length + 1));
    const pr = { number, head: { sha: gh.branches.get(body.head)!, ref: body.head, repo: { full_name: "odysense-technologies/odysense-website" } }, title: body.title, state: "open", merged: false, files };
    gh.prs.set(number, pr);
    return json({ ...pr, html_url: `https://github.com/x/pull/${number}` }, 201);
  }
  const m = path.match(new RegExp(`^${REPO}/pulls/(\\d+)(/files|/merge)?$`));
  if (m) {
    const pr = gh.prs.get(Number(m[1]));
    if (!pr) return json({ message: "Not Found" }, 404);
    if (m[2] === "/files") return json(pr.files.map((f) => ({ filename: f, status: "modified", additions: 1, deletions: 0, patch: `+${gh.files.get(`${pr.head.ref}:${f}`) ?? ""}` })));
    if (m[2] === "/merge") {
      if (body.sha !== pr.head.sha) return json({ message: "Head branch was modified. Review and try the merge again." }, 409);
      gh.merges.push({ n: pr.number, sha: body.sha });
      pr.merged = true;
      pr.state = "closed";
      return json({ merged: true, sha: "merge111", message: "Pull Request successfully merged" });
    }
    return json({ ...pr, html_url: `https://github.com/x/pull/${pr.number}`, mergeable: true });
  }
  if (path.match(/\/commits\/[^/]+\/check-runs$/)) return json({ check_runs: [{ name: "build", status: "completed", conclusion: "success" }] });
  if (path.match(/\/commits\/[^/]+\/statuses$/)) return json([{ context: "Vercel", state: "success", target_url: "https://preview.example.vercel.app" }]);
  if (path === `${REPO}/issues` && method === "POST") {
    gh.issues.push(body);
    return json({ number: ++gh.n, html_url: `https://github.com/x/issues/${gh.n}` }, 201);
  }
  return json({ message: `unhandled ${method} ${path}` }, 500);
}

beforeAll(async () => {
  process.env.GITHUB_TOKEN = "test-token";
  setGitHubFetch(fakeGitHub as typeof fetch);
  db = await testDb();
});
afterAll(() => setGitHubFetch(null));

async function run() {
  const [r] = await db.insert(schema.runs).values({ agentId: "website", trigger: "test", status: "running" }).returning();
  return r.id;
}
const tool = (runId: string, name: string, input: unknown) => toolStep(db, { agentId: "website", runId, call: { toolCallId: "c", toolName: name, input } });
type Out<T> = { ok: boolean; output: T };

async function propose(content = "export const posts = [{ slug: 'shopify-qatar' }];\n", files?: { path: string; content: string }[]) {
  const runId = await run();
  await tool(runId, "read_site_rules", {});
  const r = (await tool(runId, "propose_content_change", {
    title: "Blog: Shopify development in Qatar",
    summary: "Adds the Shopify article in English and Arabic, as planned by Marketing.",
    files: files ?? [
      { path: "lib/blog.ts", content },
      { path: "lib/ar/blog.ts", content: "export const ar = {};\n" },
    ],
  })) as Out<{ number: number; approval: string; rule_flags: unknown[] }>;
  return r.output;
}

describe("website rules", () => {
  it("flags banned claims in added lines only", () => {
    expect(scanText("lib/x.ts", "Trusted by CBQ since 2013")).toEqual(
      expect.arrayContaining([expect.objectContaining({ file: "lib/x.ts" })]),
    );
    expect(scanText("lib/x.ts", "Website design from QAR 2,000")).toEqual([]);
    expect(addedLines("@@\n+new line\n-old CBQ line\n context")).toBe("new line");
    expect(arabicTwinFlag(["lib/blog.ts"])).not.toBeNull();
    expect(arabicTwinFlag(["lib/blog.ts", "lib/ar/blog.ts"])).toBeNull();
  });
});

describe("Website Manager", () => {
  it("must read the site rules before proposing a change", async () => {
    const runId = await run();
    const r = (await tool(runId, "propose_content_change", {
      title: "Blog: something new",
      summary: "A change proposed without reading the rules first.",
      files: [{ path: "lib/blog.ts", content: "x" }],
    })) as Out<{ error?: string }>;
    expect(r.output.error).toMatch(/Read the site rules first/);
    expect(gh.prs.size).toBe(0);
  });

  it("can't touch the verification file, CI or dependencies", async () => {
    const runId = await run();
    await tool(runId, "read_site_rules", {});
    for (const path of ["public/googled6e8611648213367.html", ".github/workflows/x.yml", "package.json", "../etc/passwd", "/abs.ts"]) {
      const r = (await tool(runId, "propose_content_change", { title: "Sneaky change", summary: "Trying to edit a protected file here.", files: [{ path, content: "x" }] })) as Out<{ error?: string }> & {
        error?: string;
      };
      expect(!r.ok || Boolean(r.output?.error)).toBe(true);
    }
    expect(gh.prs.size).toBe(0);
    expect([...gh.files.keys()].some((k) => k.includes("googled6e") || k.includes(".github") || k.endsWith("package.json"))).toBe(false);
  });

  it("opens a pull request and waits for the owner; WhatsApp can't approve a merge", async () => {
    const out = await propose();
    expect(out.number).toBeGreaterThan(0);
    expect(out.rule_flags).toEqual([]);
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, out.approval));
    expect(a).toMatchObject({ kind: "pr_merge", status: "pending", risk: "medium" });
    expect(gh.merges).toHaveLength(0);

    expect(await executeCommand(db, { cmd: "approve", code: a.code })).toMatch(/website change/);
    expect(await approve(db, owner, a.id, "whatsapp", null)).toMatchObject({ ok: false });
    expect((await byId(db, a.id))?.status).toBe("pending");
    expect(await mergeWebsitePR(db, a.id, owner)).toMatchObject({ ok: false, code: "not_approved" });

    expect(await approve(db, owner, a.id, "portal", a.payloadHash)).toMatchObject({ ok: true });
    const [m1, m2] = await Promise.all([mergeWebsitePR(db, a.id, owner), mergeWebsitePR(db, a.id, owner)]);
    expect([m1, m2].filter((m) => m.ok && !("alreadyMerged" in m && m.alreadyMerged))).toHaveLength(1);
    expect(gh.merges).toEqual([{ n: out.number, sha: gh.prs.get(out.number)!.head.sha }]);
    expect((await byId(db, a.id))?.status).toBe("sent");
    const [c] = await db.select().from(schema.websiteChanges).where(eq(schema.websiteChanges.number, out.number));
    expect(c.status).toBe("merged");
    expect(await mergeWebsitePR(db, a.id, owner)).toMatchObject({ ok: true, alreadyMerged: true });
    expect(gh.merges).toHaveLength(1);
  });

  it("refuses to merge if commits were pushed after approval, or if the record was altered", async () => {
    const out = await propose("export const posts = [{ slug: 'b' }];\n");
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, out.approval));
    await approve(db, owner, a.id, "portal", a.payloadHash);
    gh.prs.get(out.number)!.head.sha = "pushed99"; // someone pushed after the owner looked
    expect(await mergeWebsitePR(db, a.id, owner)).toMatchObject({ ok: false, code: "head_moved" });
    expect(gh.merges.some((m) => m.n === out.number)).toBe(false);

    const out2 = await propose("export const posts = [{ slug: 'c' }];\n");
    const [b] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, out2.approval));
    await approve(db, owner, b.id, "portal", b.payloadHash);
    await db
      .update(schema.approvals)
      .set({ payload: { ...(b.payload as object), number: out.number } })
      .where(eq(schema.approvals.id, b.id));
    expect(await mergeWebsitePR(db, b.id, owner)).toMatchObject({ ok: false, code: "hash_mismatch" });
    expect(gh.merges.some((m) => m.n === out2.number || m.n === out.number)).toBe(false);
  });

  it("an approval only covers what the owner saw", async () => {
    const out = await propose("export const posts = [{ slug: 'd' }];\n");
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, out.approval));
    expect(await approve(db, owner, a.id, "portal", hashPayload("pr_merge", { ...(a.payload as object), headSha: "other" }))).toMatchObject({ ok: false });
  });

  it("flags rule breaks as high risk and replaces the approval when the PR gets new commits", async () => {
    const out = await propose("export const posts = [{ title: 'Odysense, serving Qatar since 2013' }];\n");
    expect(out.rule_flags.length).toBeGreaterThan(0);
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, out.approval));
    expect(a.risk).toBe("high");

    gh.prs.get(out.number)!.head.sha = "fixed777";
    const runId = await run();
    const r = (await tool(runId, "check_pull_request", { number: out.number, why: "Fixed the founding-year wording" })) as Out<{ approval: string; preview: string }>;
    expect(r.output.preview).toBe("https://preview.example.vercel.app");
    expect(r.output.approval).not.toBe(a.code);
    expect((await byId(db, a.id))?.status).toBe("rejected");
    const [b] = await db.select().from(schema.approvals).where(eq(schema.approvals.code, r.output.approval));
    expect((b.payload as { headSha: string }).headSha).toBe("fixed777");
  });

  it("ignores pull requests from forks", async () => {
    const out = await propose("export const posts = [{ slug: 'e' }];\n");
    gh.prs.get(out.number)!.head.repo = { full_name: "stranger/odysense-website" };
    const runId = await run();
    const r = (await tool(runId, "check_pull_request", { number: out.number, why: "Looks fine" })) as Out<{ error?: string }>;
    expect(r.output.error).toMatch(/outside the website repository/);
  });

  it("asks Claude Code for code changes through an issue", async () => {
    const runId = await run();
    const r = (await tool(runId, "request_code_change", {
      title: "Add a Shopify FAQ block",
      spec: "On /shopify-development-gcc/ add three FAQs to the GuidePageView data, English and Arabic, no new components.",
    })) as Out<{ number: number }>;
    expect(r.ok).toBe(true);
    expect(gh.issues.at(-1)?.body).toMatch(/@claude/);
    expect(gh.issues.at(-1)?.body).toMatch(/don't merge/);
  });
});
