"use client";

import { cn } from "@/lib/utils";
import { nextDueSort, type DueSort } from "@/lib/list-filters/sort";

// Task 587 — clickable "Due date" column header for the server-paginated Quick Links › Tasks and
// Desk › Tickets listings. Presentational: the page owns the URL (`useListFilters().navigate`).
// Click cycles default → soonest → latest → default; same ▲/▼ cue as the project tabs' SortHeader.

/** `aria-sort` value for the column-header cell that wraps this button. */
export function dueAriaSort(sort: DueSort | null): "ascending" | "descending" | "none" {
  return sort === "due_asc" ? "ascending" : sort === "due_desc" ? "descending" : "none";
}

export function DueSortHeader({
  sort, onSort, label = "Due date", className,
}: {
  sort: DueSort | null;
  onSort: (next: DueSort | null) => void;
  label?: string;
  className?: string; // the page's header typography, so the column doesn't shift
}) {
  const hint = sort === "due_asc" ? "soonest first" : sort === "due_desc" ? "latest first" : "not sorted";
  return (
    <button
      type="button"
      onClick={() => onSort(nextDueSort(sort))}
      aria-label={`Sort by due date (${hint})`}
      className={cn(
        className,
        "inline-flex items-center gap-1 rounded cursor-pointer transition-colors hover:text-[#0B1533]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40",
        sort && "text-[#0B1533]",
      )}
    >
      {label}
      {sort && <span aria-hidden className="text-[9px]">{sort === "due_asc" ? "▲" : "▼"}</span>}
    </button>
  );
}
