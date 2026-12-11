"use client";

import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { V2_ROUTES } from "@/config/constants";
import { cn } from "@/lib/utils";
import { TYPE_LABEL, dateCell, outcomePill, type MeasureItemRow } from "../_lib/measure-view";
import { Pill } from "./pill";
import { Pagination } from "./pagination";
import { TicketOverrideControl } from "./ticket-override-control";

// Task 623 — SLA rows: the ticket's severity, which sets its deadlines. Unknown or missing (old snapshots) shows "—".
const SEVERITY: Record<string, { word: string; tone: "bad" | "wait" | "neutral" }> = {
  critical: { word: "Critical", tone: "bad" }, high: { word: "High", tone: "wait" }, normal: { word: "Normal", tone: "neutral" }, low: { word: "Low", tone: "neutral" },
};

// The counted-items table. Under 560px each row is a stacked label/value card (nothing scrolls sideways).
export function MeasureItemsTable({ measure, items, nothingDue, page, pages, onPage, busy, canOverride = false, onOverrideChanged }: {
  measure: string; items: MeasureItemRow[]; nothingDue: boolean; page: number; pages: number; onPage: (p: number) => void; busy: boolean;
  /** Task 601: admins in the trial get "Count as Met" on ticket rows. */
  canOverride?: boolean; onOverrideChanged?: () => void;
}) {
  if (items.length === 0) {
    return (
      <div className="flex items-center gap-2 px-5 py-6 text-[13px] text-slate-600">
        <CheckCircle2 size={16} className="text-[#177E48]" aria-hidden="true" />
        <span>{nothingDue ? "Nothing due. The measure earns full points." : "No items to list."}</span>
      </div>
    );
  }
  const isSla = measure === "sla"; // task 623: Task (ID + title) and Priority (the ticket's SLA severity; header renamed in 624) columns on the SLA table only; task 624: no Project column there (tickets have none)
  return (
    <div className={cn(busy && "opacity-60")}>
      <table className="w-full text-left text-[13px]">
        <thead className="hidden min-[560px]:table-header-group">
          <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <th scope="col" className="px-5 py-2.5">{isSla ? "Task" : "Item"}</th>
            {!isSla && <th scope="col" className="px-3 py-2.5">Project</th>}
            {isSla && <th scope="col" className="px-3 py-2.5">Priority</th>}
            <th scope="col" className="px-3 py-2.5">Committed</th>
            <th scope="col" className="px-3 py-2.5">Done</th>
            <th scope="col" className="px-5 py-2.5">Outcome</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const pill = outcomePill(measure, it);
            const sev = it.severity ? SEVERITY[it.severity] : undefined;
            return (
              <tr key={`${it.type}:${it.id}`} className="block border-b border-slate-100 px-5 py-3 min-[560px]:table-row min-[560px]:px-0 min-[560px]:py-0">
                <td className="block min-[560px]:table-cell min-[560px]:px-5 min-[560px]:py-2.5">
                  {isSla && <div className="font-mono text-[12px] text-slate-600">{it.display_id || "—"}</div>}
                  {!isSla && <span className="text-[11px] font-medium text-slate-500">{TYPE_LABEL[it.type]}</span>}
                  {!isSla && it.display_id && <span className="ml-2 font-mono text-[11px] text-slate-500">{it.display_id}</span>}
                  <div>{it.href ? <Link href={it.href} className="font-medium text-slate-900 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">{it.title}</Link> : <span className="font-medium text-slate-900">{it.title}</span>}</div>
                  {it.outcome_note && <div className="text-[11px] text-slate-500">{it.outcome_note}</div>}
                  {canOverride && it.type === "ticket" && (it.override || it.outcome === "late" || it.outcome === "missed") && (
                    <TicketOverrideControl inboxId={it.id} ticketLabel={it.display_id ?? "this ticket"} overridden={!!it.override} onChanged={onOverrideChanged ?? (() => undefined)} />
                  )}
                </td>
                {!isSla && <td className="block text-slate-600 min-[560px]:table-cell min-[560px]:px-3 min-[560px]:py-2.5"><span className="min-[560px]:hidden text-[11px] text-slate-500">Project: </span>{it.project ?? "—"}</td>}
                {isSla && (
                  <td className="block text-slate-600 min-[560px]:table-cell min-[560px]:px-3 min-[560px]:py-2.5"><span className="min-[560px]:hidden text-[11px] text-slate-500">Priority: </span>{sev ? <Pill tone={sev.tone}>{sev.word}</Pill> : "—"}</td>
                )}
                <td className="block text-slate-600 min-[560px]:table-cell min-[560px]:px-3 min-[560px]:py-2.5"><span className="min-[560px]:hidden text-[11px] text-slate-500">Committed: </span>{dateCell(it.committed)}</td>
                <td className="block text-slate-600 min-[560px]:table-cell min-[560px]:px-3 min-[560px]:py-2.5"><span className="min-[560px]:hidden text-[11px] text-slate-500">Done: </span>{dateCell(it.done)}</td>
                <td className="block pt-1 min-[560px]:table-cell min-[560px]:px-5 min-[560px]:py-2.5">
                  {pill.excusedBy != null && pill.text === "Excused" ? (
                    <Link href={`${V2_ROUTES.PERFORMANCE}/exceptions#change-${pill.excusedBy}`} className="inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
                      <Pill tone={pill.tone}>{pill.text} · see the change</Pill>
                    </Link>
                  ) : <Pill tone={pill.tone}>{pill.text}</Pill>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Pagination page={page} pages={pages} onPage={onPage} busy={busy} />
    </div>
  );
}
