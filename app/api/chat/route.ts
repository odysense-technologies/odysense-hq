import { desc } from "drizzle-orm";
import { z } from "zod";
import { errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";
import { start } from "workflow/api";
import { ceoTurn } from "@/workflows/ceo-turn";
import { logEvent } from "@/lib/runtime/events";

export const dynamic = "force-dynamic";

const Attachment = z.object({ name: z.string().max(200), url: z.string().max(500), size: z.number().int().nonnegative(), sha256: z.string().length(64) });
const Body = z.object({ text: z.string().max(8000).default(""), attachments: z.array(Attachment).max(5).default([]) });

export async function GET(req: Request) {
  try {
    await requireOwnerApi(req);
    const rows = await db().select().from(messages).orderBy(desc(messages.createdAt)).limit(100);
    return Response.json({ messages: rows.reverse() });
  } catch (e) {
    return errorResponse(e);
  }
}

export const maxDuration = 300;

// Saves the owner's message and starts a CEO turn; the reply streams back as NDJSON lines:
// {"t":"d","v":"text"} deltas, {"t":"tool","v":"name"} tool use, {"t":"end","v":"final reply"}.
export async function POST(req: Request) {
  try {
    await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json());
    if (!body.text.trim() && body.attachments.length === 0) return Response.json({ error: "Empty message" }, { status: 400 });
    const d = db();
    await d.insert(messages).values({ channel: "web", role: "owner", body: body.text, attachments: body.attachments.length ? body.attachments : null });
    await logEvent(d, { agentId: "ceo", type: "chat.owner_message", message: `Owner message (web, ${body.text.length} chars, ${body.attachments.length} file(s))` });
    const run = await start(ceoTurn, [{ trigger: "chat", replyChannel: "web", stream: true }]);
    const enc = new TextEncoder();
    const bytes = (run.readable as ReadableStream<unknown>).pipeThrough(
      new TransformStream<unknown, Uint8Array>({
        transform(chunk, c) {
          c.enqueue(typeof chunk === "string" ? enc.encode(chunk) : (chunk as Uint8Array));
        },
      }),
    );
    return new Response(bytes, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Run-Id": run.runId } });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
