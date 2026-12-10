"use client";

import { useId } from "react";
import { quarterOptions } from "../_lib/overview-view";

// Task 579 — the quarter dropdown. Task 578: today's period, the quarters that haven't started (disabled), and past quarters only once they are
// frozen (selectable: the overview then reads that quarter's frozen score). `current` is today's period, `selected` what the page shows.
export function QuarterSelect({ current, selected, today, frozen, onSelect, busy }: {
  current: { key: string; label: string } | null; selected: string | null; today: string | null; frozen: readonly string[];
  onSelect: (key: string) => void; busy?: boolean;
}) {
  const id = useId();
  if (!current || !today) return null;
  const opts = quarterOptions(current, today, frozen);
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="sr-only">Quarter</label>
      <select
        id={id} value={selected ?? current.key} aria-busy={busy || undefined} onChange={(e) => onSelect(e.target.value)}
        className="min-h-11 rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9"
      >
        {opts.map((o) => <option key={o.key} value={o.key} disabled={o.disabled}>{o.label}{o.status === "future" ? " (not started)" : o.status === "past" ? " (final)" : ""}</option>)}
      </select>
    </div>
  );
}
