"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface LogRow {
  id: number;
  agentId: string | null;
  runId: string | null;
  level: string;
  type: string;
  message: string;
  createdAt: string | Date;
}

const LEVEL: Record<string, string> = {
  error: "text-destructive",
  warn: "text-[var(--warning)]",
  info: "text-foreground",
  debug: "text-muted-foreground",
};

export function LiveLog({ initial, agentId, compact = false }: { initial: LogRow[]; agentId?: string; compact?: boolean }) {
  const [rows, setRows] = useState<LogRow[]>(initial);
  const [live, setLive] = useState(false);
  const lastId = useRef(initial[0]?.id ?? 0);

  useEffect(() => {
    const qs = new URLSearchParams({ after: String(lastId.current) });
    if (agentId) qs.set("agent", agentId);
    const es = new EventSource(`/api/events/stream?${qs}`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("agent-event", (e) => {
      const row = JSON.parse((e as MessageEvent).data) as LogRow;
      lastId.current = Math.max(lastId.current, row.id);
      setRows((prev) => (prev.some((r) => r.id === row.id) ? prev : [row, ...prev].slice(0, 300)));
    });
    return () => es.close();
  }, [agentId]);

  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-2 text-xs text-muted-foreground">
        <span className="font-mono uppercase tracking-wider">Activity</span>
        <span className="flex items-center gap-1.5" data-testid="live-indicator">
          <span className={cn("size-2 rounded-full", live ? "bg-[var(--success)]" : "bg-muted-foreground/40")} />
          {live ? "Live" : "Connecting…"}
        </span>
      </div>
      <ol className={cn("divide-y overflow-y-auto font-mono text-xs", compact ? "max-h-80" : "max-h-[70dvh]")} data-testid="log-rows">
        {rows.length === 0 && <li className="px-4 py-6 text-center text-muted-foreground">Nothing yet.</li>}
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[auto_1fr] gap-x-3 px-4 py-2 sm:grid-cols-[auto_auto_auto_1fr]">
            <time className="text-muted-foreground">{new Date(r.createdAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Qatar" })}</time>
            <span className="text-muted-foreground sm:order-none">{r.agentId ?? "system"}</span>
            <span className="hidden text-[var(--purple)] sm:inline">{r.type}</span>
            <span className={cn("col-span-2 break-words sm:col-span-1", LEVEL[r.level] ?? "")}>{r.message}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
