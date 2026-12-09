// Task 587 — URL-backed Due date sort for the server-paginated listings (Quick Links › Tasks,
// Desk › Tickets). Absent/invalid `?sort=` = the page's default order (newest created first).
// Pure: no React, no Supabase, so `_docs/task/587-due-sort.check.ts` can run it under tsx.

export const SORT_PARAM = "sort";

export type DueSort = "due_asc" | "due_desc";

export function parseDueSort(raw: string | null | undefined): DueSort | null {
  return raw === "due_asc" || raw === "due_desc" ? raw : null;
}

/** Header click cycle: default → soonest → latest → default. */
export function nextDueSort(current: DueSort | null): DueSort | null {
  return current === null ? "due_asc" : current === "due_asc" ? "due_desc" : null;
}
