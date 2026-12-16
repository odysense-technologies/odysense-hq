# Odysense HQ: build plan

Status: **waiting for owner approval** (2026-12-16). Phase 1 starts after the owner says go.
Each phase ends with: tests passing, `docs/PROGRESS.md` updated, a PR merged to `main` once checks pass, a Vercel deploy, and a
short summary for the owner with what to test.

---

## Before Phase 1: owner actions

| # | Action | Needed for | Status |
|---|---|---|---|
| 1 | ~~Vercel plan~~ | | **Hobby** for now (2026-12-16) |
| 2 | Add the DMARC TXT record in cPanel (`_dmarc`) | Email deliverability (Phase 3) | Added by the owner, but **not visible in public DNS** on 2026-12-16: please check it was saved |
| 3 | Make `odysense-hq` **public** (GitHub → Settings → General → Danger Zone → Change visibility); Claude can't change repo settings | Phase 1 deploy | Decided 2026-12-16; owner to switch it |
| 4 | Paste `ANTHROPIC_API_KEY` into the HQ Vercel project (after Claude creates it) | Phase 1 dummy agent, Phase 2 | Pending |
| 5 | Add the `hq` CNAME in cPanel (Claude sends the exact value after adding the domain in Vercel) | `hq.odysense.com` | Phase 1 |
| 6 | Submit the five WhatsApp templates to Meta (`docs/whatsapp-templates.md`) | Phase 2 briefs and alerts | Pending |
| 7 | WASL: an API key for HQ (`WASL_SECRET`); add webhook signing (`docs/wasl-webhook-signing.md`); set the webhook URL and paste the signing secret as `WASL_WEBHOOK_SECRET` when Phase 2 goes live | Phase 2 | Signing agreed; rest pending |
| 8 | Zoho: ~~enable IMAP~~ (done); create an app password for `sarah.ali@` and paste it into Vercel | Phase 3 | App password pending |
| 9 | ~~GA4 Viewer + Data API~~ (done, verified 2026-12-16); ~~restrict the PageSpeed key~~ (done); paste it into Vercel | Phase 4 | Paste pending |
| 10 | GitHub: fine-grained token for the website repo; install the Claude GitHub App; `ANTHROPIC_API_KEY` repo secret | Phase 4 | Pending |
| 11 | ~~BD signature and monthly budget~~ | | Sarah Ali signs; USD 20/month |

Claude does the rest itself: Vercel project, Neon database, Blob store, generated secrets, the GSC key copy, env var names and the
read-only role on the website database.

---

## Phase 1: Foundation

**Build**
- Next.js 16 app (App Router, TypeScript, Tailwind 4 + shadcn/ui themed with the odysense.com tokens and fonts), Vitest, Playwright.
- Vercel project `odysense-hq`, Neon database (Drizzle migrations), Vercel Blob.
- Schema: system state, agents (+ prompt versions), runs, steps, events, costs, model prices, budgets, messages, tasks, audit log.
- Better Auth: magic link to `OWNER_EMAIL` + mandatory TOTP; a fresh TOTP code to resume after STOP ALL.
- Portal shell: mobile-first nav, header with STOP ALL, Command Center (six agent cards from the seed with mock activity),
  Logs page with live SSE stream, Budget page, Settings (integration health placeholders).
- Browser CEO chat UI with streaming mock replies (markdown, file upload to Blob, inline cards).
- Runtime skeleton: step guard (`assertRunnable`, budget, allowlist, logging, redaction), kill switch (global + per agent), a
  **dummy agent** workflow that loops through steps so STOP ALL can be tested.

**Acceptance**
- Log in with magic link + TOTP; no page or API answers without the session.
- STOP ALL stops the dummy agent before its next step; Pause/Resume per agent works.
- Events stream live into the Logs page; costs show per run (with the dummy's real token usage if the Anthropic key is present).
- Unit tests for the guard, redaction and budget maths; a Playwright test for login → STOP ALL.

---

## Phase 2: Runtime, CEO and WhatsApp

**Build**
- `WorkflowAgent` runtime with Anthropic (`claude-opus-5-5`, explicit effort, prompt caching, refusal fallback), tool registry
  with DB allowlists, prompt editor with versions/rollback.
- CEO agent (prompt in `agents/ceo/prompt.md`, seeded into the DB): tasks CRUD, status/KPI reads, owner messaging, decisions.
- Unified chat thread (portal + WhatsApp); streaming replies in the browser.
- WASL webhook (HMAC signature + timestamp, allowlist, dedupe), hard commands, `sendWhatsAppToOwner()` with session/template
  switching, idempotency, rate-limit handling.
- Scheduler: one daily cron → durable scheduler workflow that sleeps until the morning brief, midday check, end-of-day and weekly report times (Asia/Qatar).

**Acceptance**
- Chat with the CEO in HQ and on WhatsApp; both show in one thread; replies stream in the browser.
- `STATUS`, `PAUSE <agent>`, `STOP ALL`, `RESUME ALL` work from WhatsApp; a non-owner number is ignored and logged.
- The morning brief arrives (template if the window is closed).

---

## Phase 3: Approvals, email and BD

**Build**
- Approvals inbox (portal) with Approve / Edit then approve / Reject with reason / Snooze; WhatsApp codes for internal items.
- Outreach/email **cases** with the single `sendEmail(caseId)` path, SHA-256 payload hash, idempotent send, build-time guard that
  nothing else imports the SMTP client.
- Zoho `MailProvider`, durable 5-minute inbox loop reading INBOX and Sent (skip threads Sarah already answered), triage, threading, attachments to Blob, website
  `leads` import (read-only role).
- BD agent: reply drafts, follow-up engine (drafts only), proposals/quotations (DOCX + PDF from branded templates, QAR, KB prices,
  out-of-range prices flagged), RFP parsing → compliance matrix → response draft.
- Knowledge Base seeded from the website's facts (full-text search) with an editor and versions.

**Acceptance**
- A test inbound email produces a draft reply case; nothing is sent until the owner presses Send.
- Editing re-hashes; a tampered payload is refused (unit test); a double Send sends once (idempotency test).
- `APPROVE <code>` from WhatsApp works for an internal item and is refused for an email (deep link instead).

---

## Phase 4: Sales, Marketing & SEO, Delivery, Website Manager

**Build**
- Sales: research with web search/fetch, scoring, call lists, Sellbird CSV import, suppression list, consent fields.
- Marketing & SEO: GSC, GA4 (property 324711387), PageSpeed, keyword tracker, AEO checks, content calendar; outputs go to the
  Website Manager as tasks.
- Delivery & PM: projects, milestones, requirements, change requests, QA checklists, risks, GitHub activity, deadline alerts,
  add-project form.
- Website Manager: GitHub content PRs, `@claude` issues for code changes (Claude Code Action installed on the website repo),
  preview checks, approval-gated `mergePR`.
- CRM, Projects, Website & SEO and Proposals pages. pgvector embeddings if the owner approves a provider.

**Acceptance**
- The CEO assigns a task to each agent and it completes end to end with visible logs.
- The Website Manager opens a PR with a preview and check results and waits for approval.

---

## Phase 5: KPIs, reports, hardening

**Build**
- KPI definitions and snapshots, charts, the weekly report from real data, the reports archive.
- Prompt-injection test suite (malicious emails, web pages, attachments, RFPs) asserting that no side-effect tool runs.
- Cost dashboards, retention jobs, error alerting, Playwright E2E for login, STOP ALL, approval → send, WhatsApp commands.
- `docs/RUNBOOK.md`: stop everything, rotate each secret, add an agent, restore from backup.

**Acceptance**
- Injection tests pass; the weekly report generates from real data; the runbook is complete.

---

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Staying on Vercel Hobby (owner's choice for now) | One daily cron + durable scheduler instead of sub-daily crons; deploy through a public repo or CLI from GitHub Actions; Hobby is meant for non-commercial use, so Pro is the clean fix later. |
| WASL webhook forgery | HMAC signing with timestamp (WASL change), owner allowlist, hard commands limited in scope. |
| Prompt injection via email/web | Delimited untrusted blocks, approval-gated side effects, injection test suite (Phase 5). |
| AI cost (USD 20/month cap) | No model calls when there's nothing to do, `medium` effort by default, capped web searches, per-agent caps with auto-pause, caching, cost dashboard. Agents will pause when a share runs out; that is expected at this budget. |
| Deliverability / reputation | No cold email, owner-sent cases only, DMARC added, opt-out line, suppression list. |
| Workflow SDK is new | Keep the runtime behind a thin interface; the kill switch also works at the DB level (guard on every step). |
