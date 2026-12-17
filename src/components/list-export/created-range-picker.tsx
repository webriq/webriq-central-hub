"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { DayPanel, WeekPanel, MonthPanel, RangePanel } from "@/app/(hub)/dashboard/timelogs/_time-period-panels";
import { periodLabel } from "@/app/(hub)/dashboard/timelogs/_time-logs-shared";
import type { DuePeriod } from "@/lib/list-filters/params";
import { createdBounds, type CreatedRange } from "@/lib/exports/created-range";

// Task 665 — the "Created" section of the Export panel: one-click presets plus a "Custom…" period built from Time Logs'
// Day/Week/Month/Range panels (same tab + draft → Cancel/OK pattern as the Due date filter). Split from `export-menu.tsx`.

const TABS: { mode: DuePeriod["mode"]; label: string }[] = [
  { mode: "day", label: "Day" },
  { mode: "week", label: "Week" },
  { mode: "month", label: "Month" },
  { mode: "range", label: "Range" },
];

function monthOf(d: Date): DuePeriod {
  return { mode: "month", year: d.getFullYear(), month: d.getMonth() };
}

const PRESETS: { key: string; label: string; value: () => CreatedRange }[] = [
  { key: "any", label: "Any time", value: () => null },
  { key: "week", label: "This week", value: () => ({ mode: "week", date: new Date() }) },
  { key: "month", label: "This month", value: () => monthOf(new Date()) },
  { key: "last-month", label: "Last month", value: () => monthOf(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)) },
];

/** The panel's default range: this month. */
export function defaultCreatedRange(): CreatedRange {
  return monthOf(new Date());
}

/** Two ranges are the same choice when they cover the same instants. */
function sameRange(a: CreatedRange, b: CreatedRange): boolean {
  return JSON.stringify(createdBounds(a)) === JSON.stringify(createdBounds(b));
}

// Same anchor-carrying tab switch as the Due date filter.
function draftForMode(mode: DuePeriod["mode"], current: CreatedRange): DuePeriod {
  const anchor = !current ? new Date()
    : current.mode === "day" || current.mode === "week" ? current.date
    : current.mode === "range" ? current.from
    : new Date(current.year, current.month, 1);
  switch (mode) {
    case "day": return { mode: "day", date: anchor };
    case "week": return { mode: "week", date: anchor };
    case "month": return { mode: "month", year: anchor.getFullYear(), month: anchor.getMonth() };
    case "range": return { mode: "range", from: anchor, to: anchor };
  }
}

/** Pill toggle used for the presets here and the format choice in the Export panel. */
export function chipClass(active: boolean) {
  return cn(
    "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60 disabled:cursor-not-allowed",
    active
      ? "border-[#071133] bg-[#071133] text-white"
      : "border-[#E2E7F2] bg-white text-[#3A4565] hover:border-[#A8C6F5] hover:text-[#0B1533]",
  );
}

export function CreatedRangePicker({
  value, onChange, disabled, onEditingChange,
}: {
  value: CreatedRange;
  onChange: (next: CreatedRange) => void;
  disabled: boolean;
  /** True while a custom period is being picked but not yet applied (the parent holds Download until OK/Cancel). */
  onEditingChange: (editing: boolean) => void;
}) {
  const [custom, setCustomState] = useState<DuePeriod | null>(null);

  function setCustom(next: DuePeriod | null) {
    setCustomState(next);
    onEditingChange(next !== null);
  }

  const actions = (
    <>
      <button
        type="button"
        onClick={() => setCustom(null)}
        className="px-3 py-1.5 rounded-full text-[12px] font-medium text-[#5F6A88] hover:text-[#0B1533] cursor-pointer transition-colors"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={() => {
          if (custom) onChange(custom);
          setCustom(null);
        }}
        className="px-4 py-1.5 rounded-full bg-[#FB914E] text-[#471F02] text-[12px] font-semibold hover:bg-[#E2762F] hover:text-white cursor-pointer transition-colors"
      >
        OK
      </button>
    </>
  );

  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#5F6A88]">Created</span>
        <span className="text-[11px] font-semibold text-[#0063D6] truncate">{value ? periodLabel(value) : "Any time"}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {PRESETS.map((p) => {
          const v = p.value();
          const isActive = !custom && sameRange(value, v);
          return (
            <button
              key={p.key}
              type="button"
              disabled={disabled}
              onClick={() => { onChange(v); setCustom(null); }}
              aria-pressed={isActive}
              className={chipClass(isActive)}
            >
              {p.label}
            </button>
          );
        })}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setCustom(custom ? null : draftForMode(value?.mode ?? "range", value))}
          aria-expanded={!!custom}
          className={chipClass(!!custom)}
        >
          Custom…
        </button>
      </div>

      {custom && (
        <div className="mt-3 rounded-[10px] border border-[#EDF0F7] p-3">
          <div className="flex items-center justify-center gap-1 mb-3 border-b border-[#EDF0F7]">
            {TABS.map((t) => (
              <button
                key={t.mode}
                type="button"
                onClick={() => setCustom(draftForMode(t.mode, custom))}
                className={cn(
                  "px-3 py-2 text-[12px] font-semibold cursor-pointer transition-colors border-b-2 -mb-px",
                  custom.mode === t.mode ? "border-[#FB914E] text-[#0B1533]" : "border-transparent text-[#5F6A88] hover:text-[#0B1533]",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {custom.mode === "day" && (
            <DayPanel draft={custom.date} onChange={(date) => setCustom({ mode: "day", date })} actions={actions} />
          )}
          {custom.mode === "week" && (
            <WeekPanel draft={custom.date} onChange={(date) => setCustom({ mode: "week", date })} actions={actions} />
          )}
          {custom.mode === "month" && (
            <MonthPanel
              draft={{ year: custom.year, month: custom.month }}
              onChange={(next) => setCustom({ mode: "month", ...next })}
              actions={actions}
            />
          )}
          {custom.mode === "range" && (
            <RangePanel
              draft={{ from: custom.from, to: custom.to }}
              onChange={(next) => setCustom({ mode: "range", ...next })}
              actions={actions}
            />
          )}
        </div>
      )}
    </div>
  );
}
