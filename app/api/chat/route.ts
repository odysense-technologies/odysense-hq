import { desc } from "drizzle-orm";
import { z } from "zod";
import { errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";
import { getSystemState } from "@/lib/runtime/control";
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

// Phase 1: a streamed placeholder reply. Phase 2 connects the real CEO agent.
function mockReply(text: string, files: string[], paused: boolean) {
  const lines = [
    paused
      ? "**STOP ALL is active.** I'm not running any work until you resume from the header (it asks for your authenticator code)."
      : "Got it. I'm the CEO agent's **placeholder** for now: Phase 2 connects me to Claude, the other agents and WhatsApp.",
    "",
    text ? `You said: _${text.slice(0, 200).replace(/[_*`]/g, "")}${text.length > 200 ? "…" : ""}_` : "",
    files.length ? `Files received: ${files.map((f) => `\`${f}\``).join(", ")} (stored privately).` : "",
    "",
    "Meanwhile you can:",
    "- watch live activity on [Logs](/logs)",
    "- run the test agent from the [Command Center](/)",
    "- check spend on [Budget](/budget)",
  ];
  return lines.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

export async function POST(req: Request) {
  try {
    await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json());
    if (!body.text.trim() && body.attachments.length === 0) return Response.json({ error: "Empty message" }, { status: 400 });
    const d = db();
    await d.insert(messages).values({ channel: "web", role: "owner", body: body.text, attachments: body.attachments.length ? body.attachments : null });
    await logEvent(d, { agentId: "ceo", type: "chat.owner_message", message: `Owner message (web, ${body.text.length} chars, ${body.attachments.length} file(s))` });
    const { paused } = await getSystemState(d);
    const reply = mockReply(body.text, body.attachments.map((a) => a.name), paused);

    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const words = reply.split(/(\s+)/);
        for (const w of words) {
          if (req.signal.aborted) break;
          controller.enqueue(enc.encode(w));
          await new Promise((r) => setTimeout(r, 18));
        }
        await d.insert(messages).values({ channel: "web", role: "ceo", body: reply });
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" } });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
