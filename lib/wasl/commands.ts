// Hard commands from the owner's WhatsApp, handled before (and without) any model call.
import type { Db } from "../db";
import { audit } from "../audit";
import { approve, byCode, reject } from "../approvals";
import { agentOverview, totals } from "../portal-data";
import { getSystemState, resumeAll, setAgentPaused, stopAll } from "../runtime/control";
import { sql } from "drizzle-orm";
import { tasks } from "../db/schema";

export type Command =
  | { cmd: "stop_all" }
  | { cmd: "resume_all" }
  | { cmd: "pause" | "resume"; agent: string }
  | { cmd: "status" }
  | { cmd: "help" }
  | { cmd: "approve"; code: string }
  | { cmd: "reject"; code: string; reason: string };

const AGENT_ALIASES: Record<string, string> = {
  ceo: "ceo",
  sales: "sales",
  leadgen: "sales",
  marketing: "marketing",
  seo: "marketing",
  bd: "bd",
  bizdev: "bd",
  business: "bd",
  "business development": "bd",
  delivery: "delivery",
  pm: "delivery",
  website: "website",
  web: "website",
  "website manager": "website",
};

export function parseCommand(raw: string): Command | null {
  const t = raw.trim().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  const u = t.toUpperCase();
  if (u === "STOP ALL") return { cmd: "stop_all" };
  if (u === "RESUME ALL") return { cmd: "resume_all" };
  if (u === "STATUS") return { cmd: "status" };
  if (u === "HELP" || u === "COMMANDS") return { cmd: "help" };
  let m = /^(PAUSE|RESUME) (.+)$/i.exec(t);
  if (m) {
    const agent = AGENT_ALIASES[m[2].toLowerCase()];
    if (agent) return { cmd: m[1].toLowerCase() as "pause" | "resume", agent };
  }
  m = /^APPROVE (?:A-)?([A-Z0-9]{4})$/i.exec(t);
  if (m) return { cmd: "approve", code: m[1].toUpperCase() };
  m = /^REJECT (?:A-)?([A-Z0-9]{4})(?: (.+))?$/i.exec(t);
  if (m) return { cmd: "reject", code: m[1].toUpperCase(), reason: m[2] ?? "" };
  return null;
}

export const HELP_TEXT = [
  "Commands:",
  "STATUS: what every agent is doing",
  "STOP ALL: stop every agent now",
  "RESUME ALL: restart after STOP ALL",
  "PAUSE <agent> / RESUME <agent>: ceo, sales, marketing, bd, delivery, website",
  "APPROVE <code> / REJECT <code> <reason>: decide an approval",
  "Anything else goes to the CEO.",
].join("\n");

export async function statusText(db: Db) {
  const [state, agents, t, open] = await Promise.all([
    getSystemState(db),
    agentOverview(db),
    totals(db),
    db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(sql`${tasks.status} in ('open','in_progress','blocked')`),
  ]);
  const lines = [
    state.paused ? "STOP ALL is ACTIVE." : "All systems running.",
    ...agents.map((a) => `${a.role}: ${a.paused ? "paused" : a.activeRuns ? "working" : "idle"} · USD ${a.monthSpend.toFixed(2)}/${a.monthlyCap.toFixed(0)}`),
    `Open tasks: ${open[0]?.n ?? 0}`,
    `AI spend this month: USD ${t.monthSpend.toFixed(2)} of ${t.monthlyCap.toFixed(0)}`,
  ];
  return lines.join("\n");
}

export async function executeCommand(db: Db, c: Command): Promise<string> {
  const ctx = { actor: "whatsapp:owner" };
  await audit(db, ctx, `whatsapp.command.${c.cmd}`, "agent" in c ? c.agent : "code" in c ? c.code : null);
  switch (c.cmd) {
    case "stop_all": {
      const r = await stopAll(db, ctx, "whatsapp", "STOP ALL (WhatsApp)");
      return `Stopped. Every agent is paused${r.runsStopped ? ` and ${r.runsStopped} run${r.runsStopped === 1 ? " was" : "s were"} halted` : ""}. Reply RESUME ALL to restart.`;
    }
    case "resume_all":
      await resumeAll(db, ctx, "whatsapp");
      return "Resumed. Agents go back to their schedules.";
    case "pause":
    case "resume":
      await setAgentPaused(db, ctx, c.agent, c.cmd === "pause");
      return `${c.agent.toUpperCase()} ${c.cmd === "pause" ? "paused" : "resumed"}.`;
    case "status":
      return statusText(db);
    case "help":
      return HELP_TEXT;
    case "approve": {
      const a = await byCode(db, c.code);
      if (!a || a.status !== "pending") return `No approval with code ${c.code} is waiting.`;
      if (a.kind === "email") return `${c.code} is an email: emails are only sent from HQ, where you press Send. Open https://hq.odysense.com/go/a-${a.code}`;
      if (a.kind === "pr_merge") return `${c.code} is a website change: review the preview and merge it in HQ. Open https://hq.odysense.com/go/a-${a.code}`;
      const r = await approve(db, ctx, a.id, "whatsapp", null);
      return r.ok ? `Approved ${c.code}: ${a.title}` : `Not approved: ${r.message}`;
    }
    case "reject": {
      const a = await byCode(db, c.code);
      if (!a || a.status !== "pending") return `No approval with code ${c.code} is waiting.`;
      const r = await reject(db, ctx, a.id, "whatsapp", c.reason);
      return r.ok ? `Rejected ${c.code}${c.reason ? ` (${c.reason})` : ""}. The agent will see your reason.` : `Not rejected: ${r.message}`;
    }
  }
}
