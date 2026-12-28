# Odysense HQ runbook

What to do when something needs stopping, changing or fixing. Every step here uses the HQ portal, WhatsApp, or the Vercel,
Neon, GitHub and WASL dashboards: nothing needs a terminal. Secrets are never pasted into chat, email, GitHub or this repo.

Links: HQ `https://hq.odysense.com` · Vercel project **odysense-hq** (Settings → Environment Variables; Deployments) ·
Neon (the HQ database, `hq` schema) · GitHub `odysense-technologies/odysense-hq`.

---

## 1. Stop everything

Any one of these stops every agent within one step: no model call, tool call, email or WhatsApp message starts after it.

| Where | How |
|---|---|
| HQ, any page | The red **STOP ALL** button in the header. |
| WhatsApp (from your own number only) | Send `STOP ALL`. |
| One agent | Its page in HQ → **Pause**, or WhatsApp `PAUSE <agent>` (`ceo`, `sales`, `marketing`, `bd`, `delivery`, `website`). |

What keeps running during STOP ALL: the nightly KPI snapshot and data retention (bookkeeping, no model calls), sign-in, and the
portal itself. Approvals stay where they are; nothing is sent.

**Resume:** HQ header → **Resume** (asks for your authenticator code), or WhatsApp `RESUME ALL`. A paused agent: its page →
**Resume**, or `RESUME <agent>`.

**If HQ itself misbehaves** (e.g. a bad deploy): Vercel → odysense-hq → Deployments → pick the last good deployment → **Promote
to Production** (instant rollback). To take HQ offline entirely: Vercel → Settings → **Pause project** (unpause the same way).

**Cut the AI off completely:** delete `ANTHROPIC_API_KEY` in Vercel and redeploy. Agents then refuse to start and say so; the
portal keeps working. Or lower the total cap on the **Budget** page: every agent stops when it's reached.

---

## 2. Rotate a secret

General steps for every variable below:
1. Create the new value at its source (table below).
2. Vercel → odysense-hq → Settings → Environment Variables → the variable → **Edit** → paste → Save (Production; also Preview if
   it's set there).
3. Deployments → the latest Production deployment → **⋯ → Redeploy**. New values apply only after a redeploy.
4. Check it: Settings in HQ has a test for most integrations (mailbox check, WhatsApp test send, GitHub access check).
5. Revoke the old value at its source.

| Variable | Where the new value comes from | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | Anthropic Console → API keys | Send the CEO a chat message to test. |
| `WASL_SECRET` | WASL dashboard → API keys | HQ's own key (not the website's). Test: Settings → WhatsApp → Test send. |
| `WASL_WEBHOOK_TOKEN` | Generate 40+ random characters (a password manager) | Also update the webhook URL in WASL: Settings in HQ shows it with the new key. |
| `SMTP_PASSWORD`, `IMAP_PASSWORD` | Zoho Mail → Security → App passwords (for sarah.ali@odysense.com) | Test: Settings → Mailbox → Check mailbox now. |
| `RESEND_API_KEY` | Resend → API keys | Sign-in emails. Test: sign out and request a link. |
| `GITHUB_TOKEN` | GitHub → Settings → Developer settings → Fine-grained tokens | Website repo only: Contents, Pull requests, Issues (read/write); add read access to client repos linked to projects. Test: Settings → Check GitHub access. |
| `GSC_SERVICE_ACCOUNT_B64` | Google Cloud → the service account → Keys → new JSON key, then base64 of the file | Keep it a Full user in Search Console and a Viewer in GA4. |
| `PAGESPEED_API_KEY` | Google Cloud → Credentials | Restrict it to the PageSpeed Insights API. |
| `WEBSITE_LEADS_PASSWORD` | The website's `LEADS_PASSWORD` (odysense-website project) | Must match it: change both, redeploy both. |
| `CRON_SECRET` | 32+ random characters | Vercel sends it to the daily cron automatically. |
| `BLOB_READ_WRITE_TOKEN` | Vercel → Storage → the Blob store → rotate | |
| `BETTER_AUTH_SECRET` | 32+ random characters | Signs everyone out; sign in again with a magic link. |
| `ENCRYPTION_KEY` | 32 random bytes as hex (64 characters) | Your authenticator secret is encrypted with it, so after rotating you must re-enrol: in Neon's SQL editor run `delete from hq.mfa_factor;`, then sign in and scan the new QR code. |
| `DATABASE_URL` | Neon → Roles → reset the password → copy the connection string | Rotate when nobody is using HQ; redeploy straight after. |

If a secret may have leaked: **STOP ALL first**, rotate it, check Logs and Approvals for anything unexpected, then resume.

---

## 3. Add an agent

1. `lib/agents/registry.ts`: add the agent to `AGENTS` (id, role, description, monthly budget, tools) and its tool list. Bump
   `TOOLS_VERSION` so existing databases get the new allowlist on the next deploy.
2. `agents/<id>/prompt.md`: its system prompt (mandate, tools, definition of done, escalation, the untrusted-content rule). It
   becomes a new prompt version on deploy unless you have edited that agent's prompt in HQ.
3. Tools: a `lib/agents/tools-<id>.ts` file with `def({...})` tools, added to `TOOLS` in `lib/agents/tools.ts`. Anything that
   leaves HQ must create an approval (`createApproval`), never send directly. Wrap external text as untrusted.
4. If it should start on its own when given a task, add it to `AUTONOMOUS_AGENTS` in `lib/agents/task-run.ts`.
5. KPIs in `lib/kpis/index.ts`; a schedule (if any) in `lib/scheduler.ts` and the jobs list in Settings.
6. Budget: the new agent's cap comes from the registry; adjust it on the Budget page. Keep the agent caps within the total.
7. Tests: a unit test for its tools, and add it to `tests/unit/phase4-acceptance.test.ts` and the injection suite
   (`tests/unit/phase5-injection.test.ts`). Then the normal branch → PR → CI → merge.

---

## 4. When something goes wrong

**You got an "HQ error" WhatsApp alert.** HQ → Logs shows it in red. Alerts are limited to one per error type per day and three an
hour, so a repeating problem won't flood you. To silence alerts entirely (not recommended), set `HQ_ALERTS=off` in Vercel and
redeploy.

**The mailbox check fails.** Usually a changed Zoho password: create a new app password, update `IMAP_PASSWORD` and
`SMTP_PASSWORD`, redeploy, then Settings → Check mailbox now.

**WhatsApp messages stopped.** Settings → WhatsApp → Test templates shows WASL's exact answer per template. "Out of credits"
means topping up WASL. Messages outside the 24-hour window go as templates; replying to one opens the window again.

**An agent hit its budget.** It pauses itself and you get an alert on WhatsApp. Raise its cap on the Budget page (or wait for the
1st), then resume it. At the total cap every agent stops until you raise it.

**A website change went live by mistake.** GitHub → odysense-website → the merged pull request → **Revert** → merge the revert
pull request. Vercel redeploys the site.

**You suspect an injection** (an agent asked you to approve something odd because of an email or web page). Reject it with a
reason, mark the sender as spam in Zoho, and tell the CEO. The agents can't send, merge, pay or approve anything themselves:
the worst case is a draft waiting for you (see `tests/unit/phase5-injection.test.ts`).

**Data looks wrong or was deleted.** Neon → the project → **Restore** (point-in-time restore of the branch) to just before it
happened, or restore into a new branch and copy what's needed.

---

## 5. What's kept and for how long

Pruned nightly at 23:45 (Qatar): activity log and run step details after 90 days; WhatsApp send records and scheduler bookkeeping
after 180 days; expired sign-in sessions, links and rate-limit counters after a day. Everything else is kept: emails, approvals and
what was sent, the audit log, conversations, tasks, leads, CRM, consent and opt-outs, projects, reports, KPI snapshots, costs, the
knowledge base and prompt versions. Settings → Data retention shows the same list.
