import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { expireOld, pendingApprovals, recentDecisions } from "@/lib/approvals";
import { agentDef } from "@/lib/agents/registry";
import { db } from "@/lib/db";
import { timeAgo } from "@/lib/portal-data";
import type { Approval } from "@/lib/approvals";

export const metadata = { title: "Approvals" };

const RISK: Record<string, "secondary" | "outline" | "destructive"> = { low: "secondary", medium: "outline", high: "destructive" };

function Row({ a }: { a: Approval }) {
  return (
    <Link href={`/approvals/${a.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-muted/50" data-testid="approval-row">
      <div className="min-w-0 space-y-0.5">
        <p className="truncate font-medium">{a.title}</p>
        <p className="text-xs text-muted-foreground">
          {a.kind === "email" ? `Email (${a.emailKind ?? "reply"})` : "Decision"} · {a.agentId ? (agentDef(a.agentId)?.role ?? a.agentId) : "CEO"} · {timeAgo(a.createdAt)} · code{" "}
          <span className="font-mono">{a.code}</span>
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={RISK[a.risk] ?? "outline"}>{a.risk} risk</Badge>
        {a.status !== "pending" && <Badge variant={a.status === "sent" || a.status === "approved" ? "secondary" : a.status === "failed" ? "destructive" : "outline"}>{a.status}</Badge>}
      </div>
    </Link>
  );
}

export default async function ApprovalsPage() {
  const d = db();
  await expireOld(d);
  const now = new Date();
  const [all, decided] = await Promise.all([pendingApprovals(d, { includeSnoozed: true }), recentDecisions(d)]);
  const waiting = all.filter((a) => !a.snoozedUntil || a.snoozedUntil <= now);
  const snoozed = all.filter((a) => a.snoozedUntil && a.snoozedUntil > now);
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Approvals</span>
      </h1>
      <p className="text-sm text-muted-foreground">
        Nothing leaves Odysense without you. Emails are sent only when you press Send here; internal decisions can also be approved on
        WhatsApp with their code. Items expire after 72 hours.
      </p>
      <div className="divide-y rounded-2xl border bg-card" data-testid="approvals-waiting">
        {waiting.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">Nothing waiting for you.</p>}
        {waiting.map((a) => (
          <Row key={a.id} a={a} />
        ))}
      </div>
      {snoozed.length > 0 && (
        <>
          <h2 className="text-lg font-semibold">Snoozed</h2>
          <div className="divide-y rounded-2xl border bg-card">
            {snoozed.map((a) => (
              <Row key={a.id} a={a} />
            ))}
          </div>
        </>
      )}
      {decided.length > 0 && (
        <>
          <h2 className="text-lg font-semibold">Recent decisions</h2>
          <div className="divide-y rounded-2xl border bg-card">
            {decided.map((a) => (
              <Row key={a.id} a={a} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
