"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { MIN_REASON, reasonOk } from "@/lib/scorecard/ticket-override";
import { Pill } from "./pill";

// Task 601 — the trial's per-ticket override on an SLA ticket row (and On-time's, if tickets are ever counted there again) (admins). "Count as Met" opens a reason dialog (the reason is shown
// on the row and on the Exceptions page); a counted override shows a pill and "Remove". The server decides; its refusal is shown inline.
type Sent = { status: number; error?: string };
const errorText = (r: Sent): string => {
  if (r.status === 403) return "Only admins can do this.";
  if (r.error === "reason_required") return `Write a reason of at least ${MIN_REASON} characters.`;
  if (r.error === "not_a_ticket") return "This is tagged as not a ticket, so it isn't scored.";
  if (r.error === "not_migrated") return "Not available yet: the database update for overrides has not been applied.";
  return "Could not save. Try again.";
};

async function send(body: Record<string, unknown>): Promise<Sent | null> {
  try {
    const res = await fetch("/api/performance/ticket-override", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    return { status: res.status, error: j?.error };
  } catch {
    return { status: 0 };
  }
}

export function TicketOverrideControl({ inboxId, ticketLabel, overridden, onChanged }: { inboxId: string; ticketLabel: string; overridden: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (open) field.current?.focus(); }, [open]);

  async function run(body: Record<string, unknown>, done: () => void) {
    setSaving(true);
    setError(null);
    const fail = await send(body);
    setSaving(false);
    if (fail) { setError(errorText(fail)); return; }
    done();
    onChanged();
  }

  const btn = "inline-flex min-h-11 items-center rounded-lg px-2 text-[12px] font-semibold text-[#0063D6] transition-colors hover:bg-[#E5F1FF] focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-0 md:py-1";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      {overridden ? (
        <>
          <Pill tone="neutral">Admin override</Pill>
          <button type="button" disabled={saving} onClick={() => run({ inbox_id: inboxId, action: "clear" }, () => undefined)} className={btn} aria-label={`Remove the override on ${ticketLabel}`}>
            {saving ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : "Remove"}
          </button>
          {error && <span role="alert" className="text-[11px] text-[#B42318]">{error}</span>}
        </>
      ) : (
        <button type="button" onClick={() => { setReason(""); setError(null); setOpen(true); }} className={btn} aria-label={`Count ${ticketLabel} as Met`}>Count as Met</button>
      )}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onKeyDown={(e) => { if (e.key === "Escape" && !saving) setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby={`override-title-${inboxId}`} className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <h2 id={`override-title-${inboxId}`} className="font-heading text-[16px] font-bold text-slate-900">Count {ticketLabel} as Met</h2>
            <p className="mt-1 text-[13px] text-slate-600">December trial only. The ticket counts as Met in SLA. The reason is shown on the row and on the Exceptions page.</p>
            <label htmlFor={`override-reason-${inboxId}`} className="mt-3 block text-[12px] font-semibold text-slate-700">Reason</label>
            <textarea
              id={`override-reason-${inboxId}`} ref={field} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13px] text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF]"
              placeholder="Why should this ticket count as Met?"
            />
            <div className="mt-1 text-[11px] text-slate-500">At least {MIN_REASON} characters.</div>
            {error && <p role="alert" className="mt-2 text-[12px] text-[#B42318]">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={saving} onClick={() => setOpen(false)} className="min-h-11 rounded-lg border border-slate-200 px-3 text-[13px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9">Cancel</button>
              <button
                type="button" disabled={saving || !reasonOk(reason)}
                onClick={() => run({ inbox_id: inboxId, action: "set", reason: reason.trim() }, () => setOpen(false))}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#007BFF] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-9"
              >
                {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}Count as Met
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
