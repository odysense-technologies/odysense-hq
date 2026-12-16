import { desc } from "drizzle-orm";
import { RunJobButton } from "@/components/hq/run-job";
import { SignOutButton } from "@/components/hq/sign-out";
import { db } from "@/lib/db";
import { scheduledJobs } from "@/lib/db/schema";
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
  { name: "WhatsApp receiving (webhook signing secret)", vars: ["WASL_WEBHOOK_SECRET"], phase: "2" },
  { name: "Owner name for WhatsApp templates", vars: ["OWNER_NAME"], phase: "2" },
  { name: "Email (Zoho IMAP/SMTP)", vars: ["IMAP_PASSWORD", "SMTP_PASSWORD"], phase: "3" },
  { name: "Search Console + GA4", vars: ["GSC_SERVICE_ACCOUNT_B64", "GA4_PROPERTY_ID"], phase: "4" },
  { name: "PageSpeed Insights", vars: ["PAGESPEED_API_KEY"], phase: "4" },
  { name: "GitHub (website repo)", vars: ["GITHUB_TOKEN"], phase: "5" },
];

const JOBS = [
  { kind: "morning_brief", label: "Morning brief", when: "07:45", note: "CEO writes it (model call)" },
  { kind: "midday_check", label: "Midday check", when: "12:00", note: "Only messages you if something needs attention; no model call" },
  { kind: "end_of_day", label: "End of day", when: "17:30", note: "Only if there was activity; no model call" },
  { kind: "weekly_report", label: "Weekly report", when: "Sunday 08:00", note: "CEO writes it (model call)" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  const owner = await requireOwner();
  const recent = await db().select().from(scheduledJobs).orderBy(desc(scheduledJobs.createdAt)).limit(40);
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
