"use client";

import { useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SharePicker, type SharePerson, type ShareRoleOption } from "@/components/share-picker";
import { RUN_TIME_TEXT, type DueTodaySettings as Settings } from "@/lib/desk/due-today";
import { DESK_RECIPIENT_ROLES, DESK_ROLE_LABEL, type DeskRecipientRole } from "@/lib/desk/recipients";

// Task 641 — Settings › Desk reminder (admins only): the morning list of Desk tickets whose first reply or close is due today, and who gets it.
// Every control saves at once through PATCH /api/v2/settings/desk-due-today (the same pattern as Ticket check). Before migration 260 every control is
// disabled and the section says so; nothing is sent either (the cron finds no table).
const ROLE_OPTIONS: ShareRoleOption[] = DESK_RECIPIENT_ROLES.map((k) => ({ value: k, label: DESK_ROLE_LABEL[k] }));
const ROLE_HELP: Record<DeskRecipientRole, string> = {
  assignees: "Only the tickets they have replied on.",
  assigned_pm: "Only the tickets of their customers (the customers' PMs; a customer with no PM follows Settings › Escalation).",
  project_owner_pm: "Only the tickets of customers whose projects they own.",
  all_pm: "The full list.",
  all_developers: "The full list.",
  admins: "The full list.",
};
type Patch = Record<string, unknown>;

export function DeskDueTodaySettings({ initial, people, blocked, migrated, missingText }: { initial: Settings; people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access">; migrated: boolean; missingText: string }) {
  const [s, setS] = useState<Settings>(initial);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false); // one save at a time without disabling the controls (a disabled control drops keyboard focus to the page)
  const locked = !migrated;

  async function save(key: string, patch: Patch, undo: () => void) {
    if (!migrated || busy.current) { undo(); return; }
    busy.current = true;
    setSaving(key);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/desk-due-today", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        undo();
        setError(data?.error === "not_migrated" ? missingText : data?.error ?? "Couldn't save. Try again.");
      } else toast.success("Desk reminder saved");
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    busy.current = false;
    setSaving(null);
  }

  const setEnabled = (enabled: boolean) => { const prev = s; setS({ ...s, enabled }); void save("enabled", { enabled }, () => setS(prev)); };
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const skipped = s.recipientProfileIds.filter((id) => blocked[id]);
  const noRecipients = s.recipientRoles.length === 0 && s.recipientProfileIds.length === 0;

  return (
    <section aria-labelledby="desk-due-today" className="rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="desk-due-today" className="text-[15px] font-semibold text-[#0B1533]">Desk reminder</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">
        Every day at 06:00 Manila, weekends included, the Hub sends one list of Desk tickets that are still open: <strong className="font-semibold text-[#3A4565]">Reply due today</strong>, <strong className="font-semibold text-[#3A4565]">Close due today</strong> and <strong className="font-semibold text-[#3A4565]">Overdue</strong> (the first reply or the close is past due). It only reports: it never changes a ticket.
      </p>
      {!migrated && (
        <p role="alert" className="mt-3 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>
      )}
      <div className="mt-4 space-y-5" aria-busy={saving !== null}>
        <div className="flex min-h-5 items-center gap-2 text-[12px]" aria-live="polite">
          {saving && <><Loader2 size={13} className="animate-spin text-[#5F6A88]" aria-hidden /><span className="text-[#5F6A88]">Saving…</span></>}
        </div>
        {error && <p role="alert" className="-mt-3 text-[12px] text-[#C0392B]">{error}</p>}
        <label className={cn("flex items-start gap-3 rounded-lg border p-3", s.enabled ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]", locked ? "cursor-not-allowed opacity-60" : "cursor-pointer")}>
          <input type="checkbox" role="switch" checked={s.enabled} disabled={locked} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5 size-4 accent-[#007BFF]" />
          <span>
            <span className="block text-[13px] font-semibold text-[#0B1533]">{s.enabled ? "On" : "Off"}</span>
            <span className="block text-[12px] text-[#5F6A88]">{s.enabled ? `Sent at ${RUN_TIME_TEXT}, and only on a day with something due.` : "Nothing is sent while it is off."} Emails follow Settings › Escalation: the email mode and “Send emails to” (test inbox only while it is set).</span>
          </span>
        </label>

        <div>
          <h3 className="text-[12px] font-semibold text-[#3A4565]">Who gets it</h3>
          <p className="text-[12px] text-[#5F6A88]">Each person gets the bell and an email, no phone push. Assignees, Assigned PMs and Project owner PM get only their own tickets; the other roles and named people get the full list.</p>
          <div className="mt-2">
            <SharePicker
              aria-label="Who gets the Desk reminder"
              roles={ROLE_OPTIONS}
              people={people}
              value={{ roles: s.recipientRoles, userIds: s.recipientProfileIds }}
              disabled={locked}
              placeholder="Add roles or people…"
              emptyLabel="Nobody"
              onChange={(next) => {
                const prev = s;
                const roles = next.roles as DeskRecipientRole[];
                setS({ ...s, recipientRoles: roles, recipientProfileIds: next.userIds });
                void save("who", { recipient_roles: roles, recipient_profile_ids: next.userIds }, () => setS(prev));
              }}
            />
          </div>
          {noRecipients && <p className="mt-1 text-[12px] text-[#8A5A00]">Nobody is picked, so nothing will be sent.</p>}
          {skipped.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[12px] text-[#8A5A00]" aria-label="People who will not receive the reminder">
              {skipped.map((id) => <li key={id}><span className="font-semibold">{nameOf.get(id) ?? "Someone"}</span> won&apos;t receive it: {blocked[id] === "deactivated" ? "deactivated" : "no Desk Inbox access"}.</li>)}
            </ul>
          )}
          <ul className="mt-2 space-y-0.5 text-[12px] text-[#5F6A88]">
            {DESK_RECIPIENT_ROLES.map((k) => <li key={k}><span className="font-semibold text-[#3A4565]">{DESK_ROLE_LABEL[k]}:</span> {ROLE_HELP[k]}</li>)}
            <li><span className="font-semibold text-[#3A4565]">Named people:</span> the full list.</li>
            <li><span className="font-semibold text-[#3A4565]">Skipped always:</span> clients, deactivated users, and anyone whose role can&apos;t open Desk › Inbox.</li>
            <li><span className="font-semibold text-[#3A4565]">Left out of the list:</span> test tickets, tickets tagged as not a ticket, deleted tickets, tickets of customers with no project that counts, and tickets an admin counted as Met in the December trial.</li>
          </ul>
        </div>

      </div>
    </section>
  );
}
