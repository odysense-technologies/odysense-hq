"use client";

import { Play } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function RunJobButton({ kind, label }: { kind: string; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid={`run-${kind}`}
      onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }) });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        if (r.ok) toast.success(`${label}: ${j.status} (${j.detail})`);
        else toast.error(j.error ?? "Failed");
      }}
    >
      <Play /> Run now
    </Button>
  );
}
