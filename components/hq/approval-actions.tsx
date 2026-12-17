"use client";

import { Check, Clock, GitMerge, Pencil, RotateCw, Send, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  id: string;
  kind: string;
  status: string;
  hash: string | null;
  email: { to: string[]; cc: string[]; subject: string; text: string } | null;
}

export function ApprovalActions({ id, kind, status, hash, email }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"none" | "edit" | "reject">("none");
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState(email ? { to: email.to.join(", "), cc: email.cc.join(", "), subject: email.subject, text: email.text } : null);

  async function act(body: object, ok: string) {
    setBusy(true);
    const r = await fetch(`/api/approvals/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) {
      toast.success(j.alreadySent ? (kind === "pr_merge" ? "Already merged" : "Already sent") : ok);
      setMode("none");
      router.refresh();
    } else {
      toast.error(j.error ?? "Failed");
      router.refresh(); // e.g. approved but GitHub refused the merge: show the current state and the retry button
    }
  }

  const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

  if (status === "failed" || (kind === "pr_merge" && status === "approved"))
    return (
      <div className="flex flex-wrap gap-2">
        {kind === "pr_merge" ? (
          <Button onClick={() => act({ action: "merge", hash }, "Merged. Vercel is deploying it.")} disabled={busy || !hash}>
            <RotateCw /> Retry merge
          </Button>
        ) : (
          <Button onClick={() => act({ action: "retry" }, "Sent")} disabled={busy}>
            <RotateCw /> Retry send
          </Button>
        )}
        <Button variant="outline" onClick={() => act({ action: "reject", reason: "Abandoned after a failed send" }, "Rejected")} disabled={busy}>
          Abandon
        </Button>
      </div>
    );
  if (status !== "pending") return null;

  return (
    <div className="space-y-4">
      {mode === "edit" && draft && (
        <div className="space-y-3 rounded-2xl border bg-card p-5">
          <div className="space-y-1">
            <Label htmlFor="to">To</Label>
            <Input id="to" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cc">Cc</Label>
            <Input id="cc" value={draft.cc} onChange={(e) => setDraft({ ...draft, cc: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="subject">Subject</Label>
            <Input id="subject" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="body">Message</Label>
            <Textarea id="body" rows={14} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button onClick={() => act({ action: "edit", to: list(draft.to), cc: list(draft.cc), subject: draft.subject, text: draft.text }, "Saved. Review it, then press Send.")} disabled={busy}>
              Save changes
            </Button>
            <Button variant="ghost" onClick={() => setMode("none")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === "reject" && (
        <div className="space-y-2 rounded-2xl border bg-card p-5">
          <Label htmlFor="reason">Why? (the agent sees this)</Label>
          <Textarea id="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-2">
            <Button variant="destructive" onClick={() => act({ action: "reject", reason }, "Rejected")} disabled={busy} data-testid="confirm-reject">
              Reject
            </Button>
            <Button variant="ghost" onClick={() => setMode("none")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === "none" && (
        <div className="flex flex-wrap gap-2">
          {kind === "email" ? (
            <Button onClick={() => act({ action: "send", hash }, "Sent")} disabled={busy || !hash} data-testid="send-email">
              <Send /> {busy ? "Sending…" : "Send"}
            </Button>
          ) : kind === "pr_merge" ? (
            <Button onClick={() => act({ action: "merge", hash }, "Merged. Vercel is deploying it.")} disabled={busy || !hash} data-testid="merge-pr">
              <GitMerge /> {busy ? "Merging…" : "Approve & merge"}
            </Button>
          ) : (
            <Button onClick={() => act({ action: "approve", hash }, "Approved")} disabled={busy} data-testid="approve">
              <Check /> Approve
            </Button>
          )}
          {kind === "email" && (
            <Button variant="outline" onClick={() => setMode("edit")} data-testid="edit-email">
              <Pencil /> Edit
            </Button>
          )}
          <Button variant="outline" onClick={() => setMode("reject")} data-testid="reject">
            <X /> Reject
          </Button>
          <Button variant="ghost" onClick={() => act({ action: "snooze", hours: 4 }, "Snoozed for 4 hours")} disabled={busy}>
            <Clock /> Snooze 4h
          </Button>
          <Button variant="ghost" onClick={() => act({ action: "snooze", hours: 24 }, "Snoozed until tomorrow")} disabled={busy}>
            Snooze 1 day
          </Button>
        </div>
      )}
    </div>
  );
}
