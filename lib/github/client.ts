// GitHub REST client for the website repository (GITHUB_TOKEN, WEBSITE_REPO). Used only by the Website Manager's tools
// and by mergeWebsitePR(), the single, approval-gated merge path.
export const websiteRepo = () => process.env.WEBSITE_REPO || "odysense-technologies/odysense-website";

export function githubConfigured() {
  return Boolean(process.env.GITHUB_TOKEN);
}

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let fetchImpl: typeof fetch = (...a) => fetch(...a);
/** Tests swap in a fake. */
export function setGitHubFetch(f: typeof fetch | null) {
  fetchImpl = f ?? ((...a) => fetch(...a));
}

export async function gh<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new GitHubError(0, "GITHUB_TOKEN isn't set");
  const res = await fetchImpl(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "odysense-hq",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new GitHubError(res.status, `GitHub ${res.status}: ${(j as { message?: string }).message ?? "error"}`.slice(0, 300));
  return j;
}

const repoPath = () => `/repos/${websiteRepo()}`;
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

export async function repoInfo() {
  return gh<{ default_branch: string; private: boolean; permissions?: { push?: boolean; admin?: boolean } }>("GET", repoPath());
}

export async function readFile(path: string, ref?: string) {
  const r = await gh<{ content?: string; sha: string; type: string; size: number }>("GET", `${repoPath()}/contents/${enc(path)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
  if (r.type !== "file" || r.content === undefined) throw new GitHubError(400, `${path} isn't a file`);
  return { text: Buffer.from(r.content, "base64").toString("utf8"), sha: r.sha, size: r.size };
}

export async function listDir(path: string, ref?: string) {
  const r = await gh<{ name: string; path: string; type: string; size: number }[]>("GET", `${repoPath()}/contents/${enc(path)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
  return r.map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size }));
}

export async function branchSha(branch: string) {
  const r = await gh<{ object: { sha: string } }>("GET", `${repoPath()}/git/ref/heads/${enc(branch)}`);
  return r.object.sha;
}

export async function createBranch(name: string, fromSha: string) {
  await gh("POST", `${repoPath()}/git/refs`, { ref: `refs/heads/${name}`, sha: fromSha });
}

export async function putFile(path: string, content: string, message: string, branch: string) {
  let sha: string | undefined;
  try {
    sha = (await readFile(path, branch)).sha;
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e;
  }
  const r = await gh<{ commit: { sha: string } }>("PUT", `${repoPath()}/contents/${enc(path)}`, {
    message,
    content: Buffer.from(content, "utf8").toString("base64"),
    branch,
    ...(sha ? { sha } : {}),
  });
  return r.commit.sha;
}

export interface PullRequest {
  number: number;
  html_url: string;
  title: string;
  state: string;
  merged: boolean;
  mergeable: boolean | null;
  head: { sha: string; ref: string; repo?: { full_name: string } | null };
  user?: { login: string };
  body?: string | null;
}

export async function openPullRequest(x: { head: string; base: string; title: string; body: string }) {
  return gh<PullRequest>("POST", `${repoPath()}/pulls`, x);
}

export async function getPullRequest(n: number) {
  return gh<PullRequest>("GET", `${repoPath()}/pulls/${n}`);
}

export async function listOpenPullRequests() {
  return gh<PullRequest[]>("GET", `${repoPath()}/pulls?state=open&per_page=50`);
}

export async function pullRequestFiles(n: number) {
  return gh<{ filename: string; status: string; additions: number; deletions: number; patch?: string }[]>("GET", `${repoPath()}/pulls/${n}/files?per_page=100`);
}

/** Check runs and commit statuses for a commit; the Vercel status carries the preview URL. */
export async function commitChecks(sha: string) {
  const [runs, statuses] = await Promise.all([
    gh<{ check_runs: { name: string; status: string; conclusion: string | null; details_url?: string }[] }>("GET", `${repoPath()}/commits/${sha}/check-runs?per_page=50`),
    gh<{ context: string; state: string; target_url?: string; description?: string }[]>("GET", `${repoPath()}/commits/${sha}/statuses?per_page=50`),
  ]);
  const latest = new Map<string, (typeof statuses)[number]>();
  for (const s of statuses) if (!latest.has(s.context)) latest.set(s.context, s);
  const vercel = [...latest.values()].find((s) => /vercel/i.test(s.context));
  return {
    checks: runs.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion })),
    statuses: [...latest.values()].map((s) => ({ context: s.context, state: s.state, description: s.description ?? null })),
    previewUrl: vercel?.state === "success" ? (vercel.target_url ?? null) : null,
    vercelState: vercel?.state ?? null,
  };
}

/** Merge with the exact head SHA: GitHub refuses if the branch moved. */
export async function mergePullRequest(n: number, sha: string, title: string) {
  return gh<{ merged: boolean; sha: string; message: string }>("PUT", `${repoPath()}/pulls/${n}/merge`, { sha, merge_method: "squash", commit_title: title });
}

export async function createIssue(title: string, body: string) {
  return gh<{ number: number; html_url: string }>("POST", `${repoPath()}/issues`, { title, body });
}
