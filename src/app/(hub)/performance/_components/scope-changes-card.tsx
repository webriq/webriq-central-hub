"use client";

import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { quarterLabel } from "@/lib/scorecard/project-scope";
import { DATE_TIME_FULL, LocalDateTime } from "@/components/local-date-time";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 597 — Exceptions: changes to this quarter's "Projects that count" list made after the quarter started. Each one carries its reason, so
// every manager can see a project being dropped mid-quarter. Hidden when there are none.
type Resp = { quarter: string | null; changes: { id: number; project: string; counts: boolean; reason: string | null; by: string | null; at: string }[] };

export function ScopeChangesCard() {
  const { data } = usePerformanceFetch<Resp>("/api/performance/project-scope/changes");
  if (!data || !data.quarter || data.changes.length === 0) return null;
  return (
    <SectionCard title={`Project list changes in ${quarterLabel(data.quarter)}`}>
      <ul className="divide-y divide-slate-100">
        {data.changes.map((c) => (
          <li key={c.id} className="flex flex-col gap-0.5 py-2 text-[13px]">
            <div className="font-semibold text-slate-900">{c.project}: {c.counts ? "switched on" : "switched off"}</div>
            <div className="text-slate-700">{c.reason}</div>
            <div className="text-[12px] text-slate-500">{c.by ?? "Someone"} · <LocalDateTime iso={c.at} options={DATE_TIME_FULL} /></div>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
