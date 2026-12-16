import { and, asc, eq, gt } from "drizzle-orm";
import { errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { agentEvents } from "@/lib/db/schema";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const POLL_MS = 1500;
const LIFETIME_MS = 270_000; // close before maxDuration; EventSource reconnects with Last-Event-ID

// Server-sent events: new rows from agent_events as they arrive.
export async function GET(req: Request) {
  try {
    await requireOwnerApi(req);
  } catch (e) {
    return errorResponse(e);
  }
  const url = new URL(req.url);
  const agentId = url.searchParams.get("agent");
  let lastId = Number(req.headers.get("last-event-id") ?? url.searchParams.get("after") ?? 0) || 0;
  const d = db();
  const enc = new TextEncoder();
  const started = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (s: string) => controller.enqueue(enc.encode(s));
      send("retry: 3000\n\n");
      while (!req.signal.aborted && Date.now() - started < LIFETIME_MS) {
        try {
          const where = agentId ? and(gt(agentEvents.id, lastId), eq(agentEvents.agentId, agentId)) : gt(agentEvents.id, lastId);
          const rows = await d.select().from(agentEvents).where(where).orderBy(asc(agentEvents.id)).limit(200);
          for (const r of rows) {
            lastId = r.id;
            send(`id: ${r.id}\nevent: agent-event\ndata: ${JSON.stringify(r)}\n\n`);
          }
          if (!rows.length) send(": ping\n\n");
        } catch {
          send(": db-error\n\n");
        }
        await new Promise((res) => setTimeout(res, POLL_MS));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
