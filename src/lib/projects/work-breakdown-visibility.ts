// Task 430 C2 — the `milestones` / `tasklists` compat views hid programme Phase 1 (and its deliverables) with a WHERE clause:
//   milestones: WHERE NOT (source = 'programme' AND NOT (phase_number IS DISTINCT FROM 1))
//   tasklists : WHERE NOT EXISTS (phase of the row is such a Phase 1)   (a deliverable with phase_id NULL stays visible)
// Code now reads / writes project_phases and project_deliverables directly, so the same rule is stated here, explicitly. The views stay in the
// database until migration 249 rewrites move_task(), which still reads `tasklists`.
// Pure predicates first (no client import, so _docs/task/430c2-views-off.check.ts can run them), query helpers below.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/** A phase row the old `milestones` view hid: a programme row with phase_number = 1 (NULL phase_number stays visible). */
export function isHiddenPhase(p: { source: string | null; phase_number: number | null }): boolean {
  return p.source === "programme" && p.phase_number === 1;
}

/** A deliverable the old `tasklists` view hid: its phase is a hidden Phase 1. A deliverable without a phase is visible. */
export function isHiddenDeliverable(d: { phase_id: string | null }, hiddenPhaseIds: ReadonlySet<string>): boolean {
  return d.phase_id !== null && hiddenPhaseIds.has(d.phase_id);
}

/** PostgREST `or` filter that keeps exactly the rows the `milestones` view kept (NULL-safe). */
export const VISIBLE_PHASE_OR = "source.neq.programme,phase_number.is.null,phase_number.neq.1";

/** The `milestones` view's columns (the base table has more: source, phase_number, owner_label, actual_*, baseline_due_date). */
export const MILESTONE_COLS = "id,project_id,external_id,name,description,start_date,due_date,status,position,day_start,day_end,created_by,created_at,updated_at";
/** The `tasklists` view's columns; `milestone_id:phase_id` reproduces the view's `phase_id AS milestone_id`. */
export const TASKLIST_COLS = "id,project_id,external_id,name,position,is_default,milestone_id:phase_id,day_start,day_end,created_at,updated_at";

type Orable<Q> = { or(filters: string): Q };

/** Restrict a project_phases query to what the `milestones` view returned. Works for select / update / delete builders. */
export function visiblePhases<Q extends Orable<Q>>(q: Q): Q {
  return q.or(VISIBLE_PHASE_OR);
}

/**
 * Ids of a project's hidden Phase 1 (at most one: project_phases has a unique index on (project_id, phase_number)), so the `not.in` list built from it
 * is never longer than 1. Production today: 42 projects have one; the largest per-project count is 1.
 */
export async function hiddenPhaseIds(client: SupabaseClient<Database>, projectId: string): Promise<string[]> {
  const { data } = await client.from("project_phases").select("id").eq("project_id", projectId).eq("source", "programme").eq("phase_number", 1);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

/** Restrict a project_deliverables query to what the `tasklists` view returned, given the project's hiddenPhaseIds(). A plain NOT IN would drop NULL-phase rows. */
export function visibleDeliverables<Q extends Orable<Q>>(q: Q, hiddenIds: readonly string[]): Q {
  return hiddenIds.length === 0 ? q : q.or(`phase_id.is.null,phase_id.not.in.(${hiddenIds.join(",")})`);
}

/** Is this phase a hidden Phase 1? By id, correct across projects (one row lookup). Mirrors the tasklists view's NOT EXISTS: a phase the caller can't read counts as not hidden. */
export async function isPhaseHidden(client: SupabaseClient<Database>, phaseId: string): Promise<boolean> {
  const { data } = await client.from("project_phases").select("id").eq("id", phaseId).eq("source", "programme").eq("phase_number", 1).maybeSingle();
  return !!data;
}

// The generated view Row types (kept until the views go, task 431) are a little narrower than the base rows (status union, is_default not null);
// MILESTONE_COLS / TASKLIST_COLS return exactly the view's columns, so these casts only bridge that typing gap.
export type MilestoneRow = Database["public"]["Tables"]["milestones"]["Row"];
export type TasklistRow = Database["public"]["Tables"]["tasklists"]["Row"];
export const asMilestones = (rows: unknown[] | null | undefined): MilestoneRow[] => (rows ?? []) as MilestoneRow[];
export const asTasklists = (rows: unknown[] | null | undefined): TasklistRow[] => (rows ?? []) as TasklistRow[];

/** What `from("tasklists").select("milestone_id").eq("id", id).maybeSingle()` returned: null for an unknown or hidden list, else { milestone_id }. */
export async function readVisibleTasklistPhase(client: SupabaseClient<Database>, deliverableId: string): Promise<{ milestone_id: string | null } | null> {
  const { data } = await client.from("project_deliverables").select("phase_id").eq("id", deliverableId).maybeSingle();
  if (!data) return null;
  if (data.phase_id && (await isPhaseHidden(client, data.phase_id))) return null;
  return { milestone_id: data.phase_id };
}

/** Every hidden Phase 1 id across projects (one per programme project; production: 42). For cross-project reads, where a per-project list doesn't fit. */
export async function hiddenPhaseIdsAll(client: SupabaseClient<Database>): Promise<string[]> {
  const { data } = await client.from("project_phases").select("id").eq("source", "programme").eq("phase_number", 1);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

type WriteError = { message: string; code?: string };

// The views carried WITH CHECK OPTION (cascaded): a write through them was refused for any row outside the WHERE, for service_role too.
// The base tables have no such check, so the writers below restate it. Error text mirrors what the view check raised.
const VIEW_CHECK_ERR: WriteError = { message: "new row violates check option for view", code: "WCO" };

/** `milestones` upsert on external_id (Zoho import): refuses to update a hidden Phase 1 row, like the view did. A conflict with a visible row updates it. */
export async function upsertVisiblePhase(
  client: SupabaseClient<Database>,
  row: Database["public"]["Tables"]["project_phases"]["Insert"] & { external_id: string },
  opts: { onConflict: "external_id" },
): Promise<{ error: WriteError | null }> {
  const { data: existing } = await client.from("project_phases").select("id, source, phase_number").eq("external_id", row.external_id).maybeSingle();
  if (existing && isHiddenPhase(existing)) return { error: VIEW_CHECK_ERR };
  const { error } = await client.from("project_phases").upsert(row, opts);
  return { error };
}

/** `tasklists` upsert on external_id (Zoho import/sync). Refuses rows aimed into a hidden Phase 1 or conflicting with a hidden list, like the view did. */
export async function upsertVisibleDeliverables(
  client: SupabaseClient<Database>,
  rows: { external_id: string; project_id: string; name: string; position: number | null; is_default: boolean; milestone_id: string | null }[],
): Promise<{ error: WriteError | null }> {
  const hidden = new Set(await hiddenPhaseIdsAll(client));
  if (rows.some((r) => r.milestone_id && hidden.has(r.milestone_id))) return { error: VIEW_CHECK_ERR };
  const ids = rows.map((r) => r.external_id);
  const { data: existing } = await client.from("project_deliverables").select("external_id, phase_id").in("external_id", ids);
  if ((existing ?? []).some((e) => isHiddenDeliverable({ phase_id: e.phase_id }, hidden))) return { error: VIEW_CHECK_ERR };
  const { error } = await client.from("project_deliverables").upsert(
    rows.map(({ milestone_id, ...rest }) => ({ ...rest, phase_id: milestone_id })),
    { onConflict: "external_id" },
  );
  return { error };
}
