"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SharePicker, type SharePerson, type ShareRoleOption } from "@/components/share-picker";
import {
  CHECK_LABEL, ON_HOLD_DAYS, STALE_DAYS, TOGGLE_CHECKS, type RecipientKind, type RunDays, type TicketCheckSettings as Settings, type ToggleCheck,
} from "@/lib/desk/ticket-check";
import { DESK_RECIPIENT_ROLES, DESK_ROLE_LABEL } from "@/lib/desk/recipients";

// Task 625 — Settings › Ticket check (admins only): the daily check of Desk › Tickets (05:00 Manila), what it looks for, and who is told.
// Every control saves at once through PATCH /api/v2/settings/ticket-check (the same pattern as Desk triage). Before migration 245 every control is
// disabled and the section says so; nothing is sent either (the cron finds no table).
const CHECK_HELP: Record<ToggleCheck, string> = {
  unassigned: "No one is assigned.",
  no_severity: "Severity is empty or None.",
  overdue: "The due date (and time) has passed, Manila time.",
  no_due: "There is no due date.",
  stale: "No update for the number of days set below.",
  on_hold_long: "On hold for longer than the number of days set below.",
};
const RUN_TEXT: Record<RunDays, { label: string; help: string }> = {
  weekdays: { label: "Mon–Fri", help: "Runs at 05:00 Manila on weekdays. Nothing is sent on Saturday and Sunday." },
  daily: { label: "Every day", help: "Runs at 05:00 Manila every day, weekends included." },
};
const ROLE_OPTIONS: ShareRoleOption[] = DESK_RECIPIENT_ROLES.map((k) => ({ value: k, label: DESK_ROLE_LABEL[k] }));
const ROLE_HELP: Record<RecipientKind, string> = {
  assignees: "Only the tickets they are assigned to.",
  assigned_pm: "Only tickets on projects where they are a PM member.",
  project_owner_pm: "Only tickets on projects they own.",
  all_pm: "Every ticket.",
  all_developers: "Every ticket.",
  admins: "Every ticket.",
};

type Patch = Record<string, unknown>;

export function TicketCheckSettings({ initial, people, migrated, missingText }: { initial: Settings; people: SharePerson[]; migrated: boolean; missingText: string }) {
  const [s, setS] = useState<Settings>(initial);
  const [stale, setStale] = useState(String(initial.staleDays));
  const [hold, setHold] = useState(String(initial.onHoldDays));
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = !migrated || saving !== null;

  async function save(key: string, patch: Patch, undo: () => void) {
    if (!migrated) return;
    setSaving(key);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/ticket-check", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        undo();
        setError(data.error === "not_migrated" ? missingText : data.error ?? `HTTP ${res.status}`);
      } else toast.success("Ticket check saved");
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    setSaving(null);
  }

  const setEnabled = (enabled: boolean) => { const prev = s; setS({ ...s, enabled }); void save("enabled", { enabled }, () => setS(prev)); };
  const setRunDays = (runDays: RunDays) => { const prev = s; setS({ ...s, runDays }); void save("run", { run_days: runDays }, () => setS(prev)); };
  const setAi = (aiSuggestions: boolean) => { const prev = s; setS({ ...s, aiSuggestions }); void save("ai", { ai_suggestions: aiSuggestions }, () => setS(prev)); };
  const setCheck = (k: ToggleCheck, on: boolean) => { const prev = s; setS({ ...s, checks: { ...s.checks, [k]: on } }); void save(`check-${k}`, { checks: { [k]: on } }, () => setS(prev)); };

  function saveDays(field: "staleDays" | "onHoldDays") {
    const range = field === "staleDays" ? STALE_DAYS : ON_HOLD_DAYS;
    const raw = field === "staleDays" ? stale : hold;
    const n = Number(raw);
    const reset = () => (field === "staleDays" ? setStale(String(s.staleDays)) : setHold(String(s.onHoldDays)));
    if (!Number.isInteger(n) || n < range.min || n > range.max) {
      setError(`Use a whole number from ${range.min} to ${range.max}.`);
      reset();
      return;
    }
    if (n === s[field]) return;
    const prev = s;
    setS({ ...s, [field]: n });
    void save(field, { [field === "staleDays" ? "stale_days" : "on_hold_days"]: n }, () => { setS(prev); reset(); });
  }

  const noRecipients = s.recipientRoles.length === 0 && s.recipientProfileIds.length === 0;

  return (
    <section aria-labelledby="ticket-check" className="@container min-w-0 rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="ticket-check" className="text-[15px] font-semibold text-[#0B1533]">Ticket check</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">
        Every morning at 05:00 Manila the Hub looks at every ticket in Desk › Tickets that is not closed and tells people about the ones that need a look. It only reports: it never changes a ticket.
      </p>
      {!migrated && (
        <p role="alert" className="mt-3 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>
      )}
      <div className="mt-4 space-y-5">
        <label className={cn("flex items-start gap-3 rounded-lg border p-3", s.enabled ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]", locked ? "cursor-not-allowed opacity-60" : "cursor-pointer")}>
          <input type="checkbox" role="switch" checked={s.enabled} disabled={locked} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 size-4 accent-[#007BFF]" />
          <span>
            <span className="block text-[13px] font-semibold text-[#0B1533]">{s.enabled ? "On" : "Off"}</span>
            <span className="block text-[12px] text-[#5F6A88]">{s.enabled ? "The check runs on the days below." : "Nothing is checked or sent."} Emails follow Settings › Escalation: the email mode and “Send emails to” (test inbox only while it is set).</span>
          </span>
        </label>

        <fieldset disabled={locked} aria-disabled={locked}>
          <legend className="text-[12px] font-semibold text-[#3A4565]">Run on</legend>
          <div className="mt-2 grid gap-2 @xl:grid-cols-2">
            {(Object.keys(RUN_TEXT) as RunDays[]).map((d) => (
              <label key={d} className={cn("rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-[#007BFF]/40", locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-[#F4F6FB]", s.runDays === d ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]")}>
                <span className="flex items-center gap-2">
                  <input type="radio" name="ticket-check-run" value={d} checked={s.runDays === d} disabled={locked} onChange={() => setRunDays(d)} className="accent-[#007BFF]" />
                  <span className="text-[13px] font-semibold text-[#0B1533]">{RUN_TEXT[d].label}</span>
                </span>
                <span className="mt-1 block text-[12px] text-[#5F6A88]">{RUN_TEXT[d].help}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={locked} aria-disabled={locked}>
          <legend className="text-[12px] font-semibold text-[#3A4565]">What it looks for</legend>
          <ul className="mt-2 grid gap-2 @xl:grid-cols-2">
            {TOGGLE_CHECKS.map((k) => (
              <li key={k}>
                <label className={cn("flex h-full items-start gap-2 rounded-lg border border-[#E2E7F2] p-3", locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-[#F4F6FB]")}>
                  <input type="checkbox" checked={s.checks[k]} disabled={locked} onChange={(e) => setCheck(k, e.target.checked)} className="mt-0.5 accent-[#007BFF]" />
                  <span>
                    <span className="block text-[13px] font-semibold text-[#0B1533]">{CHECK_LABEL[k]}</span>
                    <span className="block text-[12px] text-[#5F6A88]">{CHECK_HELP[k]}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-[#5F6A88]">Escalated tickets (status Escalated) are always listed.</p>
          <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
            {([["staleDays", "ticket-stale", "Stale after (days)", stale, setStale, STALE_DAYS], ["onHoldDays", "ticket-hold", "On hold too long after (days)", hold, setHold, ON_HOLD_DAYS]] as const).map(([field, id, label, value, set, range]) => (
              <div key={id}>
                <label htmlFor={id} className="block text-[12px] font-semibold text-[#3A4565]">{label}</label>
                <input
                  id={id} type="number" min={range.min} max={range.max} step={1} value={value} disabled={locked}
                  onChange={(e) => set(e.target.value)} onBlur={() => saveDays(field)} onKeyDown={(e) => { if (e.key === "Enter") saveDays(field); }}
                  className="mt-1 h-8 w-20 rounded-[8px] border border-[#E2E7F2] px-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60"
                />
              </div>
            ))}
            <p className="text-[12px] text-[#5F6A88]">Calendar days, weekends included.</p>
          </div>
        </fieldset>

        <div>
          <h3 className="text-[12px] font-semibold text-[#3A4565]">Who is told</h3>
          <p className="text-[12px] text-[#5F6A88]">One digest per person, with only the tickets they may see. Nothing is sent to someone with no flagged tickets.</p>
          <div className="mt-2">
            <SharePicker
              aria-label="Who is told about flagged tickets"
              roles={ROLE_OPTIONS}
              people={people}
              value={{ roles: s.recipientRoles, userIds: s.recipientProfileIds }}
              disabled={locked}
              placeholder="Add roles or people…"
              emptyLabel="Nobody"
              onChange={(next) => {
                const prev = s;
                const roles = next.roles as RecipientKind[];
                setS({ ...s, recipientRoles: roles, recipientProfileIds: next.userIds });
                void save("who", { recipient_roles: roles, recipient_profile_ids: next.userIds }, () => setS(prev));
              }}
            />
          </div>
          {noRecipients && <p className="mt-1 text-[12px] text-[#8A5A00]">Nobody is picked, so nothing will be sent.</p>}
          <ul className="mt-2 space-y-0.5 text-[12px] text-[#5F6A88]">
            {DESK_RECIPIENT_ROLES.map((k) => <li key={k}><span className="font-semibold text-[#3A4565]">{DESK_ROLE_LABEL[k]}:</span> {ROLE_HELP[k]}</li>)}
            <li><span className="font-semibold text-[#3A4565]">Named people:</span> every ticket.</li>
          </ul>
        </div>

        <label className={cn("flex items-start gap-2 rounded-lg border border-[#E2E7F2] p-3", locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-[#F4F6FB]")}>
          <input type="checkbox" checked={s.aiSuggestions} disabled={locked} onChange={(e) => setAi(e.target.checked)} className="mt-0.5 accent-[#007BFF]" />
          <span>
            <span className="block text-[13px] font-semibold text-[#0B1533]">AI suggestions</span>
            <span className="block text-[12px] text-[#5F6A88]">For up to 30 tickets a run, the AI suggests a severity for a ticket with none (shown as “AI suggests”, never saved to the ticket) and adds a one-line “what is needed” to stale and on-hold tickets. Test data is never sent to the AI.</span>
          </span>
        </label>

        <div className="flex min-h-5 items-center gap-2 text-[12px]" aria-live="polite">
          {saving && <><Loader2 size={13} className="animate-spin text-[#5F6A88]" aria-hidden /><span className="text-[#5F6A88]">Saving…</span></>}
        </div>
        {error && <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>}
      </div>
    </section>
  );
}
