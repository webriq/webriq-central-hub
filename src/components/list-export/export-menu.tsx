"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Download, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { periodLabel } from "@/app/(hub)/dashboard/timelogs/_time-logs-shared";
import { ASSIGNEE_PARAM, DUE_PARAM, PROJECT_PARAM, parseDueParam, parseIdListParam } from "@/lib/list-filters/params";
import { ALL_STATUS_VALUES, parseStatusFilterParam } from "@/lib/tickets/status-filter";
import {
  CREATED_FROM_PARAM, CREATED_TO_PARAM, EXPORT_ROW_CAP, createdBounds, exportFileName, type CreatedRange,
} from "@/lib/exports/created-range";
import {
  TASK_EXPORT_COLUMNS, TICKET_EXPORT_COLUMNS, toMatrix,
  type ExportPage, type TaskExportRow, type TicketExportRow,
} from "@/lib/exports/columns";
import { toCsv, type CellValue } from "@/lib/exports/csv";
import { CreatedRangePicker, chipClass, defaultCreatedRange } from "./created-range-picker";

// Task 665 — "Export" on Quick Links › Tasks and Desk › Tickets. Downloads every row matching the page's current URL filters
// plus a created-date range, as CSV or Excel. Rows come from `/api/v2/exports/{kind}` in pages of 1,000 (looped until
// `nextOffset` is null); the file is built here in the browser, like Time Logs' PDF. `xlsx` is imported only on an Excel download.

type Kind = "tasks" | "tickets";
type Format = "csv" | "xlsx";
type Progress = { done: number; total: number };

const LIST_ONLY_PARAMS = ["page", "pageSize", "sort"];

/** The page filters that also apply, in words — so a file with fewer rows than expected is never a surprise. */
function describeFilters(kind: Kind, params: URLSearchParams): string {
  const parts: string[] = [];
  if (kind === "tickets") {
    const raw = params.get("status");
    const selected = parseStatusFilterParam(raw);
    if (raw === null) parts.push("Status: all except Closed");
    else if (selected.length === 0) parts.push("Status: none");
    else if (selected.length < ALL_STATUS_VALUES.length) parts.push(`Status: ${selected.length} selected`);
  }
  const search = params.get("search")?.trim();
  if (search) parts.push(`Search: "${search}"`);
  const due = parseDueParam(params.get(DUE_PARAM));
  if (due) parts.push(`Due: ${due.mode === "overdue" ? "Overdue" : due.mode === "none" ? "No due date" : periodLabel(due)}`);
  const assignees = parseIdListParam(params.get(ASSIGNEE_PARAM), { allowUnassigned: true }).length;
  if (assignees) parts.push(`Assignee: ${assignees} selected`);
  const projects = parseIdListParam(params.get(PROJECT_PARAM)).length;
  if (projects) parts.push(`Project: ${projects} selected`);
  return parts.length > 0 ? parts.join(" · ") : "No other filters";
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function saveXlsx(header: string[], body: CellValue[][], sheetName: string, fileName: string) {
  const XLSX = await import("xlsx");
  // Strings stay strings in SheetJS (a formula needs an explicit `f`), so no formula guard is needed here.
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
  sheet["!cols"] = header.map((h, i) => {
    const longest = body.reduce((max, row) => Math.max(max, String(row[i] ?? "").length), h.length);
    return { wch: Math.min(60, Math.max(10, longest + 2)) };
  });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, fileName);
}

function fileFor(kind: Kind, rows: (TaskExportRow | TicketExportRow)[]): { header: string[]; body: CellValue[][] } {
  return kind === "tasks"
    ? toMatrix(rows as TaskExportRow[], TASK_EXPORT_COLUMNS)
    : toMatrix(rows as TicketExportRow[], TICKET_EXPORT_COLUMNS);
}

export function ExportMenu({ kind }: { kind: Kind }) {
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<CreatedRange>(defaultCreatedRange);
  const [editingRange, setEditingRange] = useState(false);
  const [format, setFormat] = useState<Format>("csv");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const running = progress !== null;
  const noun = kind === "tasks" ? "tasks" : "tickets";

  function close() {
    abortRef.current?.abort();
    setOpen(false);
    setEditingRange(false);
    setMessage(null);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // An in-flight export never outlives the component.
  useEffect(() => () => abortRef.current?.abort(), []);

  async function download() {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setMessage(null);
    setProgress({ done: 0, total: 0 });

    const params = new URLSearchParams(searchParams.toString());
    for (const p of LIST_ONLY_PARAMS) params.delete(p);
    const { from, to } = createdBounds(range);
    if (from) params.set(CREATED_FROM_PARAM, from);
    if (to) params.set(CREATED_TO_PARAM, to);

    try {
      const rows: (TaskExportRow | TicketExportRow)[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        params.set("offset", String(offset));
        const res = await fetch(`/api/v2/exports/${kind}?${params.toString()}`, { signal: ctrl.signal });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setMessage({ tone: "error", text: body?.error ?? `Export failed (${res.status}). Try again.` });
          return;
        }
        const page = (await res.json()) as ExportPage<TaskExportRow | TicketExportRow>;
        if (page.tooMany) {
          setMessage({
            tone: "error",
            text: `${page.total.toLocaleString()} ${noun} is more than the ${EXPORT_ROW_CAP.toLocaleString()} limit — narrow the date range.`,
          });
          return;
        }
        rows.push(...page.rows);
        setProgress({ done: rows.length, total: page.total });
        offset = page.nextOffset;
      }

      if (rows.length === 0) {
        setMessage({ tone: "info", text: "Nothing to export for these filters." });
        return;
      }
      const { header, body } = fileFor(kind, rows);
      const fileName = exportFileName(kind, range, format);
      if (format === "csv") saveBlob(new Blob([toCsv(header, body)], { type: "text/csv;charset=utf-8" }), fileName);
      else await saveXlsx(header, body, kind === "tasks" ? "Tasks" : "Tickets", fileName);
      setMessage({ tone: "info", text: `Downloaded ${rows.length.toLocaleString()} ${noun}.` });
    } catch (err) {
      if (!ctrl.signal.aborted) {
        console.error("[export] failed:", err);
        setMessage({ tone: "error", text: "Export failed. Check your connection and try again." });
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setProgress(null);
    }
  }

  function cancelRun() {
    abortRef.current?.abort();
    setMessage({ tone: "info", text: "Export cancelled." });
  }

  return (
    <div className="relative inline-block shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-3 py-[6.5px] max-md:min-h-11 rounded-full border border-[#E2E7F2] bg-white text-[11px] font-semibold text-[#3A4565] hover:border-[#A8C6F5] hover:text-[#0B1533] cursor-pointer transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/[0.14] focus-visible:border-[#007BFF]"
      >
        <Download size={13} />
        Export
        <ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => !running && close()} />
          <div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-label={`Export ${noun}`}
            className="absolute z-50 top-[calc(100%+8px)] left-0 max-md:fixed max-md:inset-x-3 max-md:top-24 w-[340px] max-md:w-auto rounded-[14px] border border-[#E2E7F2] bg-white shadow-[0_8px_24px_rgba(7,17,51,0.10)] p-4 outline-none"
          >
            <p className="text-[13px] font-semibold text-[#0B1533]">Export {noun}</p>

            <CreatedRangePicker value={range} onChange={setRange} disabled={running} onEditingChange={setEditingRange} />

            {/* Format */}
            <div className="mt-4">
              <span id={`export-format-${kind}`} className="text-[11px] font-semibold uppercase tracking-wide text-[#5F6A88]">Format</span>
              <div role="radiogroup" aria-labelledby={`export-format-${kind}`} className="mt-2 flex items-center gap-1.5">
                {([["csv", "CSV"], ["xlsx", "Excel (.xlsx)"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={format === value}
                    disabled={running}
                    onClick={() => setFormat(value)}
                    className={chipClass(format === value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Page filters that also apply */}
            <p className="mt-4 text-[11px] leading-relaxed text-[#5F6A88]">
              <span className="font-semibold text-[#3A4565]">Includes: </span>
              {describeFilters(kind, searchParams)}
            </p>

            {message && (
              <p
                role={message.tone === "error" ? "alert" : "status"}
                className={cn("mt-3 text-[12px]", message.tone === "error" ? "text-[#C0392B]" : "text-[#3A4565]")}
              >
                {message.text}
              </p>
            )}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={running ? cancelRun : close}
                className="px-3 py-1.5 rounded-full text-[12px] font-medium text-[#5F6A88] hover:text-[#0B1533] cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
              >
                {running ? "Stop" : "Close"}
              </button>
              <button
                type="button"
                onClick={() => void download()}
                disabled={running || editingRange}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#FB914E] text-[#471F02] text-[12px] font-semibold hover:bg-[#E2762F] hover:text-white disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
              >
                {running ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                {running
                  ? progress.total > 0
                    ? `Fetching ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}…`
                    : "Fetching…"
                  : "Download"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
