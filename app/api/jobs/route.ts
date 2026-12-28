import { start } from "workflow/api";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, requireOwnerApi } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { qatarDay, runJob } from "@/lib/scheduler";
import { ceoTurn } from "@/workflows/ceo-turn";

const Body = z.object({ kind: z.enum(["morning_brief", "midday_check", "end_of_day", "weekly_report", "seo_weekly", "site_health", "sales_weekly", "deadline_alerts", "delivery_weekly", "kpi_snapshot", "retention"]) });

// "Run now" from Settings: the same job, outside its schedule.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const { kind } = Body.parse(await req.json());
    const d = db();
    await audit(d, auditCtx(owner), "schedule.run_now", kind);
    const o = await runJob(d, kind, qatarDay(), { manual: true });
    if (o.startCeo) {
      const { kind: jobKind, periodKey, title, instruction } = o.startCeo;
      await start(ceoTurn, [{ trigger: "schedule", replyChannel: "whatsapp", instruction, job: { kind: jobKind, periodKey, title } }]);
    }
    return Response.json({ status: o.status, detail: o.detail });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
