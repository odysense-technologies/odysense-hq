import { SignOutButton } from "@/components/hq/sign-out";
import { Badge } from "@/components/ui/badge";
import { requireOwner } from "@/lib/auth/guard";

export const metadata = { title: "Settings" };

// Only whether each setting exists is shown, never its value.
const INTEGRATIONS: { name: string; vars: string[]; phase: string }[] = [
  { name: "Database (Neon)", vars: ["DATABASE_URL"], phase: "1" },
  { name: "Sign-in email (Resend)", vars: ["RESEND_API_KEY"], phase: "1" },
  { name: "File storage (Vercel Blob)", vars: ["BLOB_READ_WRITE_TOKEN"], phase: "1" },
  { name: "Claude (Anthropic)", vars: ["ANTHROPIC_API_KEY"], phase: "1–2" },
  { name: "WhatsApp (WASL)", vars: ["WASL_SECRET", "WASL_WEBHOOK_SECRET"], phase: "2" },
  { name: "Email (Zoho IMAP/SMTP)", vars: ["IMAP_PASSWORD", "SMTP_PASSWORD"], phase: "3" },
  { name: "Search Console + GA4", vars: ["GSC_SERVICE_ACCOUNT_B64", "GA4_PROPERTY_ID"], phase: "4" },
  { name: "PageSpeed Insights", vars: ["PAGESPEED_API_KEY"], phase: "4" },
  { name: "GitHub (website repo)", vars: ["GITHUB_TOKEN"], phase: "5" },
];

export default async function SettingsPage() {
  const owner = await requireOwner();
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
