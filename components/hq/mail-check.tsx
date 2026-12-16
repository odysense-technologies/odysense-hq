"use client";

import { MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function CheckMailButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid="check-mail"
      onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/mail/poll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startWatcher: true }) });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        const res = j.result ?? {};
        if (!r.ok) toast.error(j.error ?? "Failed");
        else if (res.skipped) toast.message(`Skipped: ${res.skipped}`);
        else if (res.errors?.length) toast.error(`Mailbox error: ${res.errors[0]}`);
        else toast.success(`${res.stored} new message(s), ${res.triaged} sorted, ${res.leadsAdded} website lead(s)${j.watcher?.started ? ". The 5-minute watcher is running for today." : ""}`);
        router.refresh();
      }}
    >
      <MailCheck /> {busy ? "Checking…" : "Check mailbox now"}
    </Button>
  );
}
