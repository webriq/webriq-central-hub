"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SharePicker, type SharePerson, type ShareRoleOption } from "@/components/share-picker";
import { DESK_RECIPIENT_ROLES, DESK_ROLE_LABEL, type DeskRecipientRole } from "@/lib/desk/recipients";
import { DEFAULT_DIGEST_RECIPIENTS, type DigestRecipients } from "@/lib/desk/digest-recipients";

// Task 646 — Settings › Desk triage › "Send the daily review to": who gets the 08:00 AI triage digest (task 603). Saves at once through PATCH /api/v2/settings/desk-triage
// (digest_recipient_roles + digest_recipient_profile_ids together; roles null = back to the default audience). Before migration 262 the picker is disabled and shows the default.
const ROLE_OPTIONS: ShareRoleOption[] = DESK_RECIPIENT_ROLES.map((k) => ({ value: k, label: DESK_ROLE_LABEL[k] }));
const ROLE_HELP: Record<DeskRecipientRole, string> = {
  assignees: "Only the tickets they have replied on.",
  assigned_pm: "Only the tickets of their customers (the customers' PMs; a customer with no PM follows Settings › Escalation).",
  project_owner_pm: "Only the tickets of customers whose projects they own.",
  all_pm: "The full digest.",
  all_developers: "The full digest.",
  admins: "The full digest.",
};
export type DigestProps = { ready: boolean; value: DigestRecipients; people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access"> };

export function DigestRecipientsPicker({ ready, value, people, blocked }: DigestProps) {
  const [v, setV] = useState<DigestRecipients>(value);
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
        setError(data?.error === "not_migrated" ? "Needs migration 262 (digest recipients)." : data?.error ?? "Couldn't save. Try again.");
      } else {
        toast.success("Daily review recipients saved");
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
      <h3 className="text-[12px] font-semibold text-[#3A4565]">Send the daily review to</h3>
      <p className="text-[12px] text-[#5F6A88]">
        The AI triage digest goes out on weekdays at 08:00 Manila: the bell and an email, no phone push. Emails follow Settings › Escalation (the email mode and “Send emails to”). Test-customer tickets go in the bell only, to the Test Users among the people picked.
      </p>
      {!ready && (
        <p role="status" className="mt-2 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-3 py-2 text-[12px] text-[#8A5A00]">Needs migration 262 (digest recipients). Until then the digest goes to all admins and all PMs.</p>
      )}
      <div className="mt-2 flex min-h-5 items-center gap-2 text-[12px]" aria-live="polite">
        {saving && <><Loader2 size={13} className="animate-spin text-[#5F6A88]" aria-hidden /><span className="text-[#5F6A88]">Saving…</span></>}
      </div>
      <div className="mt-1">
        <SharePicker
          aria-label="Who gets the daily AI triage review"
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
            void save({ digest_recipient_roles: roles, digest_recipient_profile_ids: next.userIds }, () => setV(prev));
          }}
        />
      </div>
      {!v.custom && ready && <p className="mt-1 text-[12px] text-[#5F6A88]">Default audience: all admins and all PMs. Nothing is saved until you change it.</p>}
      {v.custom && ready && (
        <button
          type="button"
          onClick={() => { const prev = v; setV(DEFAULT_DIGEST_RECIPIENTS); void save({ digest_recipient_roles: null }, () => setV(prev)); }}
          className="mt-1 rounded-md px-1 text-[12px] font-semibold text-[#007BFF] underline-offset-2 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
        >
          Reset to the default (all admins and all PMs)
        </button>
      )}
      {error && <p role="alert" className="mt-1 text-[12px] text-[#C0392B]">{error}</p>}
      {nobody && <p className="mt-1 text-[12px] text-[#8A5A00]">Nobody is picked, so no daily review is sent.</p>}
      {skipped.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[12px] text-[#8A5A00]" aria-label="People who will not receive the daily review">
          {skipped.map((id) => <li key={id}><span className="font-semibold">{nameOf.get(id) ?? "Someone"}</span> won&apos;t receive it: {blocked[id] === "deactivated" ? "deactivated" : "no Desk Inbox access"}.</li>)}
        </ul>
      )}
      <ul className="mt-2 space-y-0.5 text-[12px] text-[#5F6A88]">
        {DESK_RECIPIENT_ROLES.map((k) => <li key={k}><span className="font-semibold text-[#3A4565]">{DESK_ROLE_LABEL[k]}:</span> {ROLE_HELP[k]}</li>)}
        <li><span className="font-semibold text-[#3A4565]">Named people:</span> the full digest.</li>
        <li>Assignees, Assigned PMs and Project owner PMs see only their own tickets; spam, newsletters and tickets with no customer appear only in the full digest.</li>
      </ul>
      <p className="mt-2 text-[12px] text-[#5F6A88]"><span className="font-semibold text-[#3A4565]">Skipped always:</span> clients, deactivated users, and anyone whose role can&apos;t open Desk › Inbox.</p>
    </div>
  );
}
