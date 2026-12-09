// Task 587/589 — URL-backed header sort for the server-paginated listings (Quick Links › Tasks,
// Desk › Tickets): `?sort=<key>_<asc|desc>`. Absent/invalid = the page's default order (newest
// created first). 587's `due_asc` / `due_desc` links parse unchanged.
// Pure: no React, no Supabase, so `_docs/task/589-sort.check.ts` can run it under tsx.

export const SORT_PARAM = "sort";

export type SortDir = "asc" | "desc";
export type ListSortKey = "title" | "project" | "status" | "priority" | "severity" | "responded" | "due" | "created";
export type ListSort = { key: ListSortKey; dir: SortDir };

export const TASK_SORT_KEYS: readonly ListSortKey[] = ["title", "project", "status", "priority", "due", "created"];
export const TICKET_SORT_KEYS: readonly ListSortKey[] = ["title", "project", "status", "severity", "responded", "due", "created"];

/** First-click direction per column (R3): A–Z (names and status), highest rank first, soonest, newest response. */
export const FIRST_DIR: Record<ListSortKey, SortDir> = {
  title: "asc", project: "asc", status: "asc", priority: "asc", severity: "asc", responded: "desc", due: "asc", created: "asc",
};

/** The default order (`sort` absent) is created desc — the Created header shows it as active. */
export const DEFAULT_SORT: ListSort = { key: "created", dir: "desc" };

export function parseListSort(raw: string | null | undefined, allowed: readonly ListSortKey[]): ListSort | null {
  const m = /^([a-z]+)_(asc|desc)$/.exec(raw ?? "");
  if (!m || !allowed.includes(m[1] as ListSortKey)) return null;
  const sort: ListSort = { key: m[1] as ListSortKey, dir: m[2] as SortDir };
  return isDefault(sort) ? null : sort;
}

export function serializeListSort(sort: ListSort | null): string | null {
  return sort && !isDefault(sort) ? `${sort.key}_${sort.dir}` : null;
}

/** The order actually in effect, for header display (`null` = default). */
export function effectiveSort(sort: ListSort | null): ListSort {
  return sort ?? DEFAULT_SORT;
}

/**
 * Header click cycle: first direction → reverse → default. Created is special because the default
 * already *is* created desc: a click from the default gives created asc, the next returns to default.
 */
export function nextListSort(current: ListSort | null, key: ListSortKey): ListSort | null {
  const cur = effectiveSort(current);
  if (key === "created") return cur.key === "created" && cur.dir === "desc" ? { key, dir: "asc" } : null;
  if (cur.key !== key) return { key, dir: FIRST_DIR[key] };
  return cur.dir === FIRST_DIR[key] ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : null;
}

function isDefault(s: ListSort): boolean {
  return s.key === DEFAULT_SORT.key && s.dir === DEFAULT_SORT.dir;
}
