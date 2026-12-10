"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { LEVEL_WORD } from "../_lib/overview-view";
import { ESC_FILTERS, LADDER_NOTE, channelsText, filterCount, filterParam, hiddenEscLine, lastActivityText, type EscFilter, type EscResponse } from "../_lib/escalations-view";
import { fmtDay } from "../_lib/overview-view";
import { PageHeader } from "./page-header";
import { CountedOnlyLine } from "./counted-only-line";
import { Pill } from "./pill";
import { Pagination } from "./pagination";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 526 — /performance/escalations. Items with a risk level (524), limited by the API to projects the viewer can open (R19). The counts on the
// filters are the API's counts of those visible items. The assignee is shown so work gets routed; nothing here counts or ranks by person.

const TONE: Record<string, "bad" | "wait" | "neutral"> = { critical: "bad", overdue: "bad", all_hands: "bad", high_risk: "wait", stale: "neutral" };

export function EscalationsView() {
  const [filter, setFilter] = useState<EscFilter>("all");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = usePerformanceFetch<EscResponse>(`/api/performance/escalations?page=${page}${filterParam(filter)}`);
  const items = data?.items ?? [];
  const hidden = hiddenEscLine(data?.hidden_count);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Escalations" subtitle="Work that needs attention before it slips. Tracks the team, never individuals." />
      <CountedOnlyLine outside={data?.outside_count} />

      <div role="group" aria-label="Filter by level" className="flex flex-wrap gap-2">
        {ESC_FILTERS.map((f) => (
          <button
            key={f.key} type="button" aria-pressed={filter === f.key}
            onClick={() => { setFilter(f.key); setPage(1); }}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9",
              filter === f.key ? "border-[#007BFF] bg-[#E5F1FF] text-[#0063D6]" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
            )}
          >
            {f.label}<span className="font-mono text-[11px]">{filterCount(data?.counts, f.key)}</span>
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-[#F0C2BC] bg-[#FDE8E4] px-3 py-2 text-[13px] text-[#B42318]">
          <AlertTriangle size={14} aria-hidden="true" />{error}
          <button type="button" onClick={reload} className="min-h-11 px-3 font-semibold underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Retry</button>
        </p>
      )}
      {data?.unavailable && <p role="status" className="text-[13px] text-slate-600">Escalations aren&apos;t available yet.</p>}

      <SectionCard title={filter === "all" ? "All escalations" : `${ESC_FILTERS.find((f) => f.key === filter)?.label} items`} noPad>
        {loading && !data ? <p role="status" className="px-5 py-6 text-[13px] text-slate-500">Loading…</p>
          : items.length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-6 text-[13px] text-slate-600">
              <CheckCircle2 size={16} className="text-[#177E48]" aria-hidden="true" />
              <span>Nothing needs attention. Every item is on track.</span>
            </div>
          ) : (
            <div className={cn(loading && "opacity-60")}>
              <table className="w-full text-left text-[13px]">
                <thead className="hidden min-[900px]:table-header-group">
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th scope="col" className="px-5 py-2.5">Level</th>
                    <th scope="col" className="px-3 py-2.5">Item</th>
                    <th scope="col" className="px-3 py-2.5">Project</th>
                    <th scope="col" className="px-3 py-2.5">Assignee</th>
                    <th scope="col" className="px-3 py-2.5">Due</th>
                    <th scope="col" className="px-3 py-2.5">Last activity</th>
                    <th scope="col" className="px-5 py-2.5">Notified</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={`${r.type}:${r.id}`} className="block border-b border-slate-100 px-5 py-3 min-[900px]:table-row min-[900px]:px-0 min-[900px]:py-0">
                      <td className="block min-[900px]:table-cell min-[900px]:px-5 min-[900px]:py-2.5"><Pill tone={TONE[r.level] ?? "neutral"}>{LEVEL_WORD[r.level] ?? r.level}</Pill></td>
                      <td className="block min-[900px]:table-cell min-[900px]:px-3 min-[900px]:py-2.5">
                        <span className="text-[11px] font-medium text-slate-500">{r.type === "task" ? "Task" : "Ticket"}</span>
                        {r.display_id && <span className="ml-2 font-mono text-[11px] text-slate-500">{r.display_id}</span>}
                        <div>{r.href ? <Link href={r.href} className="font-medium text-slate-900 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">{r.title}</Link> : <span className="font-medium text-slate-900">{r.title}</span>}</div>
                      </td>
                      <td className="block text-slate-600 min-[900px]:table-cell min-[900px]:px-3 min-[900px]:py-2.5"><span className="text-[11px] text-slate-500 min-[900px]:hidden">Project: </span>{r.project ?? "—"}</td>
                      <td className="block text-slate-600 min-[900px]:table-cell min-[900px]:px-3 min-[900px]:py-2.5"><span className="text-[11px] text-slate-500 min-[900px]:hidden">Assignee: </span>{r.assignees.length ? r.assignees.join(", ") : "Unassigned"}</td>
                      <td className="block text-slate-600 min-[900px]:table-cell min-[900px]:px-3 min-[900px]:py-2.5"><span className="text-[11px] text-slate-500 min-[900px]:hidden">Due: </span>{r.due ? fmtDay(r.due) : "—"}</td>
                      <td className="block text-slate-600 min-[900px]:table-cell min-[900px]:px-3 min-[900px]:py-2.5"><span className="text-[11px] text-slate-500 min-[900px]:hidden">Last activity: </span>{lastActivityText(r.last_activity_at)}</td>
                      <td className="block min-[900px]:table-cell min-[900px]:px-5 min-[900px]:py-2.5">
                        <span className="text-[11px] text-slate-500 min-[900px]:hidden">Notified: </span>
                        <span className="text-slate-600">{channelsText(r.notified_channels)}</span>
                        {r.no_recipients && <span className="ml-2 text-[11px] font-medium text-[#8A5A00]">No one to notify</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={data?.page ?? 1} pages={data?.pages ?? 1} onPage={setPage} busy={loading} />
            </div>
          )}
        {hidden && <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{hidden}</p>}
      </SectionCard>

      <SectionCard title="How an item escalates">
        <ul className="list-disc space-y-1 pl-5 text-[13px] text-slate-700">
          {LADDER_NOTE.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </SectionCard>
    </div>
  );
}
