"use client";

import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { DATE_TIME_FULL, LocalDateTime } from "@/components/local-date-time";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 601 — Exceptions: the December trial's tickets an admin counted as Met, each with its reason, so every manager can see them. Hidden when there are none.
type Resp = { overrides: { inbox_id: string; ticket: string | null; subject: string; reason: string; by: string | null; at: string }[] };

export function TicketOverridesCard() {
  const { data } = usePerformanceFetch<Resp>("/api/performance/ticket-override");
  if (!data || data.overrides.length === 0) return null;
  return (
    <SectionCard title="Tickets counted as Met (December 2026 trial)">
      <ul className="divide-y divide-slate-100">
        {data.overrides.map((o) => (
          <li key={o.inbox_id} className="flex flex-col gap-0.5 py-2 text-[13px]">
            <div className="font-semibold text-slate-900">{o.ticket ? `${o.ticket}: ` : ""}{o.subject}</div>
            <div className="text-slate-700">{o.reason}</div>
            <div className="text-[12px] text-slate-500">{o.by ?? "An admin"} · <LocalDateTime iso={o.at} options={DATE_TIME_FULL} /></div>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
