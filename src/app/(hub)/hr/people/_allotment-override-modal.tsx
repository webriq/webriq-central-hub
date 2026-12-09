"use client";

import { useState } from "react";
import { toast } from "sonner";
import { allottedFor } from "@/lib/hr/credits";
import { formatDate } from "@/lib/hr/dates";
import { formatDays } from "@/lib/hr/format";
import type { AllotmentPeriod, EmployeeRow, LeaveTypeRow, OverrideRow } from "@/lib/hr/types";
import { Field } from "../_components/field";
import { Modal } from "../_components/modal";
import { useHrMutation } from "../_components/use-hr-mutation";
import { btn, fieldClass } from "../_components/ui";

/** Per-person allotment for each current period (task 659). Blank = company-wide, or prorated PTO for a new hire. */
export function AllotmentOverrideModal({ employee, types, periods, overrides, onClose, onSaved }: {
  employee: EmployeeRow;
  types: LeaveTypeRow[];
  periods: AllotmentPeriod[];
  overrides: OverrideRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const existing = (periodId: string) => overrides.find((o) => o.period_id === periodId)?.days_allotted ?? null;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(periods.map((p) => [p.id, existing(p.id) === null ? "" : String(existing(p.id))]))
  );
  const [error, setError] = useState<string | null>(null);
  const { run, busy } = useHrMutation();

  function defaultFor(p: AllotmentPeriod) {
    const type = types.find((t) => t.id === p.leave_type_id);
    return allottedFor({ period: p, typeCode: type?.code ?? "", dateHired: employee.date_hired, override: null });
  }

  async function save() {
    for (const p of periods) {
      const raw = values[p.id].trim();
      if (raw && (Number.isNaN(Number(raw)) || Number(raw) < 0)) return setError("Enter 0 or more days, or leave it blank for the default.");
    }
    setError(null);
    for (const p of periods) {
      const raw = values[p.id].trim();
      const before = existing(p.id);
      const ids = { employeeId: employee.id, periodId: p.id };
      const res = !raw
        ? before === null ? null : await run("DELETE", "/api/hr/leave-allotment-overrides", ids)
        : Number(raw) === before ? null : await run("PUT", "/api/hr/leave-allotment-overrides", { ...ids, daysAllotted: Number(raw) });
      if (res && !res.ok) return setError(res.error);
    }
    toast.success(`Saved allotments for ${employee.full_name}`);
    onSaved();
  }

  return (
    <Modal
      open
      title={`Allotments · ${employee.full_name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn.ghost} onClick={onClose}>Cancel</button>
          <button type="button" className={btn.blue} onClick={save} disabled={busy}>{busy ? "Saving…" : "Save allotments"}</button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="text-[12px] text-[#5F6A88]">
          Leave a field blank to use the default. Paid time off is prorated from the start date{employee.date_hired ? ` (${formatDate(employee.date_hired)})` : ", once one is set"}.
        </p>
        {periods.map((p) => {
          const d = defaultFor(p);
          const label = d.allotted === null ? "Unlimited" : formatDays(d.allotted, false);
          return (
            <Field
              key={p.id}
              label={types.find((t) => t.id === p.leave_type_id)?.name ?? "Leave"}
              htmlFor={`o-${p.id}`}
              hint={`${formatDate(p.period_start)} → ${formatDate(p.period_end)} · Default ${label}${d.source === "prorated" ? " (prorated)" : ""}`}
            >
              <input id={`o-${p.id}`} type="number" min={0} step={0.5} inputMode="decimal" placeholder={d.allotted === null ? "Unlimited" : String(d.allotted)} className={`${fieldClass} font-mono`} value={values[p.id]} onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))} />
            </Field>
          );
        })}
        {error && <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>}
      </form>
    </Modal>
  );
}
