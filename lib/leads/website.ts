// Imports website form leads through the website's own leads API (password-protected, read-only use here).
import type { Db } from "../db";
import { leads } from "../db/schema";
import { assignTask } from "../agents/task-run";
import { logEvent } from "../runtime/events";
import { linkLead } from "../crm";

const URL_DEFAULT = "https://odysense.com/api/leads/";
// Leads older than this at first import are recorded but don't create tasks (no flood of old work).
const TASK_WINDOW_MS = 2 * 86400_000;

interface WebsiteLead {
  id: number;
  createdAt: string;
  type: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  service: string;
  message: string;
  page: string;
  lang: string;
}

export function websiteLeadsConfigured() {
  return (process.env.WEBSITE_LEADS_PASSWORD ?? "").length >= 12;
}

export async function importWebsiteLeads(db: Db, fetchImpl: typeof fetch = fetch) {
  if (!websiteLeadsConfigured()) return { skipped: "not configured" as const };
  const res = await fetchImpl(process.env.WEBSITE_LEADS_URL || URL_DEFAULT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.WEBSITE_LEADS_PASSWORD, action: "list" }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; leads?: WebsiteLead[]; error?: string };
  if (!res.ok || !j.ok || !Array.isArray(j.leads)) {
    await logEvent(db, { agentId: "bd", level: "warn", type: "leads.import_failed", message: `Website leads import failed: ${j.error ?? res.status}` });
    return { error: j.error ?? String(res.status) };
  }
  let added = 0;
  for (const l of j.leads) {
    const receivedAt = new Date(l.createdAt);
    const rows = await db
      .insert(leads)
      .values({
        source: "website",
        externalId: String(l.id),
        name: l.name || null,
        email: l.email || null,
        phone: l.phone || null,
        company: l.company || null,
        service: l.service || null,
        message: l.message || null,
        page: l.page || null,
        receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: leads.id });
    if (!rows.length) continue;
    added++;
    // Into the CRM as an inbound contact (they contacted us). Never blocks the lead itself.
    await linkLead(db, { id: rows[0].id, name: l.name || null, email: l.email || null, phone: l.phone || null, company: l.company || null, source: "website", page: l.page || null, receivedAt }).catch((e) =>
      logEvent(db, { agentId: "sales", level: "warn", type: "crm.link_failed", message: `Lead ${rows[0].id}: ${String(e).slice(0, 200)}` }),
    );
    if (Date.now() - receivedAt.getTime() < TASK_WINDOW_MS) {
      await assignTask(db, {
        title: `Reply to website lead: ${l.name || l.email || l.phone || "unnamed"}${l.service ? ` (${l.service})` : ""}`,
        detail: `${l.type === "callback" ? "Callback request" : "Contact form"} from ${l.page || "the website"}${l.lang === "ar" ? " (Arabic site)" : ""}. Phone: ${l.phone || "-"}, email: ${l.email || "-"}.`,
        assignee: "bd",
        createdBy: "bd",
        priority: 1,
        leadId: rows[0].id,
      });
    }
  }
  if (added) await logEvent(db, { agentId: "bd", type: "leads.imported", message: `${added} new website lead${added === 1 ? "" : "s"}` });
  return { added };
}
