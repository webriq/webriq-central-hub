import type { AttentionCandidate, MeasureItem } from "./measures/types";

// Task 519 — pure row limiting for R19 (no server imports, run by visibility.check.ts). See visibility.ts for the viewer filter.

/** R19, fail closed: which projects a role's rows may come from. Unknown roles (client, a future role, empty) see none. */
export type ViewerScope = "all" | "member" | "none";
const UNRESTRICTED_ROLES = new Set(["admin", "super_admin", "pm", "marketing", "hr"]);
export function viewerScope(role: string | null | undefined): ViewerScope {
  if (role && UNRESTRICTED_ROLES.has(role)) return "all";
  return role === "developer" ? "member" : "none";
}

const visible = (projectId: string | null, filter: Set<string> | null) => filter === null || projectId === null || filter.has(projectId);

/** Drops the rows the viewer cannot open (and the internal project_id from the rest), returning how many were hidden. */
export function limitItems(items: MeasureItem[], filter: Set<string> | null): { items: Omit<MeasureItem, "project_id">[]; hidden_count: number } {
  const kept = items.filter((i) => visible(i.project_id, filter));
  return { items: kept.map(({ project_id: _drop, ...rest }) => rest), hidden_count: items.length - kept.length };
}

export function limitAttention(rows: AttentionCandidate[], filter: Set<string> | null): { rows: Omit<AttentionCandidate, "project_id">[]; hidden_count: number } {
  const kept = rows.filter((r) => visible(r.project_id, filter));
  return { rows: kept.map(({ project_id: _drop, ...rest }) => rest), hidden_count: rows.length - kept.length };
}
