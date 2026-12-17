import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { ApprovalActions } from "@/components/hq/approval-actions";
import { ThreadView } from "@/components/hq/thread-view";
import { Badge } from "@/components/ui/badge";
import { byId } from "@/lib/approvals";
import { agentDef } from "@/lib/agents/registry";
import { db } from "@/lib/db";
import { emailMessages, websiteChanges, type EmailPayload } from "@/lib/db/schema";
import { commitChecks, githubConfigured } from "@/lib/github/client";
import type { PrPayload } from "@/lib/website/merge";
import { timeAgo } from "@/lib/portal-data";

export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const a = await byId(db(), id);
  if (!a) notFound();
  const email = a.kind === "email" ? (a.payload as EmailPayload) : null;
  const thread = a.threadId ? await db().select().from(emailMessages).where(eq(emailMessages.threadId, a.threadId)).orderBy(asc(emailMessages.sentAt)) : [];
  const pr = a.kind === "pr_merge" ? (a.payload as unknown as PrPayload) : null;
  const [change] = pr ? await db().select().from(websiteChanges).where(eq(websiteChanges.approvalId, a.id)) : [];
  // Live CI and preview for the approved commit. GitHub being unreachable must not break the page.
  const live = pr && githubConfigured() ? await commitChecks(pr.headSha).catch(() => null) : null;
  const who = a.agentId ? (agentDef(a.agentId)?.role ?? a.agentId) : "CEO";
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/approvals" className="text-sm text-muted-foreground hover:underline">
        ← Approvals
      </Link>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{a.kind === "email" ? `Email · ${a.emailKind ?? "reply"}` : a.kind === "pr_merge" ? "Website change" : "Decision"}</Badge>
          <Badge variant={a.risk === "high" ? "destructive" : "secondary"}>{a.risk} risk</Badge>
          <Badge variant={a.status === "pending" ? "default" : "outline"} data-testid="approval-status">
            {a.status}
          </Badge>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{a.title}</h1>
        <p className="text-xs text-muted-foreground">
          From {who} · {timeAgo(a.createdAt)} · code <span className="font-mono">{a.code}</span> · expires {a.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC
          {a.decidedBy && ` · ${a.status} by ${a.decidedBy} via ${a.decidedVia}`}
        </p>
      </div>

      <section className="space-y-2 rounded-2xl border bg-card p-5 text-sm">
        <p>{a.summary}</p>
        {a.why && <p className="text-muted-foreground">Why: {a.why}</p>}
        {a.reason && <p className="text-muted-foreground">Your reason: {a.reason}</p>}
        {a.error && <p className="text-destructive">Last error: {a.error}</p>}
      </section>

      {email && (
        <section className="space-y-3 rounded-2xl border bg-card p-5 text-sm" data-testid="email-preview">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">From</dt>
            <dd>{email.from}</dd>
            <dt className="text-muted-foreground">To</dt>
            <dd>{email.to.join(", ")}</dd>
            {email.cc.length > 0 && (
              <>
                <dt className="text-muted-foreground">Cc</dt>
                <dd>{email.cc.join(", ")}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Subject</dt>
            <dd className="font-medium">{email.subject}</dd>
          </dl>
          <pre className="whitespace-pre-wrap border-t pt-3 font-sans text-sm leading-relaxed">{email.text}</pre>
          {email.attachments.length > 0 && (
            <ul className="border-t pt-3 text-xs">
              {email.attachments.map((f) => (
                <li key={f.sha256}>
                  📎 {f.name} ({Math.ceil(f.size / 1024)} KB) <span className="font-mono text-muted-foreground">sha256 {f.sha256.slice(0, 12)}…</span>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t pt-3 font-mono text-[11px] text-muted-foreground">
            Fingerprint {a.payloadHash?.slice(0, 16)}… {a.edits.length > 0 && `· edited ${a.edits.length}×`}
          </p>
        </section>
      )}

      {pr && (
        <section className="space-y-3 rounded-2xl border bg-card p-5 text-sm" data-testid="pr-preview">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <a className="font-medium underline" href={pr.url} target="_blank" rel="noreferrer">
              Pull request #{pr.number} on GitHub
            </a>
            {live?.previewUrl ? (
              <a className="font-medium underline" href={live.previewUrl} target="_blank" rel="noreferrer" data-testid="preview-link">
                Open the Vercel preview
              </a>
            ) : (
              <span className="text-muted-foreground">Preview: {live?.vercelState ?? "not reported yet"}</span>
            )}
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">
            Approves commit {pr.headSha.slice(0, 7)} on {pr.branch}. If anything is pushed after this, the merge is refused and the agent asks again.
          </p>
          <div>
            <h2 className="mb-1 text-xs font-semibold text-muted-foreground">Files ({pr.files.length})</h2>
            <ul className="font-mono text-xs">
              {pr.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
          {live && (
            <div>
              <h2 className="mb-1 text-xs font-semibold text-muted-foreground">Checks</h2>
              <ul className="text-xs">
                {live.checks.map((c) => (
                  <li key={c.name}>
                    {c.conclusion === "success" ? "✅" : c.status !== "completed" ? "⏳" : c.conclusion === "skipped" || c.conclusion === "neutral" ? "➖" : "❌"} {c.name}
                    {c.status !== "completed" ? " (running)" : c.conclusion && c.conclusion !== "success" ? ` (${c.conclusion})` : ""}
                  </li>
                ))}
                {live.statuses.map((s) => (
                  <li key={s.context}>
                    {s.state === "success" ? "✅" : s.state === "pending" ? "⏳" : "❌"} {s.context}
                    {s.description ? ` · ${s.description}` : ""}
                  </li>
                ))}
                {live.checks.length + live.statuses.length === 0 && <li className="text-muted-foreground">No checks reported yet.</li>}
              </ul>
            </div>
          )}
          {change && change.flags.length > 0 && (
            <div data-testid="pr-flags">
              <h2 className="mb-1 text-xs font-semibold text-destructive">Rule checks to review</h2>
              <ul className="space-y-1 text-xs">
                {change.flags.map((f, i) => (
                  <li key={i}>
                    <span className="font-medium">{f.rule}</span> · <span className="font-mono">{f.file}</span>
                    <div className="text-muted-foreground">“{f.excerpt}”</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="border-t pt-3 font-mono text-[11px] text-muted-foreground">Fingerprint {a.payloadHash?.slice(0, 16)}…</p>
        </section>
      )}

      {thread.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">
            The thread so far{" "}
            <Link className="font-normal text-muted-foreground underline" href={`/inbox/${a.threadId}`}>
              open
            </Link>
          </h2>
          <ThreadView messages={thread.slice(-3)} compact />
        </section>
      )}

      <ApprovalActions
        id={a.id}
        kind={a.kind}
        status={a.status}
        hash={a.payloadHash}
        email={email ? { to: email.to, cc: email.cc, subject: email.subject, text: email.text } : null}
      />
    </div>
  );
}
