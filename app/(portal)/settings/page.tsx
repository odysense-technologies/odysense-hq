import { desc } from "drizzle-orm";
import { RunJobButton } from "@/components/hq/run-job";
import { CopyWebhookUrl, SendTestWhatsApp, TestTemplates } from "@/components/hq/whatsapp-tools";
import { KEPT, RETENTION } from "@/lib/retention";
import { CheckGitHubButton } from "@/components/hq/github-check";
import { CheckMailButton } from "@/components/hq/mail-check";
import { SignOutButton } from "@/components/hq/sign-out";
import { db } from "@/lib/db";
import { inboxLoops, mailSync, outboundMessages, scheduledJobs } from "@/lib/db/schema";
import { qatarDay } from "@/lib/scheduler";
import { eq } from "drizzle-orm";
import { windowOpen } from "@/lib/wasl/owner";
import { timeAgo } from "@/lib/portal-data";
import { workdays } from "@/lib/scheduler";
import { Badge } from "@/components/ui/badge";
import { requireOwner } from "@/lib/auth/guard";

export const metadata = { title: "Settings" };

// Only whether each setting exists is shown, never its value.
const INTEGRATIONS: { name: string; vars: string[]; phase: string }[] = [
  { name: "Database (Neon)", vars: ["DATABASE_URL"], phase: "1" },
  { name: "Sign-in email (Resend)", vars: ["RESEND_API_KEY"], phase: "1" },
  { name: "File storage (Vercel Blob)", vars: ["BLOB_READ_WRITE_TOKEN"], phase: "1" },
  { name: "Claude (Anthropic)", vars: ["ANTHROPIC_API_KEY"], phase: "1–2" },
  { name: "WhatsApp sending (WASL API key)", vars: ["WASL_SECRET"], phase: "2" },
  { name: "WhatsApp receiving (webhook URL key)", vars: ["WASL_WEBHOOK_TOKEN"], phase: "2" },
  { name: "Owner name for WhatsApp templates", vars: ["OWNER_NAME"], phase: "2" },
  { name: "Email reading (Zoho IMAP)", vars: ["IMAP_USER", "IMAP_PASSWORD"], phase: "3" },
  { name: "Email sending (Zoho SMTP)", vars: ["SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM_BD"], phase: "3" },
  { name: "Website leads (website's leads password)", vars: ["WEBSITE_LEADS_PASSWORD"], phase: "3" },
  { name: "Search Console + GA4", vars: ["GSC_SERVICE_ACCOUNT_B64", "GA4_PROPERTY_ID"], phase: "4" },
  { name: "PageSpeed Insights", vars: ["PAGESPEED_API_KEY"], phase: "4" },
  { name: "GitHub (website repo)", vars: ["GITHUB_TOKEN"], phase: "4" },
];

const JOBS = [
  { kind: "morning_brief", label: "Morning brief", when: "07:45", note: "CEO writes it (model call)" },
  { kind: "deadline_alerts", label: "Deadline alerts", when: "08:30", note: "Milestones due in 7, 3 or 1 days, or overdue; no model call" },
  { kind: "kpi_snapshot", label: "KPI snapshot", when: "Every day 23:30", note: "Counts every KPI from HQ's records; no model call" },
  { kind: "retention", label: "Data retention", when: "Every day 23:45", note: "Prunes old logs and bookkeeping (see Data retention below)" },
  { kind: "midday_check", label: "Midday check", when: "12:00", note: "Only messages you if something needs attention; no model call" },
  { kind: "end_of_day", label: "End of day", when: "17:30", note: "Only if there was activity; no model call" },
  { kind: "delivery_weekly", label: "Weekly delivery review", when: "Thursday 11:00", note: "Delivery: progress, risks, client status drafts (only with active projects)" },
  { kind: "weekly_report", label: "Weekly report", when: "Sunday 08:00", note: "CEO writes it (model call)" },
  { kind: "seo_weekly", label: "Weekly SEO review", when: "Sunday 09:30", note: "Marketing: keyword snapshot, AI-answer checks, report, content plan" },
  { kind: "site_health", label: "Weekly website health check", when: "Sunday 10:00", note: "Website Manager: key pages, sitemap, speed, open pull requests" },
  { kind: "sales_weekly", label: "Weekly prospecting", when: "Sunday 10:30", note: "Sales: call outcomes to BD, scoring, new research, this week's call list" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  const owner = await requireOwner();
  const d = db();
  const [recent, sends, open, sync, [watcher]] = await Promise.all([
    d.select().from(scheduledJobs).orderBy(desc(scheduledJobs.createdAt)).limit(40),
    d.select().from(outboundMessages).orderBy(desc(outboundMessages.createdAt)).limit(8),
    windowOpen(d),
    d.select().from(mailSync),
    d.select().from(inboxLoops).where(eq(inboxLoops.day, qatarDay())),
  ]);
  const base = process.env.BETTER_AUTH_URL ?? "https://hq.odysense.com";
  const webhookUrl = process.env.WASL_WEBHOOK_TOKEN ? `${base}/api/wasl/webhook?key=${process.env.WASL_WEBHOOK_TOKEN}` : null;
  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Settings</span>
      </h1>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Integrations</h2>
        <div className="divide-y rounded-2xl border bg-card">
          {INTEGRATIONS.map((i) => {
            const set = i.vars.every((v) => Boolean(process.env[v]));
            return (
              <div key={i.name} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium">{i.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {i.vars.join(", ")} · phase {i.phase}
                  </p>
                </div>
                <Badge variant={set ? "secondary" : "outline"}>{set ? "Connected" : "Not set"}</Badge>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Mailbox</h2>
        <div className="space-y-3 rounded-2xl border bg-card p-5 text-sm" data-testid="mailbox">
          <p className="text-xs text-muted-foreground">
            The BD inbox and Sent folder are read every 5 minutes. Watcher today: {watcher ? "running" : "not started (starts with the daily schedule, or press the button)"}.
          </p>
          {sync.length === 0 && <p className="text-xs text-muted-foreground">Not checked yet.</p>}
          {sync.map((f) => (
            <p key={f.folder} className="text-xs">
              <span className="font-medium">{f.folder}</span>: {f.lastSyncAt ? `checked ${timeAgo(f.lastSyncAt)}` : "never checked"}
              {f.lastError && <span className="text-destructive"> · {f.lastError}</span>}
            </p>
          ))}
          <CheckMailButton />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Website (GitHub)</h2>
        <div className="space-y-3 rounded-2xl border bg-card p-5 text-sm" data-testid="github">
          <p className="text-xs text-muted-foreground">
            The Website Manager opens pull requests on the website repository; nothing merges until you approve it in HQ. The token needs
            Contents, Pull requests and Issues (read and write) on that one repository, nothing else.
          </p>
          <CheckGitHubButton />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">WhatsApp</h2>
        <div className="space-y-4 rounded-2xl border bg-card p-5 text-sm">
          <div className="space-y-1.5">
            <p className="font-medium">Webhook URL for WASL</p>
            <p className="text-xs text-muted-foreground">
              Paste this into WASL → Settings → Webhook. The key at the end is what proves a call comes from WASL; keep it private.
            </p>
            {webhookUrl ? <CopyWebhookUrl url={webhookUrl} /> : <p className="text-xs text-destructive">WASL_WEBHOOK_TOKEN isn&apos;t set in Vercel.</p>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              24-hour window: {open ? "open (normal messages allowed)" : "closed (HQ sends approved templates until you message the WASL number)"}
            </p>
            <SendTestWhatsApp />
          </div>
          <TestTemplates />
          {sends.length > 0 && (
            <ul className="divide-y rounded-xl border text-xs">
              {sends.map((m) => (
                <li key={m.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                  <span>
                    {m.kind === "template" ? `Template ${m.templateName}` : "Message"} · {timeAgo(m.createdAt)}
                  </span>
                  <span className={m.status === "sent" ? "text-[var(--success)]" : m.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
                    {m.status}
                    {m.error ? `: ${m.error.slice(0, 120)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Schedule</h2>
        <p className="text-sm text-muted-foreground">
          Qatar time, on {workdays().map((d) => DAYS[d]).join(", ")}. Nothing runs while STOP ALL is active. Messages go to your WhatsApp; outside
          the 24-hour window they arrive as approved templates.
        </p>
        <div className="divide-y rounded-2xl border bg-card">
          {JOBS.map((j) => {
            const last = recent.find((r) => r.kind === j.kind);
            return (
              <div key={j.kind} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <p className="font-medium">
                    {j.label} <span className="font-normal text-muted-foreground">· {j.when}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {j.note}
                    {last ? ` · last: ${last.day} ${last.status}${last.detail ? ` (${last.detail})` : ""}` : ""}
                  </p>
                </div>
                <RunJobButton kind={j.kind} label={j.label} />
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Data retention</h2>
        <div className="space-y-2 rounded-2xl border bg-card p-5 text-sm" data-testid="retention">
          <ul className="space-y-1">
            {RETENTION.map((r) => (
              <li key={r.what} className="flex justify-between gap-4">
                <span>{r.what}</span>
                <span className="shrink-0 text-muted-foreground">
                  {r.days} day{r.days === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{KEPT}</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Account</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-4 text-sm">
          <div>
            <p className="font-medium">{owner.email}</p>
            <p className="text-xs text-muted-foreground">Magic link + authenticator. Sessions last 12 hours.</p>
          </div>
          <SignOutButton />
        </div>
      </section>
    </div>
  );
}
