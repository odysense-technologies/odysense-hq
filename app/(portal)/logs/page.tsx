import { LiveLog } from "@/components/hq/live-log";
import { db } from "@/lib/db";
import { recentEvents } from "@/lib/portal-data";

export const metadata = { title: "Logs" };

export default async function LogsPage() {
  const events = await recentEvents(db(), 150);
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-semibold tracking-tight">
        <span className="serif">Logs</span>
      </h1>
      <p className="text-sm text-muted-foreground">Everything the agents do, as it happens. Secrets are removed before anything is stored.</p>
      <LiveLog initial={events} />
    </div>
  );
}
