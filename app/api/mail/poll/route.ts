import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { pollOnce } from "@/lib/mail/poll";
import { ensureInboxLoop } from "@/lib/mail/watcher";

export const maxDuration = 120;
const Body = z.object({ startWatcher: z.boolean().default(false) });

// "Check mailbox now" in Settings (and starts today's 5-minute watcher if it isn't running).
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const { startWatcher } = Body.parse(await req.json().catch(() => ({})));
    const d = db();
    await audit(d, auditCtx(owner), "mail.poll_now", null, { startWatcher });
    const result = await pollOnce(d);
    const watcher = startWatcher ? await ensureInboxLoop(d) : null;
    return Response.json({ result, watcher });
  } catch (e) {
    return errorResponse(e);
  }
}
