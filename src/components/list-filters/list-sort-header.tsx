"use client";

import { cn } from "@/lib/utils";
import { SortIndicator } from "./sort-indicator";
import { effectiveSort, nextListSort, type ListSort, type ListSortKey } from "@/lib/list-filters/sort";

// Tasks 587/589 — clickable column header for the server-paginated Quick Links › Tasks and Desk › Tickets
// listings. Presentational: the page owns the URL (`useListFilters().navigate`). Click cycle (see
// `nextListSort`): first direction → reverse → default. Cue: the shared `SortIndicator`.

const ORDER_WORDS: Record<ListSortKey, { asc: string; desc: string }> = {
  title: { asc: "A to Z", desc: "Z to A" },
  project: { asc: "A to Z", desc: "Z to A" },
  status: { asc: "A to Z", desc: "Z to A" },
  priority: { asc: "highest first", desc: "lowest first" },
  severity: { asc: "highest first", desc: "lowest first" },
  responded: { asc: "oldest response first", desc: "newest response first" },
  due: { asc: "soonest first", desc: "latest first" },
  created: { asc: "oldest first", desc: "newest first" },
};

/** `aria-sort` for the `<th>` that wraps the header of `key` (tables only — not the div-grid Tickets header). */
export function listAriaSort(sort: ListSort | null, key: ListSortKey): "ascending" | "descending" | "none" {
  const eff = effectiveSort(sort);
  return eff.key !== key ? "none" : eff.dir === "asc" ? "ascending" : "descending";
}

export function ListSortHeader({
  sortKey, sort, onSort, label, className,
}: {
  sortKey: ListSortKey;
  sort: ListSort | null; // the URL's sort; null = default (created desc)
  onSort: (next: ListSort | null) => void;
  label: string;
  className?: string; // the page's header typography, so the column doesn't shift
}) {
  const eff = effectiveSort(sort);
  const active = eff.key === sortKey;
  const hint = active ? ORDER_WORDS[sortKey][eff.dir] : "not sorted";
  return (
    <button
      type="button"
      onClick={() => onSort(nextListSort(sort, sortKey))}
      aria-label={`Sort by ${label.toLowerCase()} (${hint})`}
      className={cn(
        className,
        "group inline-flex items-center gap-1 rounded cursor-pointer transition-colors hover:text-[#0B1533]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40",
        active && "text-[#0B1533]",
      )}
    >
      {label}
      <SortIndicator active={active} dir={eff.dir} />
    </button>
  );
}
