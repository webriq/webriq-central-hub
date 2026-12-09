import { loadProjectScope } from "../project-scope-data";
import { countsProject } from "../project-scope";
import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope, notInList } from "@/lib/test-data";
import { buildChecklistHref, buildItemHrefOrProject, buildProjectHref } from "@/lib/projects/deep-links";
import { V2_ROUTES } from "@/config/constants";
import { committedDate, type DeadlineChangeRow } from "../deadline";
import { fetchAll, fetchByIds } from "../paginate";
import type { StatusEventLite } from "../ontime";

// Task 519 — team-wide reads for the measure loaders (R19). adminClient is allowed in src/lib/scorecard/** only; the
// callers exclude test data explicitly with loadTestScope() + notInList() and never return rows to a viewer unfiltered.

export type ProjectInfo = {
  id: string;
  name: string;
  display_id: string | null;
  customer_id: string | null;
  kickoff_confirmed_at: string | null;
  legacy: boolean;
};

/**
 * Every project outside the test scope (test projects and projects of test customers). With `quarter` (task 597) only the projects the admins
 * switched on for that quarter; no list for it, or migration 234 not applied, means every project. Escalation and the attention queues pass nothing.
 */
export async function loadProjects(opts: { quarter?: string | null } = {}): Promise<Map<string, ProjectInfo>> {
  const scope = await loadTestScope();
  const rows = await fetchAll<{
    id: string; name: string; project_id: string | null; customer_id: string | null; kickoff_confirmed_at: string | null; external_project_id: string | null;
  }>("projects", (from, to) =>
    adminClient
      .from("projects")
      .select("id, name, project_id, customer_id, kickoff_confirmed_at, external_project_id")
      .not("id", "in", notInList(scope.projectIds))
      .order("id")
      .range(from, to),
  );
  const testCustomers = new Set(scope.customerIds);
  const list = await loadProjectScope(opts.quarter);
  const map = new Map<string, ProjectInfo>();
  for (const r of rows) {
    if (r.customer_id && testCustomers.has(r.customer_id)) continue;
    if (!countsProject(list, r.id)) continue;
    map.set(r.id, {
      id: r.id, name: r.name, display_id: r.project_id, customer_id: r.customer_id,
      kickoff_confirmed_at: r.kickoff_confirmed_at, legacy: r.external_project_id != null,
    });
  }
  return map;
}

export type EntityType = "task" | "inbox" | "ticket" | "project_phase" | "project_deliverable";

/** status_events grouped by entity id, oldest first. */
export async function loadStatusEvents(entityType: EntityType, ids: readonly string[]) {
  const rows = await fetchByIds<{ entity_id: string; to_status: string | null; reason: string | null; at: string }>(
    "status_events", ids,
    (chunk, from, to) =>
      adminClient.from("status_events").select("entity_id, to_status, reason, at")
        .eq("entity_type", entityType).in("entity_id", chunk).order("at").order("id").range(from, to),
  );
  const map = new Map<string, (StatusEventLite & { reason: string | null })[]>();
  for (const r of rows) {
    const list = map.get(r.entity_id) ?? [];
    list.push({ to_status: r.to_status, reason: r.reason, at: r.at });
    map.set(r.entity_id, list);
  }
  return map;
}

export type ChangeRow = DeadlineChangeRow & { id: number };

/** deadline_changes grouped by entity id, oldest first. */
export async function loadDeadlineChanges(entityType: "task" | "project_phase" | "project_deliverable", ids: readonly string[]) {
  const rows = await fetchByIds<ChangeRow & { entity_id: string }>(
    "deadline_changes", ids,
    (chunk, from, to) =>
      adminClient.from("deadline_changes").select("id, entity_id, reason, decision, reason_set_at, recorded_at, new_date")
        .eq("entity_type", entityType).in("entity_id", chunk).order("recorded_at").order("id").range(from, to),
  );
  const map = new Map<string, ChangeRow[]>();
  for (const r of rows) {
    const list = map.get(r.entity_id) ?? [];
    list.push(r);
    map.set(r.entity_id, list);
  }
  return map;
}

/** The committed date plus the id of the change that last moved it (for `exception_id`). */
export function committedWithException(baseline: string | null, changes: readonly ChangeRow[] | undefined) {
  const rows = [...(changes ?? [])];
  const committed = committedDate(baseline, rows);
  if (!committed || committed === baseline) return { committed, exception_id: null as number | null };
  const mover = [...rows].reverse().find((r) => r.new_date === committed);
  return { committed, exception_id: mover?.id ?? null };
}

/** Holiday dates between two Manila dates (inclusive, padded a month each side for window arithmetic). Admin read: no session needed. */
export async function loadHolidaySet(fromDate: string, toDate: string): Promise<Set<string>> {
  const pad = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const rows = await fetchAll<{ holiday_date: string }>("hr_holidays", (from, to) =>
    adminClient.from("hr_holidays").select("holiday_date").gte("holiday_date", pad(fromDate, -31)).lte("holiday_date", pad(toDate, 31)).order("holiday_date").range(from, to),
  );
  return new Set(rows.map((r) => r.holiday_date));
}

// Task 599: a task without a display id (or a project page we can't build an item link for) falls back to the project link.
export function taskHref(p: ProjectInfo | undefined, displayId: string | null) {
  return itemHref(p, "task", displayId);
}
export function itemHref(p: ProjectInfo | undefined, kind: "task" | "ticket", displayId: string | null) {
  return p ? buildItemHrefOrProject(buildProjectHref({ projectDisplayId: p.display_id, isLegacy: p.legacy }), kind, displayId) : null;
}
/** A Phase 1 checklist item has no task page: link to the project's Checklist tab. */
export function checklistHref(p: ProjectInfo | undefined) {
  return p ? buildChecklistHref(buildProjectHref({ projectDisplayId: p.display_id, isLegacy: p.legacy }), p.legacy) : null;
}
export function projectHref(p: ProjectInfo | undefined) {
  return p ? buildProjectHref({ projectDisplayId: p.display_id, isLegacy: p.legacy }) : null;
}
export const inboxHref = (id: string) => `${V2_ROUTES.DESK_INBOX}/${id}`;
