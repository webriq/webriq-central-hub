// Task 665 — created-date range for the Tasks / Tickets exports. Pure: used by the client Export panel (to build the
// request + file name) and by the export routes (to parse it). Checked by `_docs/task/665-export.check.ts`.
import { dueRange, parseDateKey, toDateKey, type DuePeriod } from "@/lib/list-filters/params";

export const CREATED_FROM_PARAM = "created_from";
export const CREATED_TO_PARAM = "created_to";
/** One export never carries more rows than this; above it the API answers `tooMany` and the panel asks for a narrower range. */
export const EXPORT_ROW_CAP = 20_000;
export const EXPORT_PAGE_SIZE = 1000;

/** null = "Any time". */
export type CreatedRange = DuePeriod | null;

/**
 * ISO bounds of a period in the caller's local calendar: `from` = local midnight of the first day (inclusive), `to` = local
 * midnight of the day after the last day (exclusive). Computed in the browser so "November" is the user's November, not UTC's.
 */
export function createdBounds(range: CreatedRange): { from?: string; to?: string } {
  if (!range) return {};
  const { from, to } = dueRange(range);
  const start = parseDateKey(from)!;
  const last = parseDateKey(to)!;
  const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

/** Parses `created_from` / `created_to`; each is optional, anything `Date.parse` rejects is an error. */
export function parseCreatedParams(params: URLSearchParams): { from: string | null; to: string | null } | { error: string } {
  const out: { from: string | null; to: string | null } = { from: null, to: null };
  for (const [key, name] of [["from", CREATED_FROM_PARAM], ["to", CREATED_TO_PARAM]] as const) {
    const raw = params.get(name)?.trim();
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isNaN(ms)) return { error: `Invalid ${name}` };
    out[key] = new Date(ms).toISOString();
  }
  return out;
}

/** `webriq-tasks_2026-11-01_to_2026-11-30.csv`, or `webriq-tickets_all-time_2026-12-17.xlsx`. */
export function exportFileName(kind: "tasks" | "tickets", range: CreatedRange, ext: "csv" | "xlsx", today: Date = new Date()): string {
  if (!range) return `webriq-${kind}_all-time_${toDateKey(today)}.${ext}`;
  const { from, to } = dueRange(range);
  return from === to ? `webriq-${kind}_${from}.${ext}` : `webriq-${kind}_${from}_to_${to}.${ext}`;
}

/** Offset param: a non-negative integer, default 0; anything else is null (→ 400). */
export function parseOffset(raw: string | null): number | null {
  if (raw === null || raw === "") return 0;
  if (!/^\d+$/.test(raw)) return null;
  return Number(raw);
}
