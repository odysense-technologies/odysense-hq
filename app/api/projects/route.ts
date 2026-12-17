import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { auditCtx, errorResponse, HttpError, requireOwnerApi } from "@/lib/auth/guard";
import { normEmail } from "@/lib/crm";
import { db } from "@/lib/db";
import { changeRequests, milestones, projects, requirements } from "@/lib/db/schema";
import { PROJECT_STATUSES, REPO_RE } from "@/lib/delivery";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().min(0).max(100_000_000);
const projectFields = {
  name: z.string().min(2).max(200),
  clientName: z.string().min(2).max(200),
  clientEmail: z.string().max(200).optional(),
  scope: z.string().max(10_000).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  startDate: date.optional(),
  dueDate: date.optional(),
  valueQar: money.optional(),
  repos: z.array(z.string().regex(REPO_RE, "Repositories look like owner/name")).max(10).optional(),
};

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), ...projectFields }),
  z.object({ action: z.literal("update"), id: z.string().uuid(), ...z.object(projectFields).partial().shape }),
  z.object({ action: z.literal("milestone"), projectId: z.string().uuid(), title: z.string().min(2).max(200), dueDate: date.optional(), paymentQar: money.optional() }),
  // The owner decides change requests; an accepted one becomes a requirement.
  z.object({ action: z.literal("change_request"), id: z.string().uuid(), status: z.enum(["accepted", "declined", "done"]) }),
  z.object({ action: z.literal("milestone_status"), id: z.string().uuid(), status: z.enum(["todo", "in_progress", "done"]).optional(), paid: z.boolean().optional() }),
]);

function fields(b: Partial<Record<keyof typeof projectFields, unknown>>) {
  const email = b.clientEmail === undefined ? undefined : b.clientEmail === "" ? null : normEmail(b.clientEmail as string);
  if (email === null && b.clientEmail) throw new HttpError(400, "That client email doesn't look right");
  const out: Partial<typeof projects.$inferInsert> = {};
  if (b.name !== undefined) out.name = b.name as string;
  if (b.clientName !== undefined) out.clientName = b.clientName as string;
  if (email !== undefined) out.clientEmail = email;
  if (b.scope !== undefined) out.scope = (b.scope as string) || null;
  if (b.status !== undefined) out.status = b.status as string;
  if (b.startDate !== undefined) out.startDate = b.startDate as string;
  if (b.dueDate !== undefined) out.dueDate = b.dueDate as string;
  if (b.valueQar !== undefined) out.valueQar = String(b.valueQar);
  if (b.repos !== undefined) out.repos = b.repos as string[];
  return out;
}

// Project facts the owner owns: the project itself, its value, client email, linked repositories and milestone payments.
export async function POST(req: Request) {
  try {
    const owner = await requireOwnerApi(req, { mutation: true });
    const body = Body.parse(await req.json());
    const d = db();
    const ctx = auditCtx(owner);
    switch (body.action) {
      case "create": {
        const [p] = await d
          .insert(projects)
          .values({ ...(fields(body) as typeof projects.$inferInsert), name: body.name, clientName: body.clientName })
          .returning();
        await audit(d, ctx, "project.created", p.id, { name: p.name });
        return Response.json({ ok: true, id: p.id });
      }
      case "update": {
        const rows = await d.update(projects).set(fields(body)).where(eq(projects.id, body.id)).returning({ id: projects.id });
        if (!rows.length) throw new HttpError(404, "No such project");
        await audit(d, ctx, "project.updated", body.id, Object.keys(body));
        return Response.json({ ok: true, id: body.id });
      }
      case "milestone": {
        const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(milestones).where(eq(milestones.projectId, body.projectId));
        const [m] = await d
          .insert(milestones)
          .values({ projectId: body.projectId, title: body.title, dueDate: body.dueDate ?? null, paymentQar: body.paymentQar === undefined ? null : String(body.paymentQar), position: n })
          .returning();
        await audit(d, ctx, "milestone.created", m.id, { projectId: body.projectId });
        return Response.json({ ok: true, id: m.id });
      }
      case "change_request": {
        const [c] = await d.select().from(changeRequests).where(eq(changeRequests.id, body.id));
        if (!c) throw new HttpError(404, "No such change request");
        await d.update(changeRequests).set({ status: body.status }).where(eq(changeRequests.id, c.id));
        if (body.status === "accepted" && c.status === "logged") {
          const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(requirements).where(eq(requirements.projectId, c.projectId));
          await d.insert(requirements).values({ projectId: c.projectId, ref: `R${n + 1}`, text: `${c.title}: ${c.detail}`.slice(0, 2000), source: "change_request" });
        }
        await audit(d, ctx, "change_request.decided", c.id, { status: body.status });
        return Response.json({ ok: true });
      }
      case "milestone_status": {
        const rows = await d
          .update(milestones)
          .set({
            ...(body.status ? { status: body.status, doneAt: body.status === "done" ? new Date() : null } : {}),
            ...(body.paid !== undefined ? { paid: body.paid } : {}),
          })
          .where(and(eq(milestones.id, body.id)))
          .returning({ id: milestones.id });
        if (!rows.length) throw new HttpError(404, "No such milestone");
        await audit(d, ctx, "milestone.updated", body.id, { status: body.status ?? null, paid: body.paid ?? null });
        return Response.json({ ok: true });
      }
    }
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: e.issues[0]?.message ?? "Bad request" }, { status: 400 });
    return errorResponse(e);
  }
}
