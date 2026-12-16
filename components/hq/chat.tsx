"use client";

import { Paperclip, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface Att {
  name: string;
  url: string;
  size: number;
  sha256: string;
}
interface Msg {
  id: string;
  role: string;
  body: string;
  channel: string;
  attachments: Att[];
  createdAt: string;
}

export function ChatUI({ initial, uploadsEnabled }: { initial: Msg[]; uploadsEnabled: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Att[]>([]);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Block body: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup.
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);

  async function upload(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const r = await fetch("/api/files", { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return toast.error(j.error ?? "Upload failed");
    setFiles((p) => [...p, j]);
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || (!text.trim() && !files.length)) return;
    setBusy(true);
    const now = new Date().toISOString();
    const mine: Msg = { id: `local-${now}`, role: "owner", body: text, channel: "web", attachments: files, createdAt: now };
    const reply: Msg = { id: `reply-${now}`, role: "ceo", body: "", channel: "web", attachments: [], createdAt: now };
    setMsgs((p) => [...p, mine, reply]);
    setText("");
    setFiles([]);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: mine.body, attachments: mine.attachments }) });
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? "Send failed");
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = dec.decode(value, { stream: true });
        setMsgs((p) => p.map((m) => (m.id === reply.id ? { ...m, body: m.body + chunk } : m)));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
      setMsgs((p) => p.filter((m) => m.id !== reply.id));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-11rem)] max-w-3xl flex-col md:h-[calc(100dvh-8rem)]">
      <div className="flex-1 space-y-4 overflow-y-auto pb-4" data-testid="chat-messages">
        {msgs.length === 0 && (
          <div className="pt-16 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">
              Talk to your <span className="serif">CEO</span>
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">Same conversation as WhatsApp. Attach an RFP, ask for a status, give an instruction.</p>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={cn("flex", m.role === "owner" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] rounded-2xl px-4 py-2.5 text-sm", m.role === "owner" ? "bg-primary text-primary-foreground" : "border bg-card")}>
              {m.role !== "owner" && <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">CEO{m.channel === "whatsapp" ? " · WhatsApp" : ""}</p>}
              <div className="prose-sm space-y-2 [&_a]:text-[var(--purple)] [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.body || "…"}</ReactMarkdown>
              </div>
              {m.attachments.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {m.attachments.map((a) => (
                    <li key={a.url}>
                      <a className="text-xs underline" href={`/api/files?p=${encodeURIComponent(a.url)}`}>
                        📎 {a.name} ({Math.ceil(a.size / 1024)} KB)
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>

      <form onSubmit={send} className="space-y-2 rounded-2xl border bg-card p-2">
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 pt-1">
            {files.map((f) => (
              <span key={f.url} className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                {f.name}
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((p) => p.filter((x) => x.url !== f.url))}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          {uploadsEnabled && (
            <>
              <input ref={fileInput} type="file" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0]).finally(() => (e.target.value = ""))} />
              <Button type="button" variant="ghost" size="icon" aria-label="Attach a file" onClick={() => fileInput.current?.click()}>
                <Paperclip />
              </Button>
            </>
          )}
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Message the CEO…"
            aria-label="Message"
            rows={1}
            className="max-h-40 min-h-10 resize-none border-0 shadow-none focus-visible:ring-0"
          />
          <Button type="submit" size="icon" disabled={busy || (!text.trim() && !files.length)} aria-label="Send">
            <Send />
          </Button>
        </div>
      </form>
    </div>
  );
}
