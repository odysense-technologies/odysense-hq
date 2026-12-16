import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Resend } from "resend";
import { env, isProd } from "../env";

const DEV_MAILBOX = path.join(process.cwd(), ".hq-dev-mailbox.json");

export function devMailboxPath() {
  return DEV_MAILBOX;
}

/** Sends the sign-in link. Outside production without Resend, writes it to a local file. */
export async function sendSignInLink(to: string, url: string) {
  const { RESEND_API_KEY, AUTH_EMAIL_FROM } = env();
  if (RESEND_API_KEY) {
    const resend = new Resend(RESEND_API_KEY);
    const { error } = await resend.emails.send({
      from: AUTH_EMAIL_FROM ?? "Odysense HQ <hq@odysense.com>",
      to,
      subject: "Your Odysense HQ sign-in link",
      text: `Sign in to Odysense HQ:\n\n${url}\n\nThe link works once and expires in 10 minutes. If you didn't ask for it, ignore this email.`,
      html: `<p>Sign in to Odysense HQ:</p><p><a href="${url}">Sign in</a></p><p>The link works once and expires in 10 minutes. If you didn't ask for it, ignore this email.</p>`,
    });
    if (error) throw new Error(`Resend refused the sign-in email: ${error.name}`);
    return;
  }
  if (isProd()) throw new Error("RESEND_API_KEY is not set, so the sign-in link can't be emailed");
  await mkdir(path.dirname(DEV_MAILBOX), { recursive: true });
  await writeFile(DEV_MAILBOX, JSON.stringify({ to, url, at: new Date().toISOString() }));
  console.log(`[dev] sign-in link for ${to} written to .hq-dev-mailbox.json`);
}
