# odysense-hq

Control portal and AI agent workforce for Odysense: a CEO agent that reports to the owner over WhatsApp (WASL) and a
browser chat, five specialist agents (Sales, Marketing & SEO, Business Development, Delivery & PM, Website Manager), approvals,
logs, costs, KPIs and a kill switch. Served at `hq.odysense.com`.

Status: **Phase 2 (CEO agent and WhatsApp)**. See `docs/PROGRESS.md`.

Docs:
- `docs/BRIEF.md`: the corrected brief and change log
- `docs/ARCHITECTURE.md`: architecture and decisions
- `docs/PLAN.md`: phases, acceptance criteria and owner actions
- `docs/PROGRESS.md`: what's built, tests, owner actions
- `docs/whatsapp-templates.md`, `docs/wasl-webhook-signing.md`: WASL setup

## Local development

Node 22 and a Postgres database.

```
npm install
cp .env.example .env.local     # fill DATABASE_URL, OWNER_EMAIL, BETTER_AUTH_SECRET, BETTER_AUTH_URL, ENCRYPTION_KEY
npm run db:migrate
npm run dev
```

Without `RESEND_API_KEY`, the sign-in link is written to `.hq-dev-mailbox.json` instead of being emailed (never in production).

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build && npm run test:e2e`.

Never commit secrets: this repository is public. Values live in Vercel and `.env.local` only.
