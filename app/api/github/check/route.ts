import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { GitHubError, githubConfigured, readFile, repoInfo, websiteRepo } from "@/lib/github/client";

// "Check GitHub access" in Settings: can HQ read the website repository and its CLAUDE.md? Read-only; changes nothing on GitHub.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    await audit(db(), auditCtx(owner), "github.check", null, {});
    if (!githubConfigured()) return Response.json({ ok: false, message: "GITHUB_TOKEN isn't set in Vercel" });
    try {
      const r = await repoInfo();
      const rules = await readFile("CLAUDE.md", r.default_branch);
      return Response.json({
        ok: true,
        repo: websiteRepo(),
        defaultBranch: r.default_branch,
        push: r.permissions?.push ?? null,
        rulesBytes: rules.size,
      });
    } catch (e) {
      return Response.json({ ok: false, message: e instanceof GitHubError ? e.message : "GitHub request failed" });
    }
  } catch (e) {
    return errorResponse(e);
  }
}
