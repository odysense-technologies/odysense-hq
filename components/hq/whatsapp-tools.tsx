"use client";

import { Copy, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function SendTestWhatsApp() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      data-testid="whatsapp-test"
      onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/whatsapp/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        if (j.sent) toast.success(`Sent as ${j.via === "text" ? "a normal message" : "the hq_update_waiting template"}. Check your phone.`);
        else toast.error(`Not sent: ${j.reason ?? j.error ?? "unknown error"}. Details in Logs.`);
        setTimeout(() => location.reload(), 1500);
      }}
    >
      <Send /> Send test WhatsApp
    </Button>
  );
}

export function TestTemplates() {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        data-testid="template-test"
        onClick={async () => {
          setBusy(true);
          const r = await fetch("/api/whatsapp/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          const j = await r.json().catch(() => ({}));
          setBusy(false);
          if (r.ok) setResults(j.results);
          else toast.error(j.error ?? "Failed");
        }}
      >
        {busy ? "Testing…" : "Test templates (sends 5 messages)"}
      </Button>
      {results && (
        <ul className="space-y-1 text-xs" data-testid="template-results">
          {results.map((r) => (
            <li key={r.name}>
              <span className="font-mono">{r.name}</span>:{" "}
              <span className={r.ok ? "text-[var(--success)]" : "text-destructive"}>{r.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CopyWebhookUrl({ url }: { url: string }) {
  const [shown, setShown] = useState(false);
  const masked = url.replace(/key=.*/, "key=••••••••••••");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="max-w-full truncate rounded-md bg-muted px-2 py-1 text-xs" data-testid="webhook-url">
        {shown ? url : masked}
      </code>
      <Button size="xs" variant="ghost" onClick={() => setShown((s) => !s)}>
        {shown ? "Hide" : "Show"}
      </Button>
      <Button
        size="xs"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          toast.success("Webhook URL copied. Paste it into WASL → Settings → Webhook.");
        }}
      >
        <Copy /> Copy
      </Button>
    </div>
  );
}
