"use client";

import { OctagonX, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

async function control(body: object) {
  const r = await fetch("/api/control", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Request failed");
  return j;
}

export function StopAllControl({ paused }: { paused: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      if (paused) {
        await control({ action: "resume_all", code });
        toast.success("Agents resumed");
      } else {
        const r = await control({ action: "stop_all" });
        toast.success(`Everything stopped (${r.runsStopped} run${r.runsStopped === 1 ? "" : "s"})`);
      }
      setOpen(false);
      setCode("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {paused ? (
        <Button variant="outline" onClick={() => setOpen(true)} data-testid="resume-all">
          <Play /> Resume all
        </Button>
      ) : (
        <Button className="bg-destructive text-white hover:bg-destructive/90" onClick={() => setOpen(true)} data-testid="stop-all">
          <OctagonX /> STOP ALL
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{paused ? "Resume all agents?" : "Stop every agent now?"}</DialogTitle>
            <DialogDescription>
              {paused
                ? "Agents go back to their schedules. Enter your authenticator code to confirm."
                : "Running work stops before its next step, and no new runs start until you resume."}
            </DialogDescription>
          </DialogHeader>
          {paused && (
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              aria-label="Authenticator code"
              className="text-center font-mono tracking-[0.4em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={run}
              disabled={busy || (paused && code.length !== 6)}
              className={paused ? "" : "bg-destructive text-white hover:bg-destructive/90"}
              data-testid="confirm-control"
            >
              {busy ? "Working…" : paused ? "Resume" : "Stop everything"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
