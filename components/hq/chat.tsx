"use client";

import { Paperclip, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const TOOL_LABELS: Record<string, string> = {
  get_status: "Checking status…",
  list_tasks: "Looking at tasks…",
  create_task: "Creating a task…",
  update_task: "Updating a task…",
  get_activity: "Reading the activity log…",
  save_note: "Saving a note…",
  list_notes: "Reading notes…",
};

// WhatsApp-style replies use single newlines; Markdown would join them, so make each one a hard break.
const keepLineBreaks = (s: string) => s.replace(/([^\n])\n(?!\n)/g, "$1  \n");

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
  // Replies in flight. Sending is allowed while one is finishing: each message gets its own reply.
  const [inflight, setInflight] = useState(0);
  const [activity, setActivity] = useState<string | null>(null);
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
    if (!text.trim() && !files.length) return;
    setInflight((n) => n + 1);
    const now = new Date().toISOString();
    const uid = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const mine: Msg = { id: `local-${uid}`, role: "owner", body: text, channel: "web", attachments: files, createdAt: now };
    const reply: Msg = { id: `reply-${uid}`, role: "ceo", body: "", channel: "web", attachments: [], createdAt: now };
    setMsgs((p) => [...p, mine, reply]);
    setText("");
    setFiles([]);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: mine.body, attachments: mine.attachments }) });
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? "Send failed");
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let received = "";
      const apply = (line: string) => {
        if (!line.trim()) return;
        let ev: { t: string; v: string };
        try {
          ev = JSON.parse(line);
        } catch {
          return;
        }
        if (ev.t === "d" || ev.t === "end") received = ev.t === "end" ? ev.v : received + ev.v;
        if (ev.t === "d") setMsgs((p) => p.map((m) => (m.id === reply.id ? { ...m, body: m.body + ev.v } : m)));
        else if (ev.t === "tool") setActivity(TOOL_LABELS[ev.v] ?? "Working…");
        else if (ev.t === "end") setMsgs((p) => p.map((m) => (m.id === reply.id ? { ...m, body: ev.v } : m)));
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        lines.forEach(apply);
      }
      apply(buf);
      // The saved thread is the record: if the live stream ended without the reply, fetch it from there.
      let got = Boolean(received.trim());
      for (let i = 0; !got && i < 15; i++) {
        const res = await fetch("/api/chat").then((x) => (x.ok ? x.json() : null)).catch(() => null);
        const saved = (res?.messages as { role: string; body: string; createdAt: string }[] | undefined)
          ?.filter((m) => m.role === "ceo" && new Date(m.createdAt).getTime() >= new Date(now).getTime() - 2000)
          .at(-1);
        if (saved?.body) {
          setMsgs((p) => p.map((m) => (m.id === reply.id ? { ...m, body: saved.body } : m)));
          got = true;
        } else await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Send failed");
      setMsgs((p) => p.filter((m) => m.id !== reply.id));
    } finally {
      setInflight((n) => Math.max(0, n - 1));
      setActivity(null);
    }
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-11rem)] max-w-3xl flex-col md:h-[calc(100dvh-8rem)]">
      <div className="flex-1 space-y-4 overflow-y-auto pb-4" data-testid="chat-messages" aria-busy={inflight > 0}>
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
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{keepLineBreaks(m.body) || "…"}</ReactMarkdown>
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
        {activity && <p className="pl-2 text-xs text-muted-foreground" data-testid="chat-activity">{activity}</p>}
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
          <Button type="submit" size="icon" disabled={!text.trim() && !files.length} aria-label="Send">
            <Send />
          </Button>
        </div>
      </form>
    </div>
  );
}
