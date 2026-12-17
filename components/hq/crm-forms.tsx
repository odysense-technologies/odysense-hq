"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

async function post(body: object) {
  const r = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Failed");
}

function useAct() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (body: object, ok: string, after?: () => void) => {
      setBusy(true);
      try {
        await post(body);
        toast.success(ok);
        after?.();
        router.refresh();
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
  };
}

const select = "h-8 rounded-md border bg-background px-2 text-sm";

export function OutcomeForm({ itemId, outcome, note }: { itemId: string; outcome: string; note: string | null }) {
  const { busy, run } = useAct();
  const [o, setO] = useState(outcome);
  const [n, setN] = useState(note ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`outcome-${itemId}`}>
      <select className={select} value={o} onChange={(e) => setO(e.target.value)} aria-label="Outcome">
        {["pending", "no_answer", "call_back", "meeting", "interested", "not_interested", "wrong_number"].map((v) => (
          <option key={v} value={v}>
            {v.replace("_", " ")}
          </option>
        ))}
      </select>
      <Input className="h-8 w-56" placeholder="Note (optional)" value={n} onChange={(e) => setN(e.target.value)} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "outcome", itemId, outcome: o, note: n || undefined }, "Saved")}>
        Save
      </Button>
    </div>
  );
}

export function StageForm({ companyId, stage }: { companyId: string; stage: string }) {
  const { busy, run } = useAct();
  return (
    <select
      className={select}
      disabled={busy}
      value={stage}
      aria-label="Stage"
      onChange={(e) => run({ action: "stage", companyId, stage: e.target.value }, "Stage updated")}
    >
      {["research", "to_contact", "contacted", "meeting", "qualified", "handed_to_bd", "not_a_fit"].map((v) => (
        <option key={v} value={v}>
          {v.replaceAll("_", " ")}
        </option>
      ))}
    </select>
  );
}

export function LogActivityForm({ companyId }: { companyId: string }) {
  const { busy, run } = useAct();
  const [kind, setKind] = useState("call");
  const [summary, setSummary] = useState("");
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select className={select} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          {["call", "visit", "meeting", "event", "note"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <Button size="sm" disabled={busy || summary.trim().length < 2} onClick={() => run({ action: "log", companyId, kind, summary }, "Logged", () => setSummary(""))}>
          Log
        </Button>
      </div>
      <Textarea rows={2} placeholder="What happened" value={summary} onChange={(e) => setSummary(e.target.value)} />
    </div>
  );
}

export function ConsentForm({ contactId, consent }: { contactId: string; consent: string }) {
  const { busy, run } = useAct();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  if (consent === "inbound") return null; // they contacted us: recorded automatically from the enquiry
  if (consent === "opted_in")
    return (
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => run({ action: "consent", contactId, consent: "none" }, "Consent removed")}>
        Remove consent
      </Button>
    );
  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        They opted in…
      </Button>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-8 w-64" placeholder="How (e.g. asked for details at Web Summit)" value={source} onChange={(e) => setSource(e.target.value)} />
      <Input className="h-8 w-36" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <Button size="sm" disabled={busy || source.trim().length < 3} onClick={() => run({ action: "consent", contactId, consent: "opted_in", source, date }, "Consent recorded", () => setOpen(false))}>
        Save
      </Button>
    </div>
  );
}

export function OptOutForm({ defaultKind = "email", defaultValue = "" }: { defaultKind?: string; defaultValue?: string }) {
  const { busy, run } = useAct();
  const [kind, setKind] = useState(defaultKind);
  const [value, setValue] = useState(defaultValue);
  const [reason, setReason] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className={select} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
        <option value="email">email</option>
        <option value="phone">phone</option>
        <option value="domain">domain</option>
      </select>
      <Input className="h-8 w-56" placeholder="Address, number or domain" value={value} onChange={(e) => setValue(e.target.value)} />
      <Input className="h-8 w-56" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant="outline" disabled={busy || value.length < 3 || reason.length < 2} onClick={() => run({ action: "opt_out", kind, value, reason }, "Added to the opt-out list", () => setValue(""))}>
        Add opt-out
      </Button>
    </div>
  );
}

export function ImportCsvForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await fetch("/api/crm/import", { method: "POST", body: new FormData(e.currentTarget) });
        const j = await r.json().catch(() => ({}));
        setBusy(false);
        if (!r.ok) return void toast.error(j.error ?? "Import failed");
        const x = j.result;
        toast.success(`${x.rows} rows: ${x.companiesCreated} new companies, ${x.companiesMatched} matched, ${x.contactsAdded} people, ${x.skippedSuppressed} opted out`);
        router.refresh();
      }}
    >
      <Input className="h-8 w-72" type="file" name="file" accept=".csv,text/csv" required data-testid="csv-file" />
      <input type="hidden" name="source" value="sellbird" />
      <Button type="submit" size="sm" variant="outline" disabled={busy} data-testid="csv-import">
        {busy ? "Importing…" : "Import CSV"}
      </Button>
    </form>
  );
}
