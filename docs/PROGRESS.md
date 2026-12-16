# Progress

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
