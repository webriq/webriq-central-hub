"use client";

import { useId } from "react";
import { quarterOptions } from "../_lib/overview-view";

// Task 579 — the quarter dropdown. The current period is selected; quarters that haven't started are disabled, and past ones stay disabled until
// the overview API can serve them (task 578, PAST_QUARTERS_SELECTABLE).
export function QuarterSelect({ current, computedAt }: { current: { key: string; label: string } | null; computedAt: string | null }) {
  const id = useId();
  if (!current || !computedAt) return null;
  const today = new Date(new Date(computedAt).getTime() + 8 * 3_600_000).toISOString().slice(0, 10); // Manila date
  const opts = quarterOptions(current, today);
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="sr-only">Quarter</label>
      <select id={id} value={current.key} onChange={() => undefined} className="min-h-11 rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9">
        {opts.map((o) => <option key={o.key} value={o.key} disabled={o.disabled}>{o.label}{o.status === "future" ? " (not started)" : ""}</option>)}
      </select>
    </div>
  );
}
