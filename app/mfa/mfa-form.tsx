"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function MfaForm({ enrolled }: { enrolled: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (enrolled) return;
    fetch("/api/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "enroll" }) })
      .then((r) => r.json())
      .then((j) => (j.qr ? setSetup(j) : setError(j.error ?? "Couldn't start setup")));
  }, [enrolled]);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await fetch("/api/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "verify", code }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) {
      router.replace("/");
      router.refresh();
    } else {
      setError(j.error ?? "That code didn't work.");
      setCode("");
    }
  }

  return (
    <div className="mt-4 space-y-4">
      {!enrolled && (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>Scan this with Google Authenticator, 1Password or any TOTP app, then enter the 6-digit code it shows.</p>
          {setup ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr} alt="Authenticator QR code" width={220} height={220} className="mx-auto rounded-lg border bg-white p-2" />
              <p className="break-all text-center font-mono text-xs" data-testid="totp-secret">
                {setup.secret}
              </p>
            </>
          ) : (
            <div className="mx-auto h-[220px] w-[220px] animate-pulse rounded-lg bg-muted" />
          )}
        </div>
      )}
      {enrolled && <p className="text-sm text-muted-foreground">Enter the 6-digit code from your authenticator app.</p>}
      <form onSubmit={verify} className="space-y-3">
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="123456"
          aria-label="Authenticator code"
          className="text-center font-mono text-lg tracking-[0.4em]"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          autoFocus
        />
        <Button type="submit" size="lg" className="w-full" disabled={busy || code.length !== 6}>
          {busy ? "Checking…" : "Continue"}
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>
    </div>
  );
}
