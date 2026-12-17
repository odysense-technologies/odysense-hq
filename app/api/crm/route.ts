import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { logActivity, OUTCOMES, STAGES, suppress } from "@/lib/crm";
import { db } from "@/lib/db";
import { callListItems, callLists, companies, contacts } from "@/lib/db/schema";

const Body = z.discriminatedUnion("action", [
  // The owner logs a call, visit, meeting or note.
  z.object({ action: z.literal("log"), companyId: z.string().uuid(), contactId: z.string().uuid().optional(), kind: z.enum(["call", "visit", "meeting", "event", "note"]), summary: z.string().min(2).max(2000) }),
  z.object({ action: z.literal("stage"), companyId: z.string().uuid(), stage: z.enum(STAGES) }),
  // Consent is recorded only here, by the owner, with its source and date (Qatar PDPPL Art. 22).
  z.object({ action: z.literal("consent"), contactId: z.string().uuid(), consent: z.enum(["none", "opted_in"]), source: z.string().max(300).optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
  z.object({ action: z.literal("opt_out"), kind: z.enum(["email", "phone", "domain"]), value: z.string().min(3).max(300), reason: z.string().min(2).max(300) }),
  z.object({ action: z.literal("outcome"), itemId: z.string().uuid(), outcome: z.enum(OUTCOMES), note: z.string().max(1000).optional() }),
]);

const ACTIVITY: Record<string, string> = { phone: "call", visit: "visit", event: "event", introduction: "note" };

export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json());
    const d = db();
    const ctx = auditCtx(owner);
    switch (body.action) {
      case "log":
        await logActivity(d, { companyId: body.companyId, contactId: body.contactId ?? null, kind: body.kind, summary: body.summary, by: "owner" });
        break;
      case "stage":
        await d.update(companies).set({ stage: body.stage }).where(eq(companies.id, body.companyId));
        await audit(d, ctx, "crm.stage", body.companyId, { stage: body.stage });
        break;
      case "consent": {
        if (body.consent === "opted_in" && (!body.source?.trim() || !body.date)) throw new HttpError(400, "Say how and when they opted in");
        const rows = await d
          .update(contacts)
          .set(body.consent === "none" ? { consent: "none", consentSource: null, consentAt: null } : { consent: "opted_in", consentSource: body.source!.trim(), consentAt: new Date(`${body.date}T12:00:00Z`) })
          .where(eq(contacts.id, body.contactId))
          .returning({ id: contacts.id });
        if (!rows.length) throw new HttpError(404, "No such contact");
        await audit(d, ctx, "crm.consent", body.contactId, { consent: body.consent, source: body.source ?? null, date: body.date ?? null });
        break;
      }
      case "opt_out": {
        const row = await suppress(d, { kind: body.kind, value: body.value, reason: body.reason, source: "owner" });
        if (!row) throw new HttpError(400, `That isn't a valid ${body.kind}`);
        await audit(d, ctx, "crm.opt_out", row.id, { kind: body.kind });
        break;
      }
      case "outcome": {
        const [it] = await d.select().from(callListItems).where(eq(callListItems.id, body.itemId));
        if (!it) throw new HttpError(404, "No such entry");
        await d.update(callListItems).set({ outcome: body.outcome, outcomeNote: body.note?.trim() || null, outcomeAt: new Date() }).where(eq(callListItems.id, it.id));
        if (body.outcome !== "pending") {
          await logActivity(d, { companyId: it.companyId, contactId: it.contactId, kind: ACTIVITY[it.channel] ?? "call", summary: `${body.outcome.replace("_", " ")}${body.note ? `: ${body.note}` : ""}`, by: "owner" });
          const stage = body.outcome === "meeting" ? "meeting" : body.outcome === "interested" ? "qualified" : null;
          if (stage) await d.update(companies).set({ stage }).where(eq(companies.id, it.companyId));
          if (body.outcome === "wrong_number") await d.update(companies).set({ nextAction: "Find the right number" }).where(eq(companies.id, it.companyId));
        }
        const left = await d.select({ id: callListItems.id }).from(callListItems).where(and(eq(callListItems.listId, it.listId), eq(callListItems.outcome, "pending")));
        await d.update(callLists).set({ status: left.length ? "open" : "done" }).where(eq(callLists.id, it.listId));
        break;
      }
    }
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: e.issues[0]?.message ?? "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
