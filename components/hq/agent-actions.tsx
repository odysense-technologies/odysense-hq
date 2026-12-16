"use client";

import { FlaskConical, Pause, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

async function post(url: string, body: object) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

export function PauseToggle({ agentId, paused }: { agentId: string; paused: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid={`toggle-${agentId}`}
      onClick={async () => {
        setBusy(true);
        try {
          await post("/api/control", { action: paused ? "resume_agent" : "pause_agent", agentId });
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      {paused ? <Play /> : <Pause />} {paused ? "Resume" : "Pause"}
    </Button>
  );
}

export function RunTestButton({ agentId = "ceo", hasModelKey }: { agentId?: string; hasModelKey: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function start(useModel: boolean) {
    setBusy(true);
    try {
      await post("/api/runs/dummy", { agentId, steps: 10, delaySeconds: 3, useModel });
      toast.success("Test agent started: watch the log");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => start(false)} data-testid="run-test">
        <FlaskConical /> Run test agent
      </Button>
      {hasModelKey && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => start(true)}>
          With real model calls (≈USD 0.01)
        </Button>
      )}
    </div>
  );
}
