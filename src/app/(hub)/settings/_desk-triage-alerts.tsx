"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SharePicker, type SharePerson, type ShareRoleOption } from "@/components/share-picker";
import { DESK_RECIPIENT_ROLES, DESK_ROLE_LABEL, type DeskRecipientRole } from "@/lib/desk/recipients";
import { DEFAULT_ALERT_RECIPIENTS, type AlertRecipients } from "@/lib/desk/alert-recipients";

// Task 649 PR3 — Settings › Desk triage › "Mood alerts go to": who is told when a client is irate, or frustrated on a High or Critical ticket. Saves at once through
// PATCH /api/v2/settings/desk-triage (alert_recipient_roles + alert_recipient_profile_ids together; roles null = back to the default, which writes NULL). Before migration 263
// the picker is disabled and shows the default.
const ROLE_OPTIONS: ShareRoleOption[] = DESK_RECIPIENT_ROLES.map((k) => ({ value: k, label: DESK_ROLE_LABEL[k] }));
const ROLE_HELP: Record<DeskRecipientRole, string> = {
  assignees: "The staff who have replied on that ticket.",
  assigned_pm: "The PMs of that ticket's customer; a customer with no PM follows Settings › Escalation.",
  project_owner_pm: "The owners of that customer's projects.",
  all_pm: "Every PM gets the alert and a phone push.",
  all_developers: "Every developer gets the alert and a phone push.",
  admins: "Every admin gets the alert and a phone push.",
};
export type AlertProps = { ready: boolean; value: AlertRecipients; people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access"> };

export function AlertRecipientsPicker({ ready, value, people, blocked }: AlertProps) {
  const [v, setV] = useState<AlertRecipients>(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false); // one save at a time without disabling the picker (a disabled control drops keyboard focus)
  const router = useRouter();
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const skipped = v.profileIds.filter((id) => blocked[id]);
  const nobody = v.roles.length === 0 && v.profileIds.length === 0;

  async function save(patch: Record<string, unknown>, undo: () => void) {
    if (!ready || busy.current) { undo(); return; }
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/desk-triage", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        undo();
        setError(data?.error === "not_migrated" ? "Needs migration 263 (mood alert recipients)." : data?.error ?? "Couldn't save. Try again.");
      } else {
        toast.success("Mood alert recipients saved");
        router.refresh(); // Browser Back must not show the old list from the cached page
      }
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    busy.current = false;
    setSaving(false);
  }

  return (
    <div>
      <h3 className="text-[12px] font-semibold text-[#3A4565]">Mood alerts go to</h3>
      <p className="text-[12px] text-[#5F6A88]">
        When the switch above is on, one alert per ticket: the bell, a phone push and an email (emails follow Settings › Escalation). Test-customer tickets alert only the Test Users among the people picked, in the bell.
      </p>
      {!ready && (
        <p role="status" className="mt-2 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-3 py-2 text-[12px] text-[#8A5A00]">Needs migration 263 (mood alert recipients). Until then alerts go to the customer&apos;s PMs.</p>
      )}
      <div className="mt-2 flex min-h-5 items-center gap-2 text-[12px]" aria-live="polite">
        {saving && <><Loader2 size={13} className="animate-spin text-[#5F6A88]" aria-hidden /><span className="text-[#5F6A88]">Saving…</span></>}
      </div>
      <div className="mt-1">
        <SharePicker
          aria-label="Who gets the mood alerts"
          roles={ROLE_OPTIONS}
          people={people}
          value={{ roles: v.roles, userIds: v.profileIds }}
          disabled={!ready}
          placeholder="Add roles or people…"
          emptyLabel="Nobody"
          onChange={(next) => {
            const prev = v;
            const roles = next.roles as DeskRecipientRole[];
            setV({ custom: true, roles, profileIds: next.userIds });
            void save({ alert_recipient_roles: roles, alert_recipient_profile_ids: next.userIds }, () => setV(prev));
          }}
        />
      </div>
      {!v.custom && ready && <p className="mt-1 text-[12px] text-[#5F6A88]">Default audience: the customer&apos;s PMs. Nothing is saved until you change it.</p>}
      {v.custom && ready && (
        <button
          type="button"
          onClick={() => { const prev = v; setV(DEFAULT_ALERT_RECIPIENTS); void save({ alert_recipient_roles: null }, () => setV(prev)); }}
          className="mt-1 rounded-md px-1 text-[12px] font-semibold text-[#007BFF] underline-offset-2 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
        >
          Reset to the default (the customer&apos;s PMs)
        </button>
      )}
      {error && <p role="alert" className="mt-1 text-[12px] text-[#C0392B]">{error}</p>}
      {nobody && <p className="mt-1 text-[12px] text-[#8A5A00]">Nobody is picked, so no mood alert is sent.</p>}
      {skipped.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[12px] text-[#8A5A00]" aria-label="People who will not receive mood alerts">
          {skipped.map((id) => <li key={id}><span className="font-semibold">{nameOf.get(id) ?? "Someone"}</span> won&apos;t receive them: {blocked[id] === "deactivated" ? "deactivated" : "no Desk Inbox access"}.</li>)}
        </ul>
      )}
      <ul className="mt-2 space-y-0.5 text-[12px] text-[#5F6A88]">
        {DESK_RECIPIENT_ROLES.map((k) => <li key={k}><span className="font-semibold text-[#3A4565]">{DESK_ROLE_LABEL[k]}:</span> {ROLE_HELP[k]}</li>)}
        <li><span className="font-semibold text-[#3A4565]">Named people:</span> every alert.</li>
        <li><span className="font-semibold text-[#3A4565]">Whole-group roles</span> (All PMs, All developers, All admins) send a phone push to everyone in that group.</li>
      </ul>
      <p className="mt-2 text-[12px] text-[#5F6A88]"><span className="font-semibold text-[#3A4565]">Skipped always:</span> clients, deactivated users, and anyone whose role can&apos;t open Desk › Inbox.</p>
    </div>
  );
}
