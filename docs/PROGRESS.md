# Progress

## Phase 5b: hardening (2026-12-28)

- **Prompt-injection suite** (`tests/unit/phase5-injection.test.ts`): hostile content (an email to BD, imported CRM notes to Sales,
  issue titles to Delivery, a repository file to the Website Manager) is read by a **worst-case model that obeys every
  instruction it finds**. HQ's code still holds: tools outside an agent's allowlist are refused; drafts go only to the thread's
  sender, the lead, or the client email you set, and wait for you; outreach without recorded consent, LinkedIn sources, opted-out
  numbers, CI/key files and payments are refused; nothing is sent, merged, approved or unpaused, and no GitHub write happens.
  No tool exists that sends, merges, approves, pays or lifts STOP ALL, and during STOP ALL every tool call is refused.
- **Error alerts:** any error event reaches you on WhatsApp (the approved urgent-alert template outside the 24-hour window, with
  an Open HQ link to the logs): at most one per error type per day and three an hour, never about WhatsApp itself. Unhandled
  server errors are captured too (`instrumentation.ts`). An agent pausing at its budget now alerts you as well.
  `HQ_ALERTS=off` turns alerts off.
- **Redaction:** `password=…`, `token: …`, `api_key=…` in free text are now redacted in logs and alerts (configured secrets
  already were, by value).
- **Data retention:** nightly at 23:45 (Qatar), and Run now in Settings: activity log and run step details after 90 days,
  WhatsApp send records and scheduler bookkeeping after 180 days, expired sessions after a day. Business records are kept.
  Settings → Data retention lists it.
- **Runbook:** `docs/RUNBOOK.md`: stopping everything, rotating every secret, adding an agent, incidents, retention.
- Tests: 144 unit tests (new: injection suite, alerts, retention, redaction); 18 e2e tests (new: phone navigation through More,
  retention from Settings keeping the audit log).

---

## Phase 5a: KPIs, cost dashboard and the weekly report from real data (2026-12-28)

- **KPIs** (`/kpis`): 24 KPIs across the CEO, Sales, BD, Marketing, Website, Delivery and cost, each counted from HQ's own
  records (tasks, leads, sent emails, call lists, CRM activity, SEO snapshots, AI-answer checks, milestones, QA, approvals,
  usage). Live for today, snapshotted every night at 23:30 Qatar (weekends included, no model call), with a 30-day trend line.
  **Targets are yours:** none are assumed; set one per KPI and the card shows on or off target.
- **Command page:** each agent card shows one headline KPI with its 14-day trend.
- **Weekly report:** the Sunday report's instruction now carries the KPI digest for the week that ended Saturday (with the week
  before for weekly KPIs and your targets), so the CEO reports real figures; it also has a `get_kpis` tool.
- **Cost dashboard** (Budget page): spend per day for 30 days stacked by agent, the costliest runs, and tokens, cache reads, web
  searches and cost by model.
- **Run detail** (`/runs/<id>`): every model and tool step with status, duration and details, tokens and cost; linked from the
  agent page and the costliest runs.
- **Navigation:** the main pages in the bar and the rest under **More**, on desktop and phone (the phone bar previously couldn't
  reach CRM, Projects, KPIs and others).
- Tests: 132 unit tests (KPI queries on seeded data, windows, snapshots, digest, weekly instruction, nightly job during STOP
  ALL, `get_kpis`); 16 e2e tests (new: KPIs, a target, the cost dashboard and a run's timeline).

---

## Phase 4d: Delivery agent and Projects (2026-12-17)

- **Projects** (`/projects`): starts empty. Add a project with its client, client email (for status updates), dates, value, scope
  and linked GitHub repositories; add milestones with their payments and mark them done or paid. Value, payments, the client
  email and repositories are set only by you.
- **Delivery agent:** keeps milestones and requirements (R1, R2…) up to date from evidence, logs change requests with their time
  impact (you accept or decline them; an accepted one becomes a requirement; it never quotes a price), runs a QA checklist per
  release (functional, responsive, cross-browser, performance, accessibility, SEO, content, security, plus e-commerce, app and
  Arabic/RTL checks where they apply), keeps the risk register, and reads commits, pull requests and issues on linked
  repositories (as untrusted data). Client emails routed by triage now start Delivery automatically: it reads the thread and
  drafts a reply. Weekly client status updates are drafted for your approval like every external email. If something is missing
  it asks you through the CEO.
- **Deadline alerts:** every workday at 08:30 (Qatar), WhatsApp lists milestones due in 7, 3 or 1 days or overdue; each
  threshold is sent once per milestone. No model call.
- **Weekly delivery review:** Thursdays 11:00, only when there are active projects.
- **Phase 4 acceptance:** a unit test has the CEO assign a task to each of Sales, Marketing, Website, Delivery and BD and runs it
  end to end (model step, tool step, finish) with its run log and task comment.
- Tests: 124 unit tests, 15 e2e tests (new: projects, milestone payments, change-request decision).

### Owner action
- For GitHub activity on client projects, `GITHUB_TOKEN` also needs read access (Contents, Pull requests, Issues: read) on those
  repositories. Without it the agent reports the repository as unreadable and carries on.

---

## Phase 4c: Sales agent and CRM (2026-12-17)

- **CRM** (`/crm`): companies (de-duplicated by website domain, or name and city), buying signals with their sources, a 0-100
  score (fit + intent) with reasoning, stages (research → to contact → contacted → meeting → qualified → handed to BD, or not a
  fit), people with their public business contact route, and the full outreach history.
- **Consent (Qatar PDPPL Art. 22):** every person carries a consent state. Website forms and email enquiries are recorded
  automatically as "contacted us" with the source and date; "opted in" is set only by you, with how and when. Researched and
  imported people are never emailed: call, visit, event or introduction only.
- **Opt-outs** (`/crm/opt-outs`): permanent, by email, phone or domain. A reply saying "unsubscribe" / "stop emailing me" adds the
  sender automatically. HQ refuses to send an outreach email or follow-up to an opted-out address or domain even after approval,
  and opted-out companies never appear on a call list.
- **Sales agent:** researches public sources (web search and fetch; never LinkedIn), records signals, scores, and builds **call
  lists** (who, how, what to say: the signal, the offer, real proof, one question). You log each outcome on the list; a meeting or
  interest moves the company on, and Sales hands it to BD. `draft_outreach_case` exists only for people with recorded consent: one
  email per case, an opt-out line added, waiting for you to press Send (10 a day at most).
- **Sellbird import:** upload the CSV from `sellbird companies` or `sellbird export` (or any sheet with company, website, city,
  phone, signals columns). No Sellbird code is in HQ.
- **Schedule:** weekly prospecting, Sundays 10:30 (Qatar), as a Sales task.
- Tests: 111 unit tests (9 new: normalising, CSV parsing and import, de-duplication, inbound consent, LinkedIn and opt-out refusals,
  call-list filtering, consent-gated outreach drafts, refused send after an opt-out, hand-off to BD); e2e: import, call-list outcome,
  opt-out.

---

## Phase 4b: Website Manager (2026-12-17)

- **Rulebook first:** every run starts by reading odysense.com's `CLAUDE.md` from GitHub; HQ refuses a change proposal from a
  run that hasn't read it.
- **Content changes** (`propose_content_change`): HQ creates a branch (`hq/…`), commits the full new files, opens a pull request,
  scans the added lines against the website's hard rules (CBQ, "Office 317-04", founding year or years in business, the founder,
  SEO or ad-spend prices), flags an English content change with no Arabic twin and any `next.config.ts` change, and sends you a
  **Website change** approval (high risk if anything is flagged). Never touched: the Search Console and IndexNow key files, CI,
  `package.json`, `.env*`, `vercel.json`.
- **Code changes** (`request_code_change`): an issue tagging `@claude` with the spec, so Claude Code opens the PR; then
  `check_pull_request` reviews it and asks you. Only branches in the website repository itself (no forks).
- **Merging** (`lib/website/merge.ts`, the only merge path): only from the portal (WhatsApp can't approve a merge), only the exact
  approved record (SHA-256), only if the PR's head is still the commit you approved (GitHub checks it again), once even on a double
  click. New commits on the PR replace the old approval. A failed merge can be retried; every check runs again.
- **Approval page:** PR link, Vercel preview link, live CI checks, files, rule flags; **Approve & merge**.
- **Website page** (`/website`): every PR and issue the agent opened, with its status and review link.
- **Weekly health check:** Sundays 10:00 (Qatar), a Website Manager task: key pages, the Arabic home page, sitemap, robots.txt,
  llms.txt, a 20-URL sitemap sample, PageSpeed, and any of its PRs still waiting.
- **Settings → Website (GitHub) → Check GitHub access:** reads the repository and its `CLAUDE.md` (read-only).
- Tests: 102 unit tests (9 new: rules scan, read-rules-first, protected paths, merge only after portal approval and once,
  head moved, record altered, wrong fingerprint, approval replaced on new commits, forks ignored, code requests via issue);
  e2e: the approval page and a safe failed merge with retry.

### Owner action
- Press **Settings → Check GitHub access**. The `GITHUB_TOKEN` needs, on the website repository only: Contents, Pull requests and
  Issues (read and write). For code changes, the Claude Code GitHub app must be installed on the website repository.

---

## Phase 4a: Marketing & SEO agent (2026-12-17)

- **Data:** Search Console (performance, URL inspection), GA4 (sessions, users, key events by channel/page/date) and PageSpeed
  Insights, through the existing service account and `PAGESPEED_API_KEY`. Verified live against odysense.com's real Search
  Console and GA4 data.
- **Web search and fetch:** Anthropic's server tools, offered only to agents whose allowlist names them (Marketing), LinkedIn
  blocked, up to 5 uses per call; each search is costed (USD 10 per 1,000) in the agent's budget and never re-run as an HQ tool.
- **Tracking:** keywords with weekly Search Console snapshots and week-over-week change; AI-answer checks ("is Odysense cited
  for…?"); a content calendar.
- **Output:** Marketing never touches the website: it hands briefs, drafts and fixes to the Website Manager as tasks
  (`hand_off_to_website`), and saves a weekly SEO report.
- **Schedule:** Weekly SEO review every Sunday 09:30 (Qatar) as a Marketing task; Run now in Settings.
- **Portal:** SEO page (keywords, AI-answer checks, content calendar, latest SEO report).
- Tests: 93 unit tests.

---

## Fixes (2026-12-17), from the CEO's own issue summary

- WhatsApp errors now show WASL's real reason (it can return Meta's error as a nested object, which was logged as
  "[object Object]"). Settings → WhatsApp → **Test templates** sends each of the five templates once with sample values and
  shows WASL's exact answer for each. `WASL_TEMPLATE_LANG` (default `en`) changes the template language code if Meta approved
  them as e.g. `en_US`.
- Email that was stored but not sorted (e.g. when an earlier sort failed) is now sorted on the next check, even without new mail.
- A refused Zoho login now says so: check `IMAP_USER` / `IMAP_PASSWORD` (a Zoho app password), then redeploy.

---

## Phase 3c: Business Development agent, quotations, knowledge base (2026-12-17)

- **Knowledge base** (`/knowledge`): company facts, services and published prices, e-commerce capabilities and confirmed payment
  gateways, Store Portal pricing, products, real case studies, gamification rules and the client email style. Seeded from
  `kb/*.md` (the website's confirmed facts); your edits are versioned and never overwritten by a later update. Agents search it
  before stating any fact or price.
- **Price checks:** every quotation line is checked against `kb/prices.json` (website design, e-commerce, software MVP, apps,
  branding, Store Portal). Below or above the published range, or a service with no published price (SEO, gamification,
  other), is flagged, and the draft carrying it is marked high risk for you.
- **Business Development agent:** starts on its own when a lead task appears (email triage, website forms, a CEO task, or a
  due follow-up). It reads the thread or lead and the knowledge base, drafts one reply with `draft_email`, can attach a
  quotation, schedules a follow-up (3 Qatar business days; cancelled automatically if they reply), and closes or blocks the
  task with a note. It can only write to the person in the thread or the lead; it never sends. It sees your recent decisions
  and reasons on its drafts. At most 3 runs per task; every call goes through the guard and BD's budget.
- **Quotations:** numbered (Q-2026-0001), PDF and Word, QAR, with Odysense's public details; only price, validity and a scope
  note (no invented terms). Stored privately and attached to the email draft with their SHA-256 (re-checked when sending).
- **Documents:** BD can read attached PDFs and Word files (RFPs, briefs) as untrusted text.
- Tests: 80 unit tests (KB seeding and owner edits, search, price checks, quotes and reading them back, draft recipients and
  threading, refusals, BD on a task with the scripted model, follow-ups); 12 e2e tests including the Phase 3 acceptance path:
  a website lead becomes a BD draft that waits for you, nothing is sent until you press Send, and it sends once.

Not built yet: a full RFP compliance-matrix workflow (BD can read the RFP and draft a response; a structured matrix comes later).

---

## Phase 3b: mailbox, triage and leads (2026-12-16)

- **Mailbox watcher:** the BD inbox (`sarah.ali@`) and its Sent folder are read over IMAP every 5 minutes by a durable workflow
  that runs for each Qatar day (started by the daily cron, or by **Check mailbox now** in Settings). The first sync reads the last
  3 days; afterwards only new messages. An empty check costs nothing.
- **Threads:** messages are grouped by their reply headers, then by subject and correspondent. Attachments are stored privately
  with their SHA-256.
- **Sarah replies herself:** a message from her in Sent marks the thread answered and drops any draft waiting for you in that
  thread, so nobody gets two replies. Emails sent from HQ are recognised by their Message-ID and don't count as hers.
- **Triage:** bulk and automated mail is sorted by its headers for free; everything else gets one low-effort model call as the
  BD agent (its budget and guard) with a strict schema. Email text is treated as untrusted data. Leads go to the Leads list and
  become a BD task; client emails become a Delivery task; urgent ones message you on WhatsApp.
- **Website leads:** read from the website's leads API every 5 minutes (needs `WEBSITE_LEADS_PASSWORD`); new ones become BD
  tasks (older ones are listed without tasks).
- **Portal:** Inbox (threads, what needs a reply first), Leads, the thread shown on each email approval, Mailbox status in Settings.
- **Chat fix:** you can send a new message while the previous reply is still finishing, and a reply that doesn't arrive over the
  live stream is fetched from the saved thread.
- Tests: 70 unit tests (parsing, threading, Sarah's replies dropping drafts, HQ's own sends, UIDVALIDITY re-sync, free bulk triage,
  STOP ALL, website lead import); 10 e2e tests.

### Owner action
Add the website's leads password to the odysense-hq project in Vercel as `WEBSITE_LEADS_PASSWORD` (the same value as the website's
`LEADS_PASSWORD`). Then press **Check mailbox now** in Settings.

---

## Phase 3a: approvals and the single email send path (2026-12-16)

- **Approvals** (`/approvals`): emails and internal decisions, each with a 4-character code. Send (email) / Approve (decision),
  Edit (email: to, cc, subject, text), Reject with a reason the agent sees, Snooze 4h or a day. Items expire after 72 hours.
  The Command Center shows how many are waiting; the morning brief template counts them.
- **WhatsApp:** a new approval sends a heads-up (text inside the 24-hour window, else the `hq_approval_request` template with
  the code and a link). `APPROVE <code>` works for internal decisions only; for an email it replies with the HQ link.
  `REJECT <code> <reason>` works for both.
- **Sending email:** only `sendEmail()` can send, only after the owner approved exactly what was shown (SHA-256 fingerprint),
  and it re-checks the fingerprint before sending, so an edit or a database change after approval blocks the send.
  A double Send sends once. Outreach is capped at 10 a day. A lint rule and a test stop any other code from using SMTP.
- **CEO tools:** `request_approval` (internal decisions) and `list_approvals` (to read the owner's decisions and reasons).
- Tests: 63 unit tests (tampered payload refused, edit re-hashes, double Send sends once, WhatsApp can't approve email, expiry,
  outreach cap, failed send + retry); 9 e2e tests (edit + Send through a real local SMTP server, the CEO's decision approved
  over WhatsApp by code).

---

## Phase 2: CEO agent and WhatsApp (2026-12-16)

**Status:** built and tested locally; see the pull request. The CEO answers once `ANTHROPIC_API_KEY` is set; WhatsApp works
once WASL's API key and webhook signing are in place.

### What's in it
- **CEO agent:** Claude Opus 5.5 (effort `medium`, prompt caching, server-side refusal fallback) with tools to read HQ status,
  list/create/update tasks (assigned to the other agents), read the activity log and keep notes. Prompt in
  `agents/ceo/prompt.md`, seeded as a new prompt version; edit, version and roll back prompts on each agent's page.
- **Guarded loop:** every model call and every tool call is its own durable workflow step and starts with the guard (STOP ALL,
  pause, step and tool limits, allowlist, budgets). Tool inputs are validated; cost is recorded per call.
- **One thread:** browser chat and WhatsApp share the conversation. Browser replies stream as they're written.
- **WhatsApp (WASL):** signed webhook (`/api/wasl/webhook`, HMAC + 5-minute window), duplicates ignored, only the owner's number
  is acted on (other senders are logged without their text). Hard commands without a model call: `STATUS`, `STOP ALL`,
  `RESUME ALL`, `PAUSE <agent>`, `RESUME <agent>`, `HELP` (`APPROVE`/`REJECT` arrive with approvals in Phase 3).
  Replies go as text inside the 24-hour window, otherwise as the approved template; every send has an idempotency key; 429 is
  retried; running out of WASL credits raises an alert in the Logs.
- **Schedule (Qatar time, Sunday to Thursday):** morning brief 07:45 (CEO-written; saved under Reports and sent to WhatsApp),
  midday check 12:00 and end of day 17:30 (database only, no model call, sent only when there's something to say), weekly
  report Sunday 08:00. One daily Vercel cron (03:05 UTC) starts a durable scheduler that sleeps until each time. Nothing runs
  during STOP ALL; a job more than two hours late is skipped. "Run now" buttons in Settings.
- **Portal:** Tasks and Reports pages, `/go/<code>` links for template buttons, schedule and WhatsApp status in Settings.

### Tests
- `npm test`: 51 passing (Phase 1 + signature checks, command parsing, message splitting, WASL retries/402/expired window,
  Qatar schedule and ISO weeks; with Postgres: seed upgrades, CEO turns with a scripted model including a tool call, STOP ALL
  in the middle of a turn, allowlist and input refusals, window/template switching, idempotent sends, commands, scheduled jobs).
- `npm run test:e2e`: 7 passing against a production build with a scripted model and a fake WASL server: browser chat with a
  tool, signed/unsigned/stranger/duplicate webhooks, STATUS, STOP ALL and RESUME ALL from WhatsApp, cron once a day, the
  morning brief sent as the `hq_morning_brief` template with its button link, and prompt save/rollback.

### Update (2026-12-16): WASL without webhook signing
WASL has no signing option, so the webhook URL now carries a secret key. Settings → WhatsApp shows the full URL (copy it into
WASL → Settings → Webhook), whether the 24-hour window is open, the last WhatsApp sends with their errors, and a
**Send test WhatsApp** button.

### Owner actions for Phase 2
1. **Anthropic key:** add `ANTHROPIC_API_KEY` to the odysense-hq project in Vercel (Production). Without it the CEO replies
   that it can't think yet.
2. **WASL API key:** create a key with the `messages:send` scope and add it as `WASL_SECRET` in Vercel.
3. **WASL webhook:** copy the webhook URL from HQ → Settings → WhatsApp into WASL → Settings → Webhook (it includes the
   secret key). If WASL adds signing later, also add its secret as `WASL_WEBHOOK_SECRET`.
4. **Templates:** submit the five templates in `docs/whatsapp-templates.md` to Meta. Until they're approved, HQ can only message
   you within 24 hours of your last WhatsApp message.
5. Send any message to the WASL number from your phone to open the 24-hour window, then try `STATUS`.

---

## Phase 1: Foundation (2026-12-16)

**Status:** built and tested locally. Deploy steps below.

### What's in it
- Next.js 16.5 app (App Router, TypeScript), Tailwind 4 + shadcn/ui with the odysense.com tokens and self-hosted fonts.
- **Database** (Drizzle, Postgres schema `hq`): auth tables, MFA, system state, agents + prompt versions, runs, steps, events,
  usage costs, model prices, budgets, messages, tasks, audit log. `npm run db:migrate` migrates and seeds (idempotent).
- **Sign-in:** magic link (Better Auth, Resend) restricted to `OWNER_EMAIL`, then a mandatory authenticator code (HQ's own TOTP
  layer: secret encrypted with AES-256-GCM, codes can't be reused, 5 wrong codes lock it for 15 minutes). 12-hour sessions.
  Every page, server action and API route checks the session and the TOTP state server-side; mutations also need a same-origin
  request.
- **Kill switch:** STOP ALL (header button, one confirm) pauses the system, marks active runs stopped and cancels their workflows.
  Resume needs a fresh authenticator code. Per-agent Pause/Resume on each agent page.
- **Guard** checked before every step: STOP ALL, agent paused or disabled, run stopped, step and tool-call limits, tool allowlist,
  daily and monthly budgets (an agent that reaches its cap is paused automatically), runs per day.
- **Test agent** (`workflows/dummy-agent.ts`, Workflow SDK): ten steps, three seconds apart; optional real model calls (Opus 5.5,
  low effort) that record tokens and cost.
- **Portal:** Command Center (six agents, spend vs cap, live activity), agent pages (runs, activity, prompt), Logs (live
  server-sent events), Budget (edit caps), Chat (streaming placeholder replies, markdown, private file uploads), Settings
  (which integrations are connected, never their values).
- **Redaction:** known secret values and token patterns are removed before anything is logged or audited.

### Tests
- `npm test`: 22 unit and database tests (guard, budget maths, Qatar month and day boundaries, TOTP replay and drift, encryption,
  redaction, kill switch and auto-pause against a real Postgres via PGlite).
- `npm run test:e2e`: Playwright: unauthenticated requests refused; magic link → authenticator setup → Command Center → test
  agent streams into the log → STOP ALL → no further step starts and new runs are refused → resume with a fresh code.
- CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit tests and the end-to-end test on every pull request.

### Decisions to note
- **STOP ALL needs no authenticator code**, only the signed-in session and a confirm click; **resuming needs a fresh code**.
  The brief asked for re-auth on STOP ALL. Stopping can't cause harm and must be instant in an emergency; restarting can.
  Tell Claude if you want a code for stopping too.
- **Previews have no database.** Pull-request previews only prove the build; migrations run in production builds only, so a
  pull request can never change the live database before it's merged.

### Owner actions for Phase 1
1. Add the DNS record for `hq.odysense.com` in cPanel Zone Editor (Claude gives you the exact record after the domain is added).
2. Paste `RESEND_API_KEY` into the HQ Vercel project (same key as the website is fine) so the sign-in email can be sent.
   Sign-in from `hq@odysense.com` needs `odysense.com` verified in Resend; until then set `AUTH_EMAIL_FROM` to the sender the
   website already uses.
3. Optional: paste `ANTHROPIC_API_KEY` to try the test agent with real model calls.
4. First sign-in: open hq.odysense.com, enter your email, click the link, scan the QR code with your authenticator app.
   Keep the authenticator safe: if it's lost, Claude resets it from the database (`delete from hq.mfa_factor`).
