// CRM core for the Sales agent and the owner: companies, contacts (with consent), the permanent opt-out list, call lists,
// outreach history and the Sellbird CSV import. No email is ever sent from here.
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../db";
import { activities, companies, contacts, suppressionList, type Signal } from "../db/schema";

export const COUNTRIES = ["qa", "sa", "ae", "kw", "bh", "om", "us", "other"] as const;
export const STAGES = ["research", "to_contact", "contacted", "meeting", "qualified", "handed_to_bd", "not_a_fit"] as const;
export const OUTCOMES = ["pending", "no_answer", "call_back", "meeting", "interested", "not_interested", "wrong_number"] as const;

// Free mailbox domains are never a company's domain.
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "hotmail.com", "outlook.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com", "msn.com", "ymail.com", "mail.com", "gmx.com", "zoho.com", "qatar.net.qa"]);

export function normDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("@")) s = s.split("@").pop()!;
  s = s.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

export const companyDomainFromEmail = (email: string | null | undefined) => {
  const d = normDomain(email && email.includes("@") ? email : null);
  return d && !FREE_MAIL.has(d) ? d : null;
};

export const normEmail = (e: string | null | undefined) => {
  const s = (e ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
};

/** Digits only, with a leading +; local Qatari 8-digit numbers get +974. */
export function normPhone(p: string | null | undefined): string | null {
  if (!p) return null;
  let d = p.replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = `+${d.slice(2)}`;
  if (!d.startsWith("+")) d = d.length === 8 ? `+974${d}` : `+${d}`;
  return /^\+\d{8,15}$/.test(d) ? d : null;
}

export const nameKey = (name: string, city?: string | null) =>
  `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}|${(city ?? "").toLowerCase().trim()}`;

export function normCountry(c: string | null | undefined): (typeof COUNTRIES)[number] | null {
  const s = (c ?? "").trim().toLowerCase();
  if (!s) return null;
  const map: Record<string, (typeof COUNTRIES)[number]> = {
    qa: "qa", qatar: "qa", sa: "sa", ksa: "sa", "saudi arabia": "sa", saudi: "sa", ae: "ae", uae: "ae", "united arab emirates": "ae",
    kw: "kw", kuwait: "kw", bh: "bh", bahrain: "bh", om: "om", oman: "om", us: "us", usa: "us", "united states": "us",
  };
  return map[s] ?? "other";
}

// ---------------------------------------------------------------------------
// Suppression (permanent opt-outs)
// ---------------------------------------------------------------------------

export async function suppress(db: Db, x: { kind: "email" | "phone" | "domain"; value: string; reason: string; source: string }) {
  const value = x.kind === "email" ? normEmail(x.value) : x.kind === "phone" ? normPhone(x.value) : normDomain(x.value);
  if (!value) return null;
  const [row] = await db.insert(suppressionList).values({ kind: x.kind, value, reason: x.reason.slice(0, 300), source: x.source }).onConflictDoNothing().returning();
  return row ?? (await db.select().from(suppressionList).where(and(eq(suppressionList.kind, x.kind), eq(suppressionList.value, value))))[0];
}

/** Which of these routes are opted out? An email is also blocked by its domain. */
export async function suppressedOf(db: Db, x: { emails?: (string | null)[]; phones?: (string | null)[]; domains?: (string | null)[] }) {
  const emails = (x.emails ?? []).map(normEmail).filter((v): v is string => Boolean(v));
  const phones = (x.phones ?? []).map(normPhone).filter((v): v is string => Boolean(v));
  const domains = [...(x.domains ?? []).map(normDomain), ...emails.map((e) => normDomain(e))].filter((v): v is string => Boolean(v));
  const conds = [];
  if (emails.length) conds.push(and(eq(suppressionList.kind, "email"), inArray(suppressionList.value, emails)));
  if (phones.length) conds.push(and(eq(suppressionList.kind, "phone"), inArray(suppressionList.value, phones)));
  if (domains.length) conds.push(and(eq(suppressionList.kind, "domain"), inArray(suppressionList.value, domains)));
  if (!conds.length) return [];
  return db.select().from(suppressionList).where(or(...conds));
}

// A reply asking us to stop. Deterministic and only ever restrictive, so it may act on untrusted mail.
const OPT_OUT = /\b(unsubscribe|opt[\s-]?out|remove me|stop (emailing|contacting|sending)|don'?t (email|contact) (me|us))\b/i;
export const isOptOut = (subject: string, text: string) => OPT_OUT.test(subject) || OPT_OUT.test(text.slice(0, 400));

export const OPT_OUT_LINE = "If you'd rather not hear from us, reply \"unsubscribe\" and we won't email you again.";

// ---------------------------------------------------------------------------
// Companies and contacts
// ---------------------------------------------------------------------------

export interface CompanyInput {
  name: string;
  website?: string | null;
  domain?: string | null;
  country?: string | null;
  city?: string | null;
  industry?: string | null;
  phone?: string | null;
  notes?: string | null;
}

/** Find by domain, then by name + city; create otherwise. Existing fields are only filled in, never overwritten. */
export async function upsertCompany(db: Db, x: CompanyInput, source: string) {
  const domain = normDomain(x.domain ?? x.website ?? null);
  const key = nameKey(x.name, x.city);
  const [existing] = await db
    .select()
    .from(companies)
    .where(domain ? or(eq(companies.domain, domain), eq(companies.nameKey, key)) : eq(companies.nameKey, key))
    .limit(1);
  const fields = {
    website: x.website?.trim() || null,
    country: normCountry(x.country),
    city: x.city?.trim() || null,
    industry: x.industry?.trim() || null,
    phone: normPhone(x.phone) ?? (x.phone?.trim() || null),
    notes: x.notes?.trim() || null,
  };
  if (existing) {
    const fill: Partial<typeof companies.$inferInsert> = {};
    for (const [k, v] of Object.entries(fields) as [keyof typeof fields, string | null][]) if (v && !existing[k]) (fill as Record<string, string>)[k] = v;
    if (domain && !existing.domain) fill.domain = domain;
    if (Object.keys(fill).length) await db.update(companies).set(fill).where(eq(companies.id, existing.id));
    return { company: { ...existing, ...fill }, created: false };
  }
  const [row] = await db
    .insert(companies)
    .values({ name: x.name.trim().slice(0, 200), nameKey: key, domain, source, ...fields })
    .onConflictDoNothing()
    .returning();
  if (row) return { company: row, created: true };
  const [again] = await db.select().from(companies).where(domain ? or(eq(companies.domain, domain), eq(companies.nameKey, key)) : eq(companies.nameKey, key)).limit(1);
  return { company: again, created: false };
}

export async function addSignal(db: Db, companyId: string, s: Omit<Signal, "at"> & { at?: string }) {
  const sig: Signal = { type: s.type.slice(0, 40), detail: s.detail.slice(0, 500), url: s.url ?? null, at: s.at ?? new Date().toISOString() };
  await db
    .update(companies)
    .set({ signals: sql`(${companies.signals} || ${JSON.stringify([sig])}::jsonb)` })
    .where(eq(companies.id, companyId));
  return sig;
}

export async function addContact(
  db: Db,
  x: { companyId: string | null; name: string; role?: string | null; email?: string | null; phone?: string | null; sourceUrl?: string | null; leadId?: string | null },
  consent?: { kind: "inbound" | "opted_in"; source: string; at: Date },
) {
  const email = normEmail(x.email);
  const phone = normPhone(x.phone) ?? (x.phone?.trim() || null);
  if (email) {
    const [dupe] = await db.select().from(contacts).where(eq(contacts.email, email)).limit(1);
    if (dupe) {
      // An inbound enquiry upgrades consent on an existing contact; research never downgrades or sets it.
      if (consent && dupe.consent === "none") {
        await db.update(contacts).set({ consent: consent.kind, consentSource: consent.source, consentAt: consent.at, leadId: x.leadId ?? dupe.leadId }).where(eq(contacts.id, dupe.id));
      }
      return { contact: dupe, created: false };
    }
  }
  const [row] = await db
    .insert(contacts)
    .values({
      companyId: x.companyId,
      name: x.name.trim().slice(0, 200),
      role: x.role?.trim() || null,
      email,
      phone,
      sourceUrl: x.sourceUrl ?? null,
      leadId: x.leadId ?? null,
      ...(consent ? { consent: consent.kind, consentSource: consent.source, consentAt: consent.at } : {}),
    })
    .returning();
  return { contact: row, created: true };
}

export async function logActivity(db: Db, x: { companyId: string | null; contactId?: string | null; kind: string; summary: string; by: string; at?: Date }) {
  const at = x.at ?? new Date();
  await db.insert(activities).values({ companyId: x.companyId, contactId: x.contactId ?? null, kind: x.kind, summary: x.summary.slice(0, 2000), by: x.by, at });
  if (x.companyId && ["call", "visit", "meeting", "event", "email_out"].includes(x.kind)) {
    await db
      .update(companies)
      .set({ lastContactAt: at, stage: sql`case when ${companies.stage} in ('research','to_contact') then 'contacted' else ${companies.stage} end` })
      .where(eq(companies.id, x.companyId));
  }
}

/** An inbound enquiry (website form or email lead): the person contacted us, which is consent to reply, recorded on the contact. */
export async function linkLead(db: Db, l: { id: string; name: string | null; email: string | null; phone: string | null; company: string | null; source: string; page: string | null; receivedAt: Date }) {
  const domain = companyDomainFromEmail(l.email);
  let companyId: string | null = null;
  if (l.company?.trim() || domain) {
    const { company } = await upsertCompany(db, { name: l.company?.trim() || domain!, domain }, "inbound");
    companyId = company.id;
  }
  if (!l.name && !l.email && !l.phone) return null;
  const how = l.source === "website" ? `Website form${l.page ? ` (${l.page})` : ""}` : "Emailed us";
  const { contact } = await addContact(db, { companyId, name: l.name ?? l.email ?? l.phone ?? "Unknown", email: l.email, phone: l.phone, leadId: l.id }, { kind: "inbound", source: how, at: l.receivedAt });
  if (companyId) await logActivity(db, { companyId, contactId: contact.id, kind: "email_in", summary: `${how}: enquiry received`, by: "system", at: l.receivedAt });
  return { companyId, contactId: contact.id };
}

// ---------------------------------------------------------------------------
// CSV import (Sellbird `companies` / `export`, or any spreadsheet with similar headers)
// ---------------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

const HEAD: Record<string, string[]> = {
  company: ["company", "company_name", "business", "business_name", "organization", "organisation", "name"],
  website: ["website", "url", "site", "domain", "web"],
  city: ["city", "location", "area"],
  country: ["country"],
  industry: ["industry", "category", "sector", "vertical"],
  phone: ["phone", "phone_number", "telephone", "business_phone", "mobile"],
  signals: ["signals", "signal", "buying_signals", "triggers"],
  fit: ["fit", "fit_score", "score", "icp_score"],
  person: ["person", "contact", "contact_name", "full_name", "first_name"],
  last_name: ["last_name", "surname"],
  role: ["role", "title", "job_title", "position"],
  email: ["email", "email_address", "work_email"],
  notes: ["notes", "note", "summary", "opener", "reason"],
};

export async function importCsv(db: Db, text: string, source = "sellbird") {
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: "The file has no data rows" } as const;
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const col = (k: string) => {
    // "name" means the company only when there's no separate company column.
    const names = HEAD[k].filter((n) => !(k === "company" && n === "name" && header.includes("company")));
    return header.findIndex((h) => names.includes(h));
  };
  const idx = Object.fromEntries(Object.keys(HEAD).map((k) => [k, col(k)])) as Record<keyof typeof HEAD, number>;
  if (idx.company < 0) return { error: "No company column (company, business_name or name)" } as const;
  const get = (r: string[], k: keyof typeof HEAD) => (idx[k] >= 0 ? (r[idx[k]] ?? "").trim() : "");

  const out = { rows: rows.length - 1, companiesCreated: 0, companiesMatched: 0, contactsAdded: 0, skippedSuppressed: 0, skippedEmpty: 0 };
  for (const r of rows.slice(1, 2001)) {
    const name = get(r, "company");
    if (!name) {
      out.skippedEmpty++;
      continue;
    }
    const website = get(r, "website");
    const phone = get(r, "phone");
    const email = get(r, "email");
    if ((await suppressedOf(db, { emails: [email], phones: [phone], domains: [website] })).length) {
      out.skippedSuppressed++;
      continue;
    }
    const { company, created } = await upsertCompany(
      db,
      { name, website: website || null, city: get(r, "city") || null, country: get(r, "country") || null, industry: get(r, "industry") || null, phone: phone || null, notes: get(r, "notes") || null },
      source,
    );
    if (created) out.companiesCreated++;
    else out.companiesMatched++;
    const signals = get(r, "signals")
      .split(/[;|,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const known = new Set(company.signals?.map((s) => s.type) ?? []);
    for (const s of signals.slice(0, 10)) if (!known.has(s)) await addSignal(db, company.id, { type: s, detail: `From ${source} import`, url: null });
    const person = [get(r, "person"), get(r, "last_name")].filter(Boolean).join(" ");
    if (person || email) {
      // Imported people are research: consent stays "none", so they can be called or visited but never emailed.
      const { created: c } = await addContact(db, { companyId: company.id, name: person || email, role: get(r, "role") || null, email: email || null, sourceUrl: null });
      if (c) out.contactsAdded++;
    }
  }
  return out;
}
