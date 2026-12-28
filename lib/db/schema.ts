// HQ database schema. Every table lives in the dedicated Postgres schema "hq",
// so HQ can share a Neon database without touching anything else in it.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const hq = pgSchema("hq");

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---------------------------------------------------------------------------
// Better Auth core tables (field names match better-auth 1.7's defaults).
// ---------------------------------------------------------------------------

export const user = hq.table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = hq.table(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = hq.table("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const verification = hq.table(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const rateLimit = hq.table("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// ---------------------------------------------------------------------------
// MFA (HQ's own TOTP layer; Better Auth's two-factor plugin doesn't cover
// magic-link sign-in).
// ---------------------------------------------------------------------------

export const mfaFactor = hq.table("mfa_factor", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  // AES-256-GCM ciphertext of the base32 TOTP secret (ENCRYPTION_KEY).
  secretEnc: text("secret_enc").notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  // Highest TOTP time-step accepted so far: a code can't be replayed.
  lastUsedStep: bigint("last_used_step", { mode: "number" }).notNull().default(0),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mfaSession = hq.table("mfa_session", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => session.id, { onDelete: "cascade" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------------------
// Runtime control
// ---------------------------------------------------------------------------

// Single row (id = 1). paused = STOP ALL.
export const systemState = hq.table("system_state", {
  id: integer("id").primaryKey().default(1),
  paused: boolean("paused").notNull().default(false),
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  pausedBy: text("paused_by"),
  pausedVia: text("paused_via"), // portal | whatsapp | system
  pauseReason: text("pause_reason"),
  updatedAt: updatedAt(),
});

export const agents = hq.table("agents", {
  id: text("id").primaryKey(), // ceo, sales, marketing, bd, delivery, website
  name: text("name").notNull(),
  role: text("role").notNull(),
  description: text("description").notNull(),
  model: text("model").notNull(),
  effort: text("effort").notNull().default("medium"),
  enabled: boolean("enabled").notNull().default(true),
  paused: boolean("paused").notNull().default(false),
  // Tools this agent may call; the guard refuses anything else.
  toolAllowlist: jsonb("tool_allowlist").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Registry version whose tools have been merged into the allowlist (seed upgrades add new tools once).
  toolsVersion: integer("tools_version").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const agentPromptVersions = hq.table(
  "agent_prompt_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    systemPrompt: text("system_prompt").notNull(),
    note: text("note"),
    active: boolean("active").notNull().default(false),
    createdBy: text("created_by"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("agent_prompt_version_uq").on(t.agentId, t.version)],
);

export const runs = hq.table(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id),
    workflowRunId: text("workflow_run_id"),
    trigger: text("trigger").notNull(), // manual | schedule | whatsapp | chat | email | test
    status: text("status").notNull().default("queued"), // queued | running | completed | failed | stopped
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    stopReason: text("stop_reason"),
    input: jsonb("input"),
    output: jsonb("output"),
    error: text("error"),
    stepCount: integer("step_count").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("runs_agent_idx").on(t.agentId, t.createdAt), index("runs_status_idx").on(t.status)],
);

export const runSteps = hq.table(
  "run_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("running"), // running | completed | failed | refused
    detail: jsonb("detail"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("run_steps_seq_uq").on(t.runId, t.seq)],
);

// Append-only activity stream (Logs page, SSE). Text is redacted before insert.
export const agentEvents = hq.table(
  "agent_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    agentId: text("agent_id"),
    runId: uuid("run_id"),
    level: text("level").notNull().default("info"), // debug | info | warn | error
    type: text("type").notNull(), // run.started, step.completed, control.stop, ...
    message: text("message").notNull(),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("agent_events_created_idx").on(t.createdAt), index("agent_events_agent_idx").on(t.agentId, t.id)],
);

// ---------------------------------------------------------------------------
// Costs and budgets
// ---------------------------------------------------------------------------

export const modelPrices = hq.table("model_prices", {
  model: text("model").primaryKey(),
  // USD per million tokens.
  inputPerMtok: numeric("input_per_mtok", { precision: 10, scale: 4 }).notNull(),
  outputPerMtok: numeric("output_per_mtok", { precision: 10, scale: 4 }).notNull(),
  cacheReadPerMtok: numeric("cache_read_per_mtok", { precision: 10, scale: 4 }).notNull(),
  cacheWritePerMtok: numeric("cache_write_per_mtok", { precision: 10, scale: 4 }).notNull(),
  // USD per 1,000 web searches.
  webSearchPer1k: numeric("web_search_per_1k", { precision: 10, scale: 4 }).notNull().default("10"),
  updatedAt: updatedAt(),
});

export const usageCosts = hq.table(
  "usage_costs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("usage_costs_agent_idx").on(t.agentId, t.createdAt)],
);

// One row per agent plus one "total" row (agentId = null). Caps are in USD.
export const budgets = hq.table(
  "budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id").references(() => agents.id, { onDelete: "cascade" }),
    monthlyUsd: numeric("monthly_usd", { precision: 10, scale: 2 }).notNull(),
    // Daily cap in USD; null = no daily cap (monthly still applies).
    dailyUsd: numeric("daily_usd", { precision: 10, scale: 2 }),
    // Per-agent run limits (ignored on the total row).
    maxStepsPerRun: integer("max_steps_per_run").notNull().default(30),
    maxToolCallsPerRun: integer("max_tool_calls_per_run").notNull().default(20),
    maxRunsPerDay: integer("max_runs_per_day").notNull().default(20),
    // Percentages of the monthly cap at which the owner is warned.
    alertPcts: jsonb("alert_pcts").$type<number[]>().notNull().default(sql`'[50,80,100]'::jsonb`),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("budgets_agent_uq").on(sql`coalesce(${t.agentId}, '__total__')`)],
);

// ---------------------------------------------------------------------------
// Work
// ---------------------------------------------------------------------------

// Owner <-> CEO conversation, across channels.
export const messages = hq.table(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channel: text("channel").notNull(), // web | whatsapp
    role: text("role").notNull(), // owner | ceo | system
    body: text("body").notNull(),
    attachments: jsonb("attachments").$type<{ name: string; url: string; size: number; sha256: string }[]>(),
    externalId: text("external_id"),
    runId: uuid("run_id"),
    createdAt: createdAt(),
  },
  (t) => [index("messages_created_idx").on(t.createdAt), uniqueIndex("messages_external_uq").on(t.channel, t.externalId)],
);

export const tasks = hq.table(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    detail: text("detail"),
    assigneeAgentId: text("assignee_agent_id").references(() => agents.id),
    createdByAgentId: text("created_by_agent_id"),
    status: text("status").notNull().default("open"), // open | in_progress | blocked | done | cancelled
    priority: integer("priority").notNull().default(2), // 1 high, 2 normal, 3 low
    dueAt: timestamp("due_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("tasks_assignee_idx").on(t.assigneeAgentId, t.status)],
);

// Every human action: logins, MFA, stops, approvals, settings.
export const auditLog = hq.table(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actor: text("actor").notNull(), // owner email, "whatsapp:owner", "system"
    action: text("action").notNull(),
    target: text("target"),
    data: jsonb("data"),
    sessionId: text("session_id"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_created_idx").on(t.createdAt)],
);

// ---------------------------------------------------------------------------
// Phase 2: agent memory, task comments, outbound messages, reports, scheduler
// ---------------------------------------------------------------------------

export const agentNotes = hq.table(
  "agent_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("agent_notes_agent_idx").on(t.agentId, t.updatedAt)],
);

export const taskComments = hq.table(
  "task_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    author: text("author").notNull(), // agent id or "owner"
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt)],
);

// Every WhatsApp message HQ sends, keyed for idempotency.
export const outboundMessages = hq.table(
  "outbound_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    channel: text("channel").notNull().default("whatsapp"),
    kind: text("kind").notNull(), // text | template
    templateName: text("template_name"),
    body: text("body").notNull(),
    status: text("status").notNull().default("pending"), // pending | sent | failed
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("outbound_created_idx").on(t.createdAt)],
);

// Briefs and reports the CEO writes (linked from WhatsApp via /go/<code>).
export const reports = hq.table(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // morning_brief | weekly_report
    periodKey: text("period_key").notNull(), // 2026-12-16 | 2026-W51
    title: text("title").notNull(),
    body: text("body").notNull(),
    runId: uuid("run_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("reports_kind_period_uq").on(t.kind, t.periodKey)],
);

// One scheduler workflow per Qatar day; the unique key stops a second cron call from starting another.
export const schedulerDays = hq.table("scheduler_days", {
  day: text("day").primaryKey(), // YYYY-MM-DD (Asia/Qatar)
  workflowRunId: text("workflow_run_id"),
  createdAt: createdAt(),
});

// Scheduled jobs that ran (or were skipped), one row per job per day.
export const scheduledJobs = hq.table(
  "scheduled_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: text("day").notNull(),
    kind: text("kind").notNull(), // morning_brief | midday_check | end_of_day | weekly_report
    status: text("status").notNull(), // done | skipped | failed
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("scheduled_jobs_uq").on(t.day, t.kind)],
);

// ---------------------------------------------------------------------------
// Phase 3: approvals (internal decisions and email cases)
// ---------------------------------------------------------------------------

export interface EmailAttachment {
  name: string;
  blobPath: string;
  sha256: string;
  size: number;
  contentType: string;
}

export interface EmailPayload {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo?: string | null;
  references?: string[];
  attachments: EmailAttachment[];
}

export const approvals = hq.table(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(), // e.g. K7Q2 (WhatsApp: APPROVE K7Q2)
    kind: text("kind").notNull(), // internal | email
    emailKind: text("email_kind"), // reply | follow_up | outreach | proposal | status_update (email only)
    title: text("title").notNull(),
    summary: text("summary").notNull(), // what the owner is deciding
    why: text("why"), // the agent's reason
    risk: text("risk").notNull().default("low"), // low | medium | high
    agentId: text("agent_id").references(() => agents.id),
    runId: uuid("run_id"),
    threadId: uuid("thread_id"),
    payload: jsonb("payload").$type<EmailPayload | Record<string, unknown>>(),
    payloadHash: text("payload_hash"), // SHA-256 of the canonical payload as it is now
    approvedHash: text("approved_hash"), // the hash the owner approved; sending recomputes and compares
    status: text("status").notNull().default("pending"), // pending | approved | sending | sent | failed | rejected | expired
    edits: jsonb("edits").$type<{ at: string; by: string; fromHash: string | null; toHash: string }[]>().notNull().default(sql`'[]'::jsonb`),
    decidedBy: text("decided_by"),
    decidedVia: text("decided_via"), // portal | whatsapp
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    reason: text("reason"),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentMessageId: text("sent_message_id"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("approvals_status_idx").on(t.status, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Phase 3b: mailbox, threads, leads
// ---------------------------------------------------------------------------

export const emailThreads = hq.table(
  "email_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subject: text("subject").notNull(),
    subjectKey: text("subject_key").notNull(), // normalised: no Re:/Fwd:, lower case
    counterpart: text("counterpart"), // the external address (lower case)
    counterpartName: text("counterpart_name"),
    category: text("category"), // lead | client | vendor | spam | newsletter | other (null = not triaged yet)
    urgent: boolean("urgent").notNull().default(false),
    summary: text("summary"),
    status: text("status").notNull().default("open"), // open | needs_reply | answered | closed
    answeredBy: text("answered_by"), // sarah | hq
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull(),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    triagedAt: timestamp("triaged_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("email_threads_last_idx").on(t.lastMessageAt), index("email_threads_subject_idx").on(t.subjectKey, t.counterpart)],
);

export const emailMessages = hq.table(
  "email_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => emailThreads.id, { onDelete: "cascade" }),
    folder: text("folder").notNull(), // INBOX | Sent
    uid: integer("uid"),
    messageId: text("message_id").notNull().unique(),
    inReplyTo: text("in_reply_to"),
    references: jsonb("references").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    direction: text("direction").notNull(), // in | out
    sentByHq: boolean("sent_by_hq").notNull().default(false),
    fromAddr: text("from_addr").notNull(),
    fromName: text("from_name"),
    toAddrs: jsonb("to_addrs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    ccAddrs: jsonb("cc_addrs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    subject: text("subject").notNull(),
    text: text("text").notNull(),
    attachments: jsonb("attachments").$type<EmailAttachment[]>().notNull().default(sql`'[]'::jsonb`),
    bulk: boolean("bulk").notNull().default(false), // List-Unsubscribe / Precedence: bulk / auto-submitted
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("email_messages_thread_idx").on(t.threadId, t.sentAt)],
);

// Where the poller got to in each folder (IMAP UIDs are only valid with the folder's UIDVALIDITY).
export const mailSync = hq.table("mail_sync", {
  folder: text("folder").primaryKey(),
  uidValidity: bigint("uid_validity", { mode: "number" }),
  lastUid: integer("last_uid").notNull().default(0),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: updatedAt(),
});

// Leads from the website forms and from email, in one list.
export const leads = hq.table(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(), // website | email
    externalId: text("external_id"), // website lead id, or the thread id
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
    company: text("company"),
    service: text("service"),
    message: text("message"),
    page: text("page"),
    stage: text("stage").notNull().default("new"), // new | contacted | qualified | proposal | won | lost
    threadId: uuid("thread_id"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("leads_source_external_uq").on(t.source, t.externalId), index("leads_received_idx").on(t.receivedAt)],
);

// One inbox watcher workflow per Qatar day (started by the daily cron or from Settings).
export const inboxLoops = hq.table("inbox_loops", {
  day: text("day").primaryKey(),
  workflowRunId: text("workflow_run_id"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Phase 3c: knowledge base, prices, follow-ups, generated documents
// ---------------------------------------------------------------------------

export const kbDocs = hq.table("kb_docs", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  category: text("category").notNull(), // company | pricing | service | product | case_study | policy
  body: text("body").notNull(),
  version: integer("version").notNull().default(1),
  updatedBy: text("updated_by").notNull().default("seed"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const kbVersions = hq.table(
  "kb_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docId: uuid("doc_id")
      .notNull()
      .references(() => kbDocs.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("kb_versions_uq").on(t.docId, t.version)],
);

// Published price ranges used to check every quotation line (null = no published price: the owner decides).
export const kbPrices = hq.table("kb_prices", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  minQar: integer("min_qar"),
  maxQar: integer("max_qar"),
  note: text("note"),
  updatedBy: text("updated_by").notNull().default("seed"),
  updatedAt: updatedAt(),
});

export const followUps = hq.table(
  "follow_ups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => emailThreads.id, { onDelete: "cascade" }),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    note: text("note"),
    status: text("status").notNull().default("scheduled"), // scheduled | drafted | cancelled
    reason: text("reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("follow_ups_due_idx").on(t.status, t.dueAt)],
);

export interface QuoteLine {
  service: string;
  description: string;
  qty: number;
  unitQar: number;
  flag?: string | null;
}

// Quotations and other documents agents produce (files are private Blob objects with their SHA-256).
export const documents = hq.table("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // quote | rfp_analysis
  number: text("number"), // Q-2026-0001
  title: text("title").notNull(),
  threadId: uuid("thread_id"),
  data: jsonb("data").$type<Record<string, unknown>>(),
  files: jsonb("files").$type<EmailAttachment[]>().notNull().default(sql`'[]'::jsonb`),
  flags: jsonb("flags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  agentId: text("agent_id"),
  runId: uuid("run_id"),
  createdAt: createdAt(),
});

// Tasks can point at the email thread or lead they're about (BD gets the context without parsing text).
export const taskLinks = hq.table("task_links", {
  taskId: uuid("task_id")
    .primaryKey()
    .references(() => tasks.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id"),
  leadId: uuid("lead_id"),
  followUpId: uuid("follow_up_id"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  runCount: integer("run_count").notNull().default(0),
});

// ---------------------------------------------------------------------------
// Phase 4a: SEO and content
// ---------------------------------------------------------------------------

export const seoKeywords = hq.table("seo_keywords", {
  id: uuid("id").primaryKey().defaultRandom(),
  keyword: text("keyword").notNull().unique(),
  market: text("market").notNull().default("qa"), // qa | sa | gcc | us
  language: text("language").notNull().default("en"),
  targetUrl: text("target_url"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const seoSnapshots = hq.table(
  "seo_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    keywordId: uuid("keyword_id")
      .notNull()
      .references(() => seoKeywords.id, { onDelete: "cascade" }),
    periodEnd: text("period_end").notNull(), // YYYY-MM-DD (last day of the 28-day window)
    position: numeric("position", { precision: 6, scale: 1 }),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("seo_snapshots_uq").on(t.keywordId, t.periodEnd)],
);

// "Does Odysense appear or get cited when someone asks …?" (AI answer engines and search), tracked over time.
export const aeoChecks = hq.table(
  "aeo_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    question: text("question").notNull(),
    cited: boolean("cited").notNull(),
    rank: integer("rank"),
    competitors: jsonb("competitors").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    notes: text("notes"),
    runId: uuid("run_id"),
    createdAt: createdAt(),
  },
  (t) => [index("aeo_checks_q_idx").on(t.question, t.createdAt)],
);

export const contentItems = hq.table("content_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("blog"), // blog | landing | update | fix
  keyword: text("keyword"),
  status: text("status").notNull().default("idea"), // idea | brief | handed_off | published | dropped
  dueDate: text("due_date"),
  brief: text("brief"),
  websiteTaskId: uuid("website_task_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Phase 4b: website changes (pull requests and @claude issues on the website repo)
// ---------------------------------------------------------------------------

export const websiteChanges = hq.table(
  "website_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // pr | issue
    number: integer("number").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    branch: text("branch"),
    headSha: text("head_sha"),
    status: text("status").notNull().default("open"), // open | merged | closed
    flags: jsonb("flags").$type<{ rule: string; file: string; excerpt: string }[]>().notNull().default(sql`'[]'::jsonb`),
    approvalId: uuid("approval_id"),
    taskId: uuid("task_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("website_changes_uq").on(t.kind, t.number)],
);

// ---------------------------------------------------------------------------
// Phase 4c: CRM for Sales (research and call lists; no cold email)
// ---------------------------------------------------------------------------

export type Signal = { type: string; detail: string; url: string | null; at: string };

export const companies = hq.table(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(), // lower-case name + city, for de-duplication without a website
    domain: text("domain"), // lower-case host without www, unique when known
    website: text("website"),
    country: text("country"), // qa | sa | ae | kw | bh | om | us | other
    city: text("city"),
    industry: text("industry"),
    phone: text("phone"), // the public business line
    notes: text("notes"),
    source: text("source").notNull(), // research | sellbird | inbound | manual
    signals: jsonb("signals").$type<Signal[]>().notNull().default(sql`'[]'::jsonb`),
    score: integer("score"), // 0-100, fit + intent
    scoreReason: text("score_reason"),
    stage: text("stage").notNull().default("research"), // research | to_contact | contacted | meeting | qualified | handed_to_bd | not_a_fit
    nextAction: text("next_action"),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("companies_domain_uq").on(t.domain), uniqueIndex("companies_name_key_uq").on(t.nameKey), index("companies_score_idx").on(t.score)],
);

export const contacts = hq.table(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    email: text("email"), // lower case
    phone: text("phone"),
    sourceUrl: text("source_url"), // the public page where this business contact route was found
    // Qatar PDPPL Art. 22: electronic direct marketing needs prior consent. Only the owner (or an inbound enquiry) sets it.
    consent: text("consent").notNull().default("none"), // none | inbound | opted_in
    consentSource: text("consent_source"),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    leadId: uuid("lead_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("contacts_company_idx").on(t.companyId), index("contacts_email_idx").on(t.email)],
);

// Permanent opt-outs. Never deleted by agents; checked before any call list entry or outreach email.
export const suppressionList = hq.table(
  "suppression_list",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // email | phone | domain
    value: text("value").notNull(), // normalised
    reason: text("reason").notNull(),
    source: text("source").notNull(), // owner | email_reply | import
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("suppression_uq").on(t.kind, t.value)],
);

export const callLists = hq.table("call_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  status: text("status").notNull().default("open"), // open | done
  agentId: text("agent_id"),
  runId: uuid("run_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const callListItems = hq.table(
  "call_list_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => callLists.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id"),
    channel: text("channel").notNull(), // phone | visit | event | introduction
    talkingPoints: text("talking_points").notNull(),
    outcome: text("outcome").notNull().default("pending"), // pending | no_answer | call_back | meeting | interested | not_interested | wrong_number
    outcomeNote: text("outcome_note"),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("call_list_items_list_idx").on(t.listId)],
);

// Outreach history: calls, visits, meetings, events and emails, by the owner or an agent.
export const activities = hq.table(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id"),
    kind: text("kind").notNull(), // call | visit | meeting | event | email_in | email_out | note
    summary: text("summary").notNull(),
    by: text("by").notNull(), // owner | <agent id>
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("activities_company_idx").on(t.companyId, t.at)],
);

// ---------------------------------------------------------------------------
// Phase 4d: Delivery & PM (projects start empty; the owner adds them)
// ---------------------------------------------------------------------------

export const projects = hq.table("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  clientName: text("client_name").notNull(),
  companyId: uuid("company_id"),
  clientEmail: text("client_email"), // where status updates go (always through approval)
  scope: text("scope"),
  status: text("status").notNull().default("active"), // planning | active | on_hold | done | cancelled
  startDate: text("start_date"), // YYYY-MM-DD
  dueDate: text("due_date"),
  valueQar: numeric("value_qar", { precision: 12, scale: 2 }), // set by the owner only
  repos: jsonb("repos").$type<string[]>().notNull().default(sql`'[]'::jsonb`), // owner/name on GitHub
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const milestones = hq.table(
  "milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    dueDate: text("due_date"), // YYYY-MM-DD (Qatar)
    status: text("status").notNull().default("todo"), // todo | in_progress | done
    paymentQar: numeric("payment_qar", { precision: 12, scale: 2 }), // owner only
    paid: boolean("paid").notNull().default(false),
    doneAt: timestamp("done_at", { withTimezone: true }),
    alertsSent: jsonb("alerts_sent").$type<string[]>().notNull().default(sql`'[]'::jsonb`), // 7d | 3d | 1d | overdue
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("milestones_project_idx").on(t.projectId), index("milestones_due_idx").on(t.dueDate)],
);

export const requirements = hq.table(
  "requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    ref: text("ref").notNull(), // R1, R2…
    text: text("text").notNull(),
    status: text("status").notNull().default("open"), // open | done | dropped
    source: text("source").notNull().default("scope"), // scope | change_request
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("requirements_ref_uq").on(t.projectId, t.ref)],
);

export const changeRequests = hq.table("change_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  requestedBy: text("requested_by"),
  impact: text("impact"), // time / cost impact, in words; a price only from the owner
  status: text("status").notNull().default("logged"), // logged | accepted | declined | done
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type QaItem = { area: string; check: string; status: "pending" | "pass" | "fail" | "na"; note: string | null };

export const qaChecklists = hq.table("qa_checklists", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  release: text("release").notNull(),
  items: jsonb("items").$type<QaItem[]>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const risks = hq.table("risks", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  likelihood: text("likelihood").notNull(), // low | medium | high
  impact: text("impact").notNull(), // low | medium | high
  mitigation: text("mitigation"),
  status: text("status").notNull().default("open"), // open | closed
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Phase 5: KPI snapshots (definitions live in lib/kpis; targets are the owner's)
// ---------------------------------------------------------------------------

export const kpiSnapshots = hq.table(
  "kpi_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    day: text("day").notNull(), // YYYY-MM-DD (Qatar), the window ends that day
    value: numeric("value", { precision: 14, scale: 2 }), // null = not enough data
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("kpi_snapshots_uq").on(t.key, t.day)],
);

export const kpiTargets = hq.table("kpi_targets", {
  key: text("key").primaryKey(),
  target: numeric("target", { precision: 14, scale: 2 }).notNull(),
  updatedAt: updatedAt(),
});
