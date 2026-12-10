"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatDate } from "@/lib/hr/dates";
import type { EmployeeRow } from "@/lib/hr/types";
import { Modal } from "../_components/modal";
import { btn } from "../_components/ui";

type Details = { mobile_phone: string | null; secondary_email: string | null; birthdate: string | null; address: string | null };
type State = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ok"; details: Details | null };

// Task 662 (D2) — read-only view of the private contact details a person entered on /profile.
// Session client: RLS (migration 241) lets only the person and HR managers read the row.
export function ContactDetailsModal({ employee, onClose }: { employee: EmployeeRow; onClose: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    if (!employee.profile_id) return;
    createClient()
      .from("profile_private_details")
      .select("mobile_phone, secondary_email, birthdate, address")
      .eq("profile_id", employee.profile_id)
      .maybeSingle()
      .then(({ data, error }) => setState(error ? { kind: "error", text: "Couldn't load contact details (is migration 241 applied?)." } : { kind: "ok", details: data }));
  }, [employee.profile_id]);

  const rows: [string, string | null][] = state.kind === "ok" && state.details
    ? [
        ["Mobile phone", state.details.mobile_phone],
        ["Contact email", state.details.secondary_email],
        ["Birthdate", state.details.birthdate && formatDate(state.details.birthdate)],
        ["Address", state.details.address],
      ]
    : [];

  return (
    <Modal open title={`Contact details · ${employee.full_name}`} onClose={onClose} footer={<button type="button" className={btn.ghost} onClick={onClose}>Close</button>}>
      {!employee.profile_id ? (
        <p className="text-[13px] text-[#5F6A88]">This person has no Hub account linked, so there are no contact details.</p>
      ) : state.kind === "loading" ? (
        <p className="flex items-center gap-2 text-[13px] text-[#5F6A88]"><Loader2 size={14} className="animate-spin" aria-hidden /> Loading…</p>
      ) : state.kind === "error" ? (
        <p role="alert" className="text-[13px] text-[#C0392B]">{state.text}</p>
      ) : !rows.some(([, v]) => v) ? (
        <p className="text-[13px] text-[#5F6A88]">{employee.full_name.split(" ")[0]} hasn&rsquo;t added contact details on their profile yet.</p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-[13px]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-semibold text-[#0B1533]">{label}</dt>
              <dd className="whitespace-pre-line break-words text-[#3A4565]">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-4 text-[11px] text-[#5F6A88]">Private: visible only to this person and HR admins.</p>
    </Modal>
  );
}
