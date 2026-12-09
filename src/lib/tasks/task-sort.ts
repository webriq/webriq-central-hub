// Task 470 — pure sort + selection helpers shared by the Tasks listing and the Subtasks tab.
// Task 487 — "position" = Manual order (drag-and-drop order), nulls last.
// Task 589 — "hours" = logged hours (the figure the row shows), from the caller's `hours` map.
// Task 589 — "status_alpha" = Status A–Z by label (the column header); "status" stays the pipeline order (default).
export type SortKey = "title" | "status" | "status_alpha" | "priority" | "due_date" | "position" | "hours";
export type SortDir = "asc" | "desc";

type SortableTask = { id?: string; title: string; status: string; priority: string; due_date: string | null; position?: number | null };

const PRIORITY_ORDER: Record<string, number> = { critical: 0, high: 1, normal: 2, low: 3, none: 4 };
const STATUS_ORDER: Record<string, number> = {
  open: 0, in_progress: 1, ready_for_qa: 2, testing_completed: 3,
  for_client_approval: 4, ready_to_merge: 5, post_live_qa: 6, closed: 7,
};

// Task 587 — due-date order with undated items last in BOTH directions (the old `?? "9999"` sentinel
// flipped them to the top on a descending sort). Already signed — callers must not apply `dir` again.
export function compareDueDate(a: string | null | undefined, b: string | null | undefined, dir: SortDir): number {
  if (!a || !b) return !a && !b ? 0 : !a ? 1 : -1;
  return a.localeCompare(b) * (dir === "asc" ? 1 : -1);
}

const hoursOf = (t: { id?: string }, hours: Record<string, number>) => (t.id ? hours[t.id] ?? 0 : 0);

// `normalize` maps legacy/Zoho status strings onto the canonical set (pass `normalizeStatus`).
// `hours` (task id → logged hours) is only read for the "hours" key; a missing id counts as 0.
export function sortTasks<T extends SortableTask>(
  list: T[], key: SortKey, dir: SortDir, normalize: (s: string) => string = (s) => s, hours: Record<string, number> = {},
): T[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    if (key === "due_date") return compareDueDate(a.due_date, b.due_date, dir);
    // Task 589 — equal hours fall back to due date (soonest, undated last), then title.
    if (key === "hours") {
      return (hoursOf(a, hours) - hoursOf(b, hours)) * sign
        || compareDueDate(a.due_date, b.due_date, "asc")
        || a.title.localeCompare(b.title);
    }
    let cmp = 0;
    if (key === "title")         cmp = a.title.localeCompare(b.title);
    else if (key === "status")   cmp = (STATUS_ORDER[normalize(a.status)] ?? 0) - (STATUS_ORDER[normalize(b.status)] ?? 0);
    // The canonical keys sort in the same order as their labels (closed, for_client_approval, in_progress, open, …).
    else if (key === "status_alpha") cmp = normalize(a.status).localeCompare(normalize(b.status));
    else if (key === "priority") cmp = (PRIORITY_ORDER[a.priority] ?? 4) - (PRIORITY_ORDER[b.priority] ?? 4);
    else if (key === "position") cmp = (a.position ?? Infinity) - (b.position ?? Infinity) || 0;
    return cmp * sign;
  });
}

// Selected ids minus any whose ancestor is also selected — deleting the ancestor already cascades to them.
export function topSelectedIds(selected: Iterable<string>, parentOf: (id: string) => string | null | undefined): string[] {
  const set = new Set(selected);
  return [...set].filter((id) => {
    const seen = new Set<string>([id]);
    for (let p = parentOf(id); p && !seen.has(p); p = parentOf(p)) {
      if (set.has(p)) return false;
      seen.add(p);
    }
    return true;
  });
}
