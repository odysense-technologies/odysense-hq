import { redirect } from "next/navigation";
import { byCode } from "@/lib/approvals";
import { db } from "@/lib/db";

// Short links from WhatsApp templates (https://hq.odysense.com/go/<code>). The portal layout already
// requires sign-in + TOTP, so a code reveals nothing on its own.
export default async function Go({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let m = /^r-(\d{4})(\d{2})(\d{2})$/.exec(code);
  if (m) redirect(`/reports/morning_brief/${m[1]}-${m[2]}-${m[3]}`);
  m = /^w-(\d{4})-(\d{2})$/.exec(code);
  if (m) redirect(`/reports/weekly_report/${m[1]}-W${m[2]}`);
  m = /^a-([A-Za-z0-9]{4})$/.exec(code);
  if (m) {
    const a = await byCode(db(), m[1]);
    redirect(a ? `/approvals/${a.id}` : "/approvals");
  }
  if (code === "inbox") redirect("/inbox");
  if (code === "logs") redirect("/logs");
  if (/^t-[0-9a-f-]{36}$/.test(code)) redirect(`/tasks#${code.slice(2)}`);
  redirect("/");
}
