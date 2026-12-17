# Odysense HQ: architecture

Status: proposed, 2026-12-16. Read with `docs/BRIEF.md` (the corrected brief) and `docs/PLAN.md` (the build plan).
Nothing here is built yet; Phase 1 starts after the owner approves the plan.

---

## 1. Phase 0 audit: what exists, what HQ reuses, what's missing

| Area | What exists today | HQ decision |
|---|---|---|
| Hosting | Vercel team `odysense-technologies-projects`, **Hobby** plan, one project (`odysense-website`) | New project `odysense-hq` in the same team. **Stays on Hobby** (owner, 2026-12-16): one daily cron + durable scheduler; repo made **public** so Vercel's Git integration deploys it (2026-12-16). |
| Website repo | `odysense-technologies/odysense-website`, Next.js 16.5, **public** | The Website Manager works on it through PRs. Making it private also needs Pro. |
| Database | Neon Postgres via Vercel Marketplace (`DATABASE_URL` / `POSTGRES_URL`): `leads`, live-game rooms | **Reuse Neon:** HQ uses the spare, unused Neon store already in the Vercel team (`neon-coffee-cloud`), with every table in its own Postgres schema `hq`. Migrations run only in production builds; previews get no database. Read-only role on the website DB for `leads`. |
| Auth | None (the leads page uses one password, `LEADS_PASSWORD`) | **Better Auth**: magic link + TOTP, single owner. |
| Email sending (site) | Resend, domain `odysense.com` verified, `CONTACT_FROM` set | Reuse Resend **only** for HQ login magic links. Business email goes through Zoho. |
| Business mailbox | Zoho Mail; `sarah.ali@odysense.com` (Sarah Ali, a real team member); IMAP enabled; MX/SPF/DKIM ok; **DMARC not visible in public DNS yet** (2026-12-16) | IMAP/SMTP via `MailProvider`; app password still needed. |
| WhatsApp | WASL (own product). `WASL_SECRET` on `odysense-website` (production). Sends from the default number +974 7205 2383. Docs read. | HQ gets its own key. WASL adds HMAC webhook signing (`docs/wasl-webhook-signing.md`). |
| GitHub | Claude Code sessions only. No token for apps, no Claude Code Action | Fine-grained token (`GITHUB_TOKEN`) + Claude Code Action on the website repo. |
| Search Console | Service account key in the Claude cloud environment (`GSC_SERVICE_ACCOUNT_B64`), Full user | Copy the key to HQ under the same name (Claude sets it via the Vercel API, never printed). |
| GA4 | Tag `G-XXE190R73Z` on the site; property **324711387** | Same service account, now a Viewer; Data API enabled. **Verified 2026-12-16** (a 28-day report returned data). |
| PageSpeed | Key created by the owner, restricted to the PageSpeed Insights API | `PAGESPEED_API_KEY` in HQ. |
| Anthropic | No key in Vercel | Owner pastes `ANTHROPIC_API_KEY` into the HQ project. |
| Prospecting | Sellbird on the owner's PC (research only) | CSV import into the Pipeline; no AGPL code in HQ. |
| Design system | odysense.com tokens and fonts | Reused (Tailwind theme mapped to the same tokens). |

---

## 2. Repo and deployment: why a separate app

**Decision: separate private repo `odysense-hq`, separate Vercel project, `hq.odysense.com`.**

| Option | For | Against |
|---|---|---|
| Same project as the website | One deploy | The inbox, agent controls and secrets would ship with a public site whose repo is public. Any website bug or dependency issue becomes an HQ incident. **Rejected.** |
| Monorepo | Shared types | The website repo is public; HQ code (prompts, security logic) shouldn't be. Website deploys would rebuild on HQ changes. **Rejected.** |
| **Separate repo + project** | Separate secrets, deploys, access and blast radius. HQ can be locked down (no public pages at all) | Two projects to maintain; website data reached over a read-only DB role and the GitHub API. **Chosen.** |

How HQ touches the website: only through (a) GitHub PRs that the owner approves, and (b) a read-only database role for leads.
Nothing in HQ can write to the website's database or deploy it directly.

---

## 3. System overview

```
 Owner ── WhatsApp ──► WASL ──webhook──► /api/wasl/webhook (HMAC) ─┐
   │                                                              │ hard commands (STOP ALL, PAUSE …) handled
   └── browser (magic link + TOTP) ──► HQ portal (Next.js)        │ before any model call
                         │  chat (SSE stream)                      ▼
                         └──────────────► CEO agent workflow ◄── Vercel Cron (briefs, checks)
                                               │ tasks / handoffs (DB)
          ┌──────────────┬──────────────┬──────┴───────┬──────────────┐
       Sales         Marketing         BD           Delivery       Website Mgr
     (web tools)   (GSC, GA4, PSI)  (Zoho IMAP)   (GitHub read)   (GitHub PRs)
          │              │              │              │              │
          └──────── every model/tool call = durable step, logged, costed, kill-switch checked ───────┘
                                               │
               Neon Postgres (HQ) · Vercel Blob · Anthropic API (claude-opus-5-5 + web tools)
               Outbound side effects only via: sendEmail(case), sendWhatsAppToOwner(), mergePR(approval)
```

---

## 4. Agent runtime

**Stack:** Workflow SDK (`workflow` 5.12) with `"use workflow"` / `"use step"`, AI SDK 7 (`ai` 7.1) `streamText`,
`@ai-sdk/anthropic` 4.0 as the model provider.

**Decision (Phase 2): HQ runs its own small agent loop instead of `@ai-sdk/workflow`'s `WorkflowAgent`.** The workflow calls one
step per model call (`lib/agents/loop.ts` → `modelStep`) and one step per tool call (`toolStep`); tools are offered to the model
without an `execute`, so nothing runs except through `toolStep`. This keeps the guard, the allowlist check, input validation,
cost recording and logging visibly at the start of every single call, and lets the same functions be tested directly with a
scripted model. `WorkflowAgent` remains an option if the loop needs features it adds (for example its tool-approval support).

- **One run = one workflow.** Triggers: `cron | task | inbound_email | whatsapp | chat | manual | handoff`. A run loads the agent's
  current prompt version, tool allowlist and limits, then runs the `WorkflowAgent` loop. Each model call and each tool call is its
  own step, so a crash or redeploy resumes from the last finished step.
- **Guard on every step.** Every model call and tool call goes through one wrapper:
  1. `assertRunnable(agentId, runId)`: reads `system_state.halted`, the agent's `status`, and the run's `cancel_requested`. If any
     blocks, it throws `RunCancelled` and the run ends as `cancelled`.
  2. Budget check (§7): refuses the call if it would exceed the run, daily or monthly limit.
  3. Allowlist check (tools only): the tool must be on the agent's allowlist in the DB. The registry, not the prompt, decides.
  4. Zod-validate the input; execute; Zod-validate the output; redact secrets; write `agent_events`.
- **STOP ALL:** sets `system_state.paused = true`, marks every active run `cancel_requested`, cancels in-flight runs through the
  Workflow API, and makes every cron handler return early. Effect: no new model or tool call starts after the flag is set (the
  in-flight HTTP call to Anthropic finishes, but its result is discarded and no tool runs). Same handler for the portal button
  and the WhatsApp command. **Stopping needs only the signed-in, TOTP-verified session plus a confirm click; resuming needs a
  fresh authenticator code** (decision in Phase 1: in an emergency, stopping must be one click, and stopping can't cause harm,
  while restarting can). Runs stopped by STOP ALL stay stopped after a resume.
- **Pause / Stop / Resume per agent:** Pause sets `status = paused` (the current step finishes, the next guard check stops the run,
  crons skip the agent). Stop also cancels in-flight runs. Resume sets `active`.
- **Approvals don't hold a run open (decision, Phase 3).** A tool that needs approval creates an `approvals` row and the run ends.
  The owner's decision is recorded with the reason; agents read decisions with `list_approvals` before proposing again, and
  emails are sent by `sendEmail()` when the owner presses Send. This keeps every run short and costs nothing while the owner
  thinks; Workflow hooks remain an option where a run must resume mid-task.
- **Scheduling on Vercel Hobby.** Hobby crons run once a day at an imprecise minute, so HQ has **one** cron (03:05 UTC) that
  starts the day's **scheduler workflow**. It `sleep()`s until each exact time (07:45 brief, 12:00 check, 17:30 summary, Sunday
  08:00 weekly report, all Asia/Qatar) and starts those runs; the **inbox loop** (poll Zoho, `sleep("5m")`, repeat) is a second
  durable workflow that the scheduler restarts if it isn't running. Workflow sleeps use no compute. Both check the kill switch
  before starting anything. On Pro, the same entry points can be called by ordinary crons instead.
- **Agents talk only through tasks.** Handoffs are rows (`tasks`, `handoffs`, `task_comments`); a new task assigned to an agent
  triggers its run. No agent can call another agent's tools.
- **Memory.** Per-agent working notes (`agent_notes`) plus the shared Knowledge Base (Postgres full-text + pgvector). Long chats are
  summarised into notes rather than replayed.
- **Untrusted content.** Emails, web pages, search results and attachments are wrapped in delimited blocks
  (`<untrusted source="email" id="…">…</untrusted>`), every system prompt says to treat them as data and report injection attempts
  to the CEO, and the tools that act externally are approval-gated regardless of what the model asks for.
- **Idempotency.** Every side-effect tool takes an idempotency key (`<runId>:<stepId>`), stored with its result; WASL also receives
  it as `Idempotency-Key`. Retries return the stored result instead of acting twice.

### Model settings (Claude Opus 5.5)
- Model id `claude-opus-5-5` for all six agents and triage (changeable per agent in the portal; mechanical jobs only may move to a
  cheaper model later, owner decision).
- Thinking is always on (adaptive); depth is set with **`effort`** per agent (default `high` for CEO, BD, Website Manager;
  `medium` for triage and summaries). Opus 5.5 would otherwise default to `medium`.
- No forced `tool_choice` (rejected by Opus 5.5): tools use `auto` with strict schemas.
- Refusals: check `stop_reason`; HQ opts into Anthropic's server-side `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`),
  and logs which model answered.
- **Prompt caching:** the system prompt + tool definitions are stable per prompt version and marked for caching; volatile data
  (time, task, email) goes after the cached prefix. The cost meter reads cache reads separately.
- **Web tools:** `web_search_20260318` and `web_fetch_20260318` (Anthropic server tools via `@ai-sdk/anthropic`), with `max_uses`
  per call and a blocked-domains list (e.g. linkedin.com for scraping). Versions live in one config file.

---

## 5. Approvals and the single send path

| Action | Where it's approved | Enforcement |
|---|---|---|
| Any email (reply, follow-up, outreach, proposal) | **Portal only**, owner presses **Send** on the case | `sendEmail(caseId)` is the only code that imports the SMTP client. It loads the case, requires `status = approved` by the owner session, recomputes SHA-256 over the canonical payload (from, to, cc, bcc, subject, html, text, attachment SHA-256s) and refuses on mismatch. Editing creates a new payload hash and needs a new Send. A lint rule fails the build if anything else imports `nodemailer`. |
| Proposal / quotation to a client | Portal only | Same path; price lines highlighted; prices outside KB ranges flagged. |
| Website PR merge | Portal only | `mergePR(approvalId)` checks the approved head SHA equals the PR's current head SHA. |
| Internal decisions (task priorities, agent config proposals, report sign-off) | Portal or WhatsApp `APPROVE <code>` | Code is single-use, owner-number only, expires (default 72h). |
| Spending money, sign-ups, accepting terms | Not possible | No such tools exist; agents can only recommend. |

**Implementation (Phase 3a):** `lib/approvals` (create, approve with the hash the owner saw, edit → new hash, reject with
reason, snooze, expire after 72h) and `lib/email/send.ts` (`sendEmail`): status must be `approved`; the stored payload is
re-hashed and must equal the approved hash; an atomic `approved → sending` claim makes a double Send send once; the Message-ID is
`<hq-<approval id>@domain>`; attachments are re-hashed from Blob before sending; outreach is capped at 10 a day. An ESLint rule
and a unit test fail if any other file imports `nodemailer`.

**Outreach cases** (Sales/BD → owner): evidence (who, why, consent source and date), the draft, the contact's history and the
suppression check result. The owner edits if needed and presses Send. One case = one email to one person. Safety cap 10/day.

---

## 6. WhatsApp via WASL

- **Authentication (2026-12-16):** WASL can't sign webhooks yet, so HQ accepts a long secret key in the webhook URL
  (`?key=`, `WASL_WEBHOOK_TOKEN`) and switches to the HMAC signature below when WASL sends one.
- **Inbound:** WASL forwards `message_received` events to `POST https://hq.odysense.com/api/wasl/webhook`. The handler verifies
  `X-WASL-Signature` / `X-WASL-Timestamp` (HMAC-SHA256 with `WASL_WEBHOOK_SECRET`, constant-time compare, 5-minute window; spec in
  `docs/wasl-webhook-signing.md`), validates the payload (Zod), normalises `message.from` (WASL sends digits without `+`), dedupes
  by `message.id`, stores it, acks within a second and starts a workflow. Senders other than `OWNER_WHATSAPP_NUMBER` are ignored;
  only metadata (time, hashed number, type) is logged, never the text, since customers may write to the same WASL number.
- **Hard commands** (parsed before any model call, case-insensitive): `STOP ALL`, `RESUME ALL`, `PAUSE <agent>`,
  `RESUME <agent>`, `STATUS`, `APPROVE <code>`, `REJECT <code> <reason>`, `HELP`.
- **Outbound:** `sendWhatsAppToOwner()` uses `POST /messages-send` while the 24-hour window is open (last owner message < 24h ago,
  with a safety margin), otherwise `POST /messages-send-template`. Long texts are split at paragraph boundaries; 429 is retried
  with backoff; `402 insufficient_credits` raises an alert in the portal.
- **One thread:** WhatsApp and portal chat messages go into the same `messages` table with a `channel` field.
- **Templates** (submitted to Meta by the owner; names in env `WASL_TEMPLATE_*`): `hq_morning_brief`, `hq_approval_request`,
  `hq_urgent_alert`, `hq_weekly_report`, `hq_update_waiting`. Category Utility, English, URL button
  `https://hq.odysense.com/go/{{1}}` (the button has its own `{{1}}`, separate from the body's). The full texts are in
  `docs/whatsapp-templates.md`.
- **Number:** HQ sends from the WASL default number **+974 7205 2383** to the owner's number (different numbers, so this works).

---

## 7. Budgets and cost

- Every model call records input, output, cache-write and cache-read tokens, web search/fetch counts, model and the USD cost
  computed from `model_prices` (seeded with Anthropic list prices; Opus 5.5: USD 4 / 20 per million input/output tokens,
  0.20 per million cached input).
- Limits (editable on the **Budget** page): global monthly cap, per-agent daily and monthly caps, max steps per run, max tool calls
  per run, max runs per day per agent, alert thresholds (50/80/100%).
- Breach: the agent is auto-paused, `budget_breach` is logged, the CEO is told, and the owner gets the `hq_urgent_alert` template.
  At the global cap every agent pauses; only hard commands and the owner chat keep working.
- **Starting cap: USD 20 a month** (owner, 2026-12-16). Split: CEO 6, BD 5, Marketing 3, Sales 3, Website 2, Delivery 1; the
  owner changes it on the Budget page.
- What USD 20 buys (estimate, not a quote): a typical agent task is USD 0.03–0.15 with caching. Fixed routines take about USD 3–4 a
  month (22 morning briefs, 4 weekly reports, triage of ~100 emails), leaving roughly 100–200 working tasks a month.
- To stretch it, the code never calls the model when there's nothing to do: empty inbox polls, quiet midday checks and unchanged
  KPI snapshots are plain database queries. Effort defaults to `medium`; `high` only for client-facing drafts, proposals and PR
  specs. Web search/fetch are capped per run (`max_uses`) and per day. Agents pause when their share runs out, and the owner can
  raise a limit from the Budget page or WhatsApp.

---

## 7b. Knowledge base and agent tasks (Phase 3c)

- `kb/*.md` + `kb/prices.json` seed `kb_docs` (versioned in `kb_versions`) and `kb_prices`. A seed update changes a document only
  while the seed is its last author. Search is Postgres full-text (`websearch_to_tsquery`); embeddings can come later.
- `assignTask()` creates a task with its links (`task_links`: thread, lead, follow-up) and starts `workflows/agent-task.ts` for
  autonomous agents (BD in Phase 3). Same guarded loop as the CEO, one step per model and tool call, max 3 runs per task.
- BD's `draft_email` derives recipients from the thread or lead (no recipient field exists), threads the reply
  (`In-Reply-To`/`References`), refuses when Sarah already answered or a draft is already waiting, and attaches quote files.

---

## 8. Email (Zoho)

- `MailProvider` interface: `listNew(since)`, `fetchMessage(uid)`, `send(payload)`, `markSeen(uid)`. Implementation
  `ZohoImapSmtp` (imapflow + mailparser + nodemailer). A Zoho REST/OAuth implementation can replace it later.
- Polling every 5 minutes with the durable inbox loop (§4). Both **INBOX** and **Sent** are read: Sarah Ali (a real person)
  also answers mail herself, so if she has already replied in a thread, the agent drops its pending draft instead of duplicating
  her. Emails the agent drafts are signed by Sarah and still need the owner's Send.
- Triage (lead / client / vendor / spam / newsletter / other) is a model step with a strict schema; threads are matched by
  `Message-ID` / `In-Reply-To` / `References`. Attachments go to Vercel Blob with their SHA-256.
- Website form leads are pulled through the website's password-protected leads API (`/api/leads/`, action `list`) rather than a
  database role: no change to the website, and HQ only ever lists. Leads from email and the website share one `leads` table.
- DNS: MX/SPF/DKIM ok for Zoho. DMARC (`_dmarc` TXT, `v=DMARC1; p=none; …`) was added by the owner but doesn't show in public DNS
  yet (2026-12-16: the zone serial still dates from 2026-10-28, so the change may not have been saved); tighten to quarantine later.

---

## 9. Environment variables

| Variable | Set by | Notes |
|---|---|---|
| `DATABASE_URL` | Neon integration on the HQ project | HQ database (pooled). |
| `WEBSITE_DATABASE_URL_RO` | Claude (creates a read-only role on the website DB) | `SELECT` on `leads` only. |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Claude (generated) | `https://hq.odysense.com`. |
| `OWNER_EMAIL`, `OWNER_WHATSAPP_NUMBER` | Claude (from the owner's answers) | Only these can log in / command. |
| `RESEND_API_KEY`, `AUTH_EMAIL_FROM` | Owner pastes the key (or a new restricted key) | Magic links only. |
| `ANTHROPIC_API_KEY` | **Owner** | |
| `WASL_API_BASE_URL` | Claude | From the WASL docs. |
| `WASL_SECRET` | **Owner** | HQ's own WASL key. |
| `WASL_WEBHOOK_SECRET` | **Owner** (generated by WASL) | Required: unsigned webhooks are rejected. |
| `WASL_TEMPLATE_MORNING_BRIEF`, `…_APPROVAL_REQUEST`, `…_URGENT_ALERT`, `…_WEEKLY_REPORT`, `…_UPDATE_WAITING` | Claude | Optional: only if Meta approves a template under a different name (defaults are the `hq_*` names). |
| `OWNER_NAME` | Claude | First name used in template greetings ("Good morning …"). |
| `SMTP_HOST`, `SMTP_PORT`, `IMAP_HOST`, `IMAP_PORT` | Claude | Zoho: `smtppro.zoho.com:465`, `imappro.zoho.com:993`. |
| `WEBSITE_LEADS_PASSWORD` | Owner | The website's `LEADS_PASSWORD`, so HQ can read website leads through `/api/leads/` (`WEBSITE_LEADS_URL` overrides the URL). |
| `SMTP_USER`, `IMAP_USER`, `MAIL_FROM_BD` | Claude | The BD mailbox and the sender shown on drafts (`Sarah Ali <…>`). |
| `WASL_WEBHOOK_TOKEN` | Claude (generated) | Secret key in the WASL webhook URL, used while WASL can't sign webhooks. Shown to the owner only in Settings. |
| `HQ_WORKDAYS` | Optional | Days the brief, midday and end-of-day jobs run (default `0,1,2,3,4` = Sunday to Thursday). |
| `HQ_FAKE_MODEL` | Tests only | `1` swaps in a scripted model for local and CI tests. Ignored when `VERCEL_ENV=production`. |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | Claude (host/port/user), **owner** (app password) | `imappro.zoho.com`, 993. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Same | `smtppro.zoho.com`, 465. |
| `MAIL_FROM_BD` | Claude | `Sarah Ali <sarah.ali@odysense.com>`. |
| `GITHUB_TOKEN`, `WEBSITE_REPO` | **Owner** (token); Claude (`odysense-technologies/odysense-website`) | Fine-grained, website repo only. |
| `GSC_SERVICE_ACCOUNT_B64`, `GSC_SITE_URL` | Claude (copied from the Claude environment, never printed) | Same names as today. |
| `GA4_PROPERTY_ID` | Claude | `324711387`. |
| `PAGESPEED_API_KEY` | **Owner** | Restrict it to the PageSpeed Insights API. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob integration | |
| `CRON_SECRET` | Claude (generated) | Vercel sends it to cron routes. |
| `ENCRYPTION_KEY` | Claude (generated) | AES-256-GCM for any stored credential/token. |
| `WORKFLOW_APPROVAL_SECRET` | Claude (generated) | HMAC for `WorkflowAgent` tool approvals. |

Secrets are only ever pasted into Vercel → Project → Settings → Environment Variables (Sensitive). None are committed or logged.

---

## 10. Data model (Drizzle, Neon)

Core: `system_state`, `agents`, `agent_prompt_versions`, `agent_schedules`, `agent_notes`, `runs` (trigger, status,
`cancel_requested`, cost), `run_steps`, `agent_events`, `usage_costs`, `model_prices`, `budgets`.
Work: `tasks`, `task_comments`, `handoffs`, `messages` (owner↔CEO thread, `channel`), `approvals` (type, payload, `payload_hash`,
status, code, `expires_at`, `decided_by`, `decided_via`, edits), `outreach_cases`.
Email: `email_accounts`, `email_threads`, `email_messages`, `attachments` (Blob URL + SHA-256).
CRM: `companies`, `contacts` (`consent_source`, `consent_at`), `leads` (score, reasoning, stage), `call_lists`, `suppression_list`.
BD: `proposals`, `proposal_versions`.
Delivery: `projects`, `milestones`, `requirements`, `change_requests`, `qa_checklists`, `risks`.
Website/SEO: `website_changes` (PR, head SHA, preview URL, checks), `seo_keywords`, `seo_snapshots`, `aeo_checks`, `content_items`.
KPIs and KB: `kpi_definitions`, `kpi_snapshots`, `knowledge_docs` (+ `knowledge_chunks` with pgvector embeddings), `audit_log`.

Embeddings: Anthropic has no embeddings API, so retrieval starts with Postgres full-text search; pgvector embeddings are added in
Phase 4 with an embeddings provider the owner approves (it is a new vendor, so it's his call).

---

## 11. Auth and security

- Better Auth: magic link (Resend) restricted to `OWNER_EMAIL`, TOTP required before any page loads, sessions 12h, a fresh
  TOTP code for RESUME ALL, approvals over a threshold and Send (STOP ALL needs only the session; see §4).
- Every route handler and server action checks the session server-side; no public pages besides login.
- Security headers (CSP, HSTS, frame-ancestors none), CSRF protection on mutations (same-site cookies + origin check), rate limits on
  login, webhook and API routes.
- Secrets redacted before logging (known env values + token patterns). Stored credentials encrypted with `ENCRYPTION_KEY`.
- `audit_log` records every human action (approvals, sends, config changes, stops) with session and IP.

---

## 12. Website Manager flow

1. **Content edits:** branch + commits through the GitHub API, PR opened with a summary. The agent follows the website repo's
   `CLAUDE.md` (Arabic twin, design system, SEO and approval rules).
2. **Code changes:** a GitHub issue with a precise spec tagging `@claude`; the Claude Code Action (only responds to users with write
   access) opens the PR; the agent reviews it against the spec.
3. Vercel builds the preview; HQ runs checks: Vercel status, PageSpeed on the preview, broken links, titles/descriptions/canonical,
   and a scan for the hard rules (CBQ, founding year, Office 317-04, SEO pricing).
4. Approval card with the diff, preview link and check results. Merge only via `mergePR(approvalId)` after the owner approves.

---

## 13. Alternatives considered

- **Anthropic Managed Agents** (Anthropic hosts the agent loop and a sandbox; beta; bills session runtime on top of tokens). Not
  chosen: the brief specifies Vercel Workflows, and the kill switch, budgets and approval hooks need to sit next to HQ's own
  database. Worth revisiting if the Workflow route proves heavy.
- **Supabase** for DB/auth/realtime: not chosen; the company already uses Neon and the brief says not to add services.
- **Vercel AI Gateway:** not needed now; direct Anthropic keeps the server-side fallback and web tools simple. Can be added later.

---

## 14. Decisions

Decided 2026-12-16: stay on Vercel Hobby for now; WASL sends from +974 7205 2383; WASL adds HMAC webhook signing; BD emails are
signed by Sarah Ali (real person); AI budget USD 20/month.

The repo is public so Vercel Hobby can deploy it: never commit secrets, tokens, personal details or client data; all of it lives
in env vars or the database. Hobby is meant for non-commercial use; Pro is the clean fix later.

Open:
1. Embeddings provider for the Knowledge Base (Phase 4; full-text search until then).
