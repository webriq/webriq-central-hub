// Task 597 — pure view logic for the "Projects that count" list (Settings for admins, /performance/project-scope read-only for PMs).
export type ScopeProject = { id: string; name: string; display_id: string | null; status: string; customer: string | null; counts: boolean | null; set_at: string | null; reason: string | null };
export type ScopeResponse = {
  quarter: string | null; label?: string; migrated?: boolean; listed?: boolean; counted?: number; total?: number; today?: string; quarters?: string[];
  can_edit?: boolean; lock?: "free" | "reason" | "locked"; previous_quarter?: string | null; previous_has_list?: boolean; previous_counts?: string[]; projects?: ScopeProject[];
};
export type Draft = Record<string, boolean>;
export type StatusFilter = "all" | "active" | "on_hold" | "completed" | "archived";

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" }, { value: "active", label: "Active" }, { value: "on_hold", label: "On hold" },
  { value: "completed", label: "Completed" }, { value: "archived", label: "Archived" },
];

/** What a switch shows: the draft first, then the saved row; with no list yet every project counts; with a list a project without a row does not. */
export function effective(p: ScopeProject, listed: boolean, draft: Draft): boolean {
  return draft[p.id] ?? (listed ? p.counts === true : true);
}

export function isNew(p: ScopeProject, listed: boolean): boolean { return listed && p.counts === null; }

export function filterProjects(projects: readonly ScopeProject[], q: string, status: StatusFilter): ScopeProject[] {
  const needle = q.trim().toLowerCase();
  return projects.filter((p) => (status === "all" || p.status === status)
    && (!needle || p.name.toLowerCase().includes(needle) || (p.display_id ?? "").toLowerCase().includes(needle) || (p.customer ?? "").toLowerCase().includes(needle)));
}

/**
 * The PATCH body's changes. With a list, only the projects whose switch differs from the saved row. With NO list yet, saving creates it, so
 * every project is sent with its effective value (otherwise one switched-off project would silently drop all the others).
 */
export function buildChanges(projects: readonly ScopeProject[], listed: boolean, draft: Draft): { project_id: string; counts: boolean }[] {
  if (!listed) return projects.map((p) => ({ project_id: p.id, counts: effective(p, false, draft) }));
  return projects.filter((p) => p.id in draft && draft[p.id] !== (p.counts === true)).map((p) => ({ project_id: p.id, counts: draft[p.id] }));
}

/** "Count all active": every active project on, everything else off. */
export function countAllActive(projects: readonly ScopeProject[]): Draft {
  return Object.fromEntries(projects.map((p) => [p.id, p.status === "active"]));
}

/** "Copy from last quarter": the projects that counted then are on; everything else (including projects new since) is off. */
export function copyFromPrevious(projects: readonly ScopeProject[], previousCounts: readonly string[]): Draft {
  const on = new Set(previousCounts);
  return Object.fromEntries(projects.map((p) => [p.id, on.has(p.id)]));
}

export const REASON_MIN = 10;
export const reasonOk = (reason: string) => reason.trim().length >= REASON_MIN;

/** Task 612 — the line on every Team Performance page that filters by the list. */
export function countedOnlyLine(counted: number): string {
  return `Showing counted projects only (${counted} project${counted === 1 ? "" : "s"}, set in Settings → Projects that count)`;
}

/** Task 612 — rows left out because their project doesn't count: a count only, so nothing disappears silently. null when there are none. */
export function outsideLine(n: number | null | undefined): string | null {
  return n && n > 0 ? `${n} more on projects that don't count.` : null;
}

export function countLine(label: string, listed: boolean, counted: number, total: number): string {
  return listed ? `Counting ${counted} of ${total} projects (${label})` : `Counting all ${total} projects (no list set for ${label})`;
}

const ERRORS: Record<string, string> = {
  reason_required: `A change to a quarter that has started needs a reason of at least ${REASON_MIN} characters.`,
  locked: "That quarter has ended; its list is locked.",
  not_migrated: "Migration 234 (project list) is not applied yet.",
  bad_quarter: "Pick a quarter from the list.",
};
export const saveError = (code: string | undefined): string => (code && ERRORS[code]) || code || "Could not save the list. Try again.";
