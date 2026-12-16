import type { emailMessages } from "@/lib/db/schema";

type Msg = typeof emailMessages.$inferSelect;

export function ThreadView({ messages, compact = false }: { messages: Msg[]; compact?: boolean }) {
  return (
    <ol className="space-y-3" data-testid="thread">
      {messages.map((m) => (
        <li key={m.id} className={`rounded-2xl border p-4 text-sm ${m.direction === "out" ? "bg-muted/40" : "bg-card"}`}>
          <p className="text-xs text-muted-foreground">
            {m.direction === "out" ? (m.sentByHq ? "Sent from HQ" : "Sent by Sarah") : "Received"} · {m.fromName ? `${m.fromName} ` : ""}&lt;{m.fromAddr}&gt; ·{" "}
            {m.sentAt.toLocaleString("en-GB", { timeZone: "Asia/Qatar", dateStyle: "medium", timeStyle: "short" })}
          </p>
          <pre className={`mt-2 whitespace-pre-wrap font-sans leading-relaxed ${compact ? "line-clamp-[12]" : ""}`}>{m.text || "(no text)"}</pre>
          {m.attachments.length > 0 && (
            <ul className="mt-2 text-xs">
              {m.attachments.map((a) =>
                a.blobPath ? (
                  <li key={a.sha256}>
                    <a className="underline" href={`/api/files?p=${encodeURIComponent(a.blobPath)}`}>
                      📎 {a.name}
                    </a>{" "}
                    ({Math.ceil(a.size / 1024)} KB)
                  </li>
                ) : (
                  <li key={a.sha256}>📎 {a.name} (not stored)</li>
                ),
              )}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
