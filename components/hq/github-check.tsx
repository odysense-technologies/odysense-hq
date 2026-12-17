"use client";

import { GitPullRequest } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function CheckGitHubButton() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid="check-github"
      onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/github/check", { method: "POST" });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        if (!r.ok) toast.error(j.error ?? "Failed");
        else if (!j.ok) toast.error(j.message);
        else
          toast.success(
            `Connected to ${j.repo} (${j.defaultBranch}); read the website rules (${Math.round(j.rulesBytes / 1024)} KB).` +
              (j.push === false ? " The token can't push: give it Contents, Pull requests and Issues write access." : ""),
          );
      }}
    >
      <GitPullRequest /> {busy ? "Checking…" : "Check GitHub access"}
    </Button>
  );
}
