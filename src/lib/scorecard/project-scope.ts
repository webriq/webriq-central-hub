// Task 597 — which projects count in Team Performance each quarter. Pure (no server imports): the loaders, the Settings and read-only list
// pages and the routes share it. A quarter HAS A LIST when it has at least one row; with no rows everything counts (today's behaviour).
// With a list a project counts only when its row says so, so a project with no row (created mid-quarter) counts from the next quarter.
import { periodForKey } from "./compose";
import { quarterOf } from "./quarter";

export type ScopeRow = { project_id: string; counts: boolean };
export type ProjectScope = { listed: boolean; counted: ReadonlySet<string> };

/** No list: everything counts. Also the answer while migration 234 is not applied. */
export const NO_LIST: ProjectScope = { listed: false, counted: new Set() };

export function scopeOf(rows: readonly ScopeRow[]): ProjectScope {
  if (rows.length === 0) return NO_LIST;
  return { listed: true, counted: new Set(rows.filter((r) => r.counts).map((r) => r.project_id)) };
}

export const countsProject = (scope: ProjectScope, projectId: string): boolean => !scope.listed || scope.counted.has(projectId);

/** Keeps only the projects that count (all of them when there is no list). */
export function withinScope<T extends { id: string }>(projects: readonly T[], scope: ProjectScope): T[] {
  return scope.listed ? projects.filter((p) => scope.counted.has(p.id)) : [...projects];
}

/** SLA (Allen, 2026-12-09): a ticket counts when it has no customer or its customer has at least one counted project (every ticket when there is no list). */
export function withinCustomerScope<T extends { customer_id?: string | null }>(rows: readonly T[], scope: ProjectScope, countedCustomers: ReadonlySet<string>): T[] {
  if (!scope.listed) return [...rows];
  return rows.filter((r) => !r.customer_id || countedCustomers.has(r.customer_id));
}

/**
 * Task 612 — what a Team Performance PAGE row is, for the scope rule. `project`: a task, phase, deliverable or project ticket (by its project;
 * an item with no project keeps the page's current rule, so it is never hidden here). `ticket`: a Desk inbox ticket (the SLA rule above).
 * `exempt`: test data, which keeps its own rules (Test Users see it where they do today; a list never hides it).
 */
export type ScopeSubject = { kind: "project"; projectId: string | null; exempt?: boolean } | { kind: "ticket"; customerId: string | null; exempt?: boolean };

export type PageScope = { scope: ProjectScope; countedCustomers: ReadonlySet<string> };
export const PAGE_NO_LIST: PageScope = { scope: NO_LIST, countedCustomers: new Set() };

/** The score's rule applied to a page row: no list = everything counts. */
export function inPageScope(s: ScopeSubject, page: PageScope): boolean {
  if (!page.scope.listed || s.exempt) return true;
  if (s.kind === "ticket") return !s.customerId || page.countedCustomers.has(s.customerId);
  return !s.projectId || page.scope.counted.has(s.projectId);
}

/** Splits page rows into the ones shown and how many sit on projects that don't count (a count only: nothing about them is returned). */
export function splitByScope<T>(rows: readonly T[], subject: (row: T) => ScopeSubject, page: PageScope): { kept: T[]; outside: number } {
  if (!page.scope.listed) return { kept: [...rows], outside: 0 };
  const kept = rows.filter((r) => inPageScope(subject(r), page));
  return { kept, outside: rows.length - kept.length };
}

/**
 * Task 612 — one page of a list that the database can't filter by scope (Exceptions with a list): split the light rows (already in display
 * order), slice the page, and give back the full rows in that order. An id the full read no longer returns (deleted meanwhile) is skipped.
 */
export function scopedPage<L extends { id: number }>(light: readonly L[], subject: (row: L) => ScopeSubject, page: PageScope, from: number, size: number): { pageIds: number[]; total: number; outside: number } {
  const { kept, outside } = splitByScope(light, subject, page);
  return { pageIds: kept.slice(from, from + size).map((r) => r.id), total: kept.length, outside };
}

export function inIdOrder<R extends { id: number }>(ids: readonly number[], rows: readonly R[]): R[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is R => !!r);
}

/** The scored period key of a Manila date, for a measure period that ends on `end`. null before the trial (no list applies). */
export const scopeQuarterOf = (end: string): string | null => quarterOf(end);

export function nextQuarterKey(key: string): string | null {
  if (key === "2026-12-trial") return "2027-Q1";
  const m = /^(\d{4})-Q([1-4])$/.exec(key);
  if (!m) return null;
  return Number(m[2]) < 4 ? `${m[1]}-Q${Number(m[2]) + 1}` : `${Number(m[1]) + 1}-Q1`;
}

export function previousQuarterKey(key: string): string | null {
  if (key === "2027-Q1") return "2026-12-trial";
  const m = /^(\d{4})-Q([1-4])$/.exec(key);
  if (!m || key === "2026-12-trial") return null;
  return Number(m[2]) > 1 ? `${m[1]}-Q${Number(m[2]) - 1}` : `${Number(m[1]) - 1}-Q4`;
}

export const MIN_REASON = 10;

export type EditPlan =
  | { ok: true; needsReason: boolean }
  | { ok: false; error: "bad_quarter" | "locked" | "reason_required" };

/**
 * The quarter lock (anti-gaming): before the quarter starts the list is free; while it runs a change needs a reason (it is logged and listed on
 * Exceptions); once it has ended it is locked.
 */
export function planScopeEdit(today: string, quarter: string, reason: string | null | undefined): EditPlan {
  const p = periodForKey(quarter);
  if (!p) return { ok: false, error: "bad_quarter" };
  if (today > p.end) return { ok: false, error: "locked" };
  if (today < p.start) return { ok: true, needsReason: false };
  return (reason?.trim().length ?? 0) >= MIN_REASON ? { ok: true, needsReason: true } : { ok: false, error: "reason_required" };
}

/** The quarter the editor opens on: the next one once the current one has started (a change then applies from the next quarter). */
export function defaultEditQuarter(today: string): string {
  const cur = quarterOf(today);
  return (cur && nextQuarterKey(cur)) || "2026-12-trial";
}

/** Quarter keys an admin can pick: the current one (needs a reason) and the next two. */
export function editableQuarters(today: string): string[] {
  const cur = quarterOf(today);
  if (!cur) return ["2026-12-trial", "2027-Q1"];
  const n1 = nextQuarterKey(cur);
  const n2 = n1 && nextQuarterKey(n1);
  return [cur, n1, n2].filter((k): k is string => !!k);
}

export function quarterLabel(key: string): string {
  const m = /^(\d{4})-Q([1-4])$/.exec(key);
  return m ? `Q${m[2]} ${m[1]}` : key === "2026-12-trial" ? "December 2026 trial" : key;
}
