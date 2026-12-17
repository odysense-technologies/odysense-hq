"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

async function post(body: object) {
  const r = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Failed");
  return j as { id?: string };
}

type P = { id?: string; name?: string; clientName?: string; clientEmail?: string | null; scope?: string | null; status?: string; startDate?: string | null; dueDate?: string | null; valueQar?: string | null; repos?: string[] };

const num = (s: string) => (s.trim() ? Number(s.replace(/,/g, "")) : undefined);

export function ProjectForm({ project }: { project?: P }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    name: project?.name ?? "",
    clientName: project?.clientName ?? "",
    clientEmail: project?.clientEmail ?? "",
    scope: project?.scope ?? "",
    status: project?.status ?? "active",
    startDate: project?.startDate ?? "",
    dueDate: project?.dueDate ?? "",
    valueQar: project?.valueQar ? String(Number(project.valueQar)) : "",
    repos: (project?.repos ?? []).join(", "),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const field = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`p-${k}`}>{label}</Label>
      <Input id={`p-${k}`} value={f[k]} onChange={set(k)} {...props} />
    </div>
  );
  return (
    <form
      className="grid gap-3 rounded-2xl border bg-card p-5 sm:grid-cols-2"
      data-testid="project-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const body = {
            name: f.name,
            clientName: f.clientName,
            clientEmail: f.clientEmail.trim(),
            scope: f.scope,
            status: f.status,
            ...(f.startDate ? { startDate: f.startDate } : {}),
            ...(f.dueDate ? { dueDate: f.dueDate } : {}),
            ...(num(f.valueQar) !== undefined ? { valueQar: num(f.valueQar) } : {}),
            repos: f.repos.split(/[,\s]+/).map((r) => r.trim()).filter(Boolean),
          };
          const j = await post(project?.id ? { action: "update", id: project.id, ...body } : { action: "create", ...body });
          toast.success(project?.id ? "Saved" : "Project added");
          if (!project?.id && j.id) router.push(`/projects/${j.id}`);
          else router.refresh();
        } catch (err) {
          toast.error((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {field("name", "Project", { required: true, placeholder: "e.g. Layla Abayas online store" })}
      {field("clientName", "Client", { required: true })}
      {field("clientEmail", "Client email (for status updates)", { type: "email" })}
      <div className="space-y-1">
        <Label htmlFor="p-status">Status</Label>
        <select id="p-status" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.status} onChange={set("status")}>
          {["planning", "active", "on_hold", "done", "cancelled"].map((s) => (
            <option key={s} value={s}>
              {s.replace("_", " ")}
            </option>
          ))}
        </select>
      </div>
      {field("startDate", "Start", { type: "date" })}
      {field("dueDate", "Due", { type: "date" })}
      {field("valueQar", "Value (QAR)", { inputMode: "decimal" })}
      {field("repos", "GitHub repositories (owner/name, comma-separated)")}
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="p-scope">Scope</Label>
        <Textarea id="p-scope" rows={4} value={f.scope} onChange={set("scope")} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy} data-testid="save-project">
          {busy ? "Saving…" : project?.id ? "Save" : "Add project"}
        </Button>
      </div>
    </form>
  );
}

export function MilestoneForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [pay, setPay] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-8 w-64" placeholder="Milestone" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Input className="h-8 w-40" type="date" aria-label="Due" value={due} onChange={(e) => setDue(e.target.value)} />
      <Input className="h-8 w-36" placeholder="Payment (QAR)" inputMode="decimal" value={pay} onChange={(e) => setPay(e.target.value)} />
      <Button
        size="sm"
        variant="outline"
        disabled={busy || title.trim().length < 2}
        onClick={async () => {
          setBusy(true);
          try {
            await post({ action: "milestone", projectId, title, ...(due ? { dueDate: due } : {}), ...(num(pay) !== undefined ? { paymentQar: num(pay) } : {}) });
            setTitle("");
            setDue("");
            setPay("");
            router.refresh();
          } catch (err) {
            toast.error((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Add milestone
      </Button>
    </div>
  );
}

export function MilestoneActions({ id, status, paid, hasPayment }: { id: string; status: string; paid: boolean; hasPayment: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const go = async (body: object) => {
    setBusy(true);
    try {
      await post({ action: "milestone_status", id, ...body });
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex gap-1">
      {status !== "done" && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => go({ status: "done" })}>
          Mark done
        </Button>
      )}
      {hasPayment && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => go({ paid: !paid })}>
          {paid ? "Mark unpaid" : "Mark paid"}
        </Button>
      )}
    </span>
  );
}

export function ChangeRequestActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const go = async (to: string) => {
    setBusy(true);
    try {
      await post({ action: "change_request", id, status: to });
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (status === "logged")
    return (
      <span className="flex gap-1">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => go("accepted")}>
          Accept
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => go("declined")}>
          Decline
        </Button>
      </span>
    );
  if (status === "accepted")
    return (
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => go("done")}>
        Mark done
      </Button>
    );
  return null;
}
