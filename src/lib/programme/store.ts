import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, PhaseProgrammeStateRow, ProjectDeliverableRow, ProjectPhaseRow } from "@/types/database";
import { materialiseDates, type DatePatch } from "./programme-dates";
import { inProgrammeOrder } from "./programme-status";
import { DATE_CHANGE_REASON_REQUIRED, type DateChangeInput } from "@/lib/scorecard/deadline";
import { isMissingProgrammeRpc, mapProgrammeRpcError, type ProgrammeRpcFailure } from "./programme-rpc";

// Task 429 (WP1, decision D-A) — the single data-access module for the unified programme tables. Every programme route/loader goes
// through here instead of hand-writing `.from("customer_phases")` queries. Takes the Supabase client as a parameter: pass the
// signed-in user's server client for user-driven reads/writes (RLS decides: programme rows are admin/super_admin/marketing-writable),
// or `adminClient` only for session-less paths (crons, the seed). Programme rows are `source = 'programme'`.

export type ProgrammeClient = SupabaseClient<Database>;
export type ProgrammePhase = ProjectPhaseRow & { state: PhaseProgrammeStateRow | null; deliverables: ProjectDeliverableRow[] };

/** Pure assembly step (exported for the checks): attach each phase's state row and ordered deliverables. */
export function assembleProgramme(
  phases: ProjectPhaseRow[],
  deliverables: ProjectDeliverableRow[],
  states: PhaseProgrammeStateRow[]
): ProgrammePhase[] {
  const stateByPhase = new Map(states.map((s) => [s.phase_id, s]));
  const byPhase = new Map<string, ProjectDeliverableRow[]>();
  for (const d of deliverables) {
    if (!d.phase_id) continue;
    (byPhase.get(d.phase_id) ?? byPhase.set(d.phase_id, []).get(d.phase_id)!).push(d);
  }
  return inProgrammeOrder(phases).map((p) => ({
    ...p,
    state: stateByPhase.get(p.id) ?? null,
    deliverables: [...(byPhase.get(p.id) ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
  }));
}

/** All programme phases of a project with their programme state and deliverables, in programme order. */
export async function loadProgramme(client: ProgrammeClient, projectId: string): Promise<ProgrammePhase[]> {
  const { data: phases, error } = await client.from("project_phases").select("*").eq("project_id", projectId).eq("source", "programme");
  if (error) throw new Error(`loadProgramme phases: ${error.message}`);
  if (!phases?.length) return [];
  const ids = phases.map((p) => p.id);
  const [{ data: deliverables, error: dErr }, { data: states, error: sErr }] = await Promise.all([
    client.from("project_deliverables").select("*").in("phase_id", ids).eq("source", "programme"),
    client.from("phase_programme_state").select("*").in("phase_id", ids),
  ]);
  if (dErr) throw new Error(`loadProgramme deliverables: ${dErr.message}`);
  if (sErr) throw new Error(`loadProgramme state: ${sErr.message}`);
  return assembleProgramme(phases, deliverables ?? [], states ?? []);
}

/**
 * Re-derive `start_date`/`due_date` of every programme row from its stored display-scale days and `programme_started_at`.
 * Call after anything that changes `programme_started_at`. Returns how many rows changed.
 */
export async function rematerialiseProgrammeDates(client: ProgrammeClient, projectId: string, programmeStartedAt: string | null): Promise<number> {
  const phases = await loadProgramme(client, projectId);
  const patches = materialiseDates({
    programmeStartedAt,
    phases,
    deliverables: phases.flatMap((p) => p.deliverables),
  });
  const apply = async (table: "project_phases" | "project_deliverables", rows: DatePatch[]) => {
    for (let i = 0; i < rows.length; i += 25) {
      const results = await Promise.all(rows.slice(i, i + 25).map((r) => client.from(table).update({ start_date: r.start_date, due_date: r.due_date }).eq("id", r.id)));
      const failed = results.find((r) => r.error);
      if (failed?.error) throw new Error(`rematerialiseProgrammeDates ${table}: ${failed.error.message}`);
    }
  };
  await apply("project_phases", patches.phases);
  await apply("project_deliverables", patches.deliverables);
  return patches.phases.length + patches.deliverables.length;
}

export type KickoffSaveResult =
  | { ok: true; phases_moved: number; deliverables_moved: number; first_confirmation: boolean; unavailable: boolean }
  | { ok: false; failure: ProgrammeRpcFailure };

type MovedCounts = { phases_moved?: number; deliverables_moved?: number; first_confirmation?: boolean };

/**
 * Task 532 — saves a kickoff change in ONE transaction through apply_programme_kickoff() (migration 221), called with the CALLER's
 * client (auth.uid() is real, the RPC checks the role). `materialiseDates` stays the only date maths; the RPC's counts are
 * authoritative. When the RPC is missing (migration not applied) it behaves exactly as before through `fallbackClient`
 * (service role: pm can't write programme rows under RLS) and logs a warning.
 */
export async function saveProgrammeKickoff(
  client: ProgrammeClient,
  fallbackClient: ProgrammeClient,
  projectId: string,
  args: { startedAt: string; kickoffYmd: string; dateChange: DateChangeInput | null }
): Promise<KickoffSaveResult> {
  const phases = await loadProgramme(client, projectId);
  const patches = materialiseDates({ programmeStartedAt: args.startedAt, phases, deliverables: phases.flatMap((p) => p.deliverables) });
  const { data, error } = await client.rpc("apply_programme_kickoff", {
    p_project_id: projectId,
    p_started_at: args.startedAt,
    p_kickoff_date: args.kickoffYmd,
    p_patches: patches,
    p_reason: args.dateChange?.reason ?? null,
    p_note: args.dateChange?.note ?? null,
    p_require_reason: DATE_CHANGE_REASON_REQUIRED,
  });
  if (!error) {
    const r = (data ?? {}) as MovedCounts;
    return { ok: true, phases_moved: r.phases_moved ?? 0, deliverables_moved: r.deliverables_moved ?? 0, first_confirmation: !!r.first_confirmation, unavailable: false };
  }
  if (!isMissingProgrammeRpc(error)) return { ok: false, failure: mapProgrammeRpcError(error) };

  // TRANSITIONAL fallback (task 532): remove this whole branch and the `fallbackClient` parameter (and adminClient in the kickoff route) once migration 221 is applied.
  console.warn("[programme kickoff] apply_programme_kickoff is missing (migration 221 not applied): using the batched path, no baseline / log");
  const upd = await fallbackClient.from("projects").update({ programme_started_at: args.startedAt }).eq("id", projectId);
  if (upd.error) return { ok: false, failure: { status: 500, body: { error: "Failed to update the kickoff date" } } };
  try {
    await rematerialiseProgrammeDates(fallbackClient, projectId, args.startedAt);
  } catch (err) {
    console.error("saveProgrammeKickoff fallback rematerialise error:", err);
    return { ok: false, failure: { status: 500, body: { error: "Kickoff saved, but phase dates failed to update — save again to retry" } } };
  }
  const onboard = await fallbackClient.from("project_phases").update({ actual_start_date: args.kickoffYmd }).eq("project_id", projectId).eq("source", "programme").eq("phase_number", 1);
  if (onboard.error) return { ok: false, failure: { status: 500, body: { error: "Kickoff saved, but the Onboard start date failed to update — save again to retry" } } };
  return { ok: true, phases_moved: patches.phases.length, deliverables_moved: patches.deliverables.length, first_confirmation: false, unavailable: true };
}

export type ScheduleSaveResult = { ok: true; unavailable: boolean } | { ok: false; failure: ProgrammeRpcFailure };

/**
 * Task 532 — saves one deliverable's schedule through apply_programme_dates() (migration 221, caller's client). Missing RPC: plain
 * update through the same client (as before). `committed_date` is added by the route.
 */
export async function saveDeliverableSchedule(
  client: ProgrammeClient,
  projectId: string,
  deliverableId: string,
  schedule: { dayStart: number; dayEnd: number; startDate: string | null; dueDate: string | null },
  dateChange: DateChangeInput | null
): Promise<ScheduleSaveResult> {
  const patch = { id: deliverableId, start_date: schedule.startDate, due_date: schedule.dueDate, day_start: schedule.dayStart, day_end: schedule.dayEnd };
  const { error } = await client.rpc("apply_programme_dates", {
    p_project_id: projectId,
    p_patches: { deliverables: [patch] },
    p_reason: dateChange?.reason ?? null,
    p_note: dateChange?.note ?? null,
    p_require_reason: DATE_CHANGE_REASON_REQUIRED,
  });
  if (!error) return { ok: true, unavailable: false };
  if (!isMissingProgrammeRpc(error)) return { ok: false, failure: mapProgrammeRpcError(error) };
  console.warn("[programme schedule] apply_programme_dates is missing (migration 221 not applied): plain update, no baseline / log");
  const { error: plain } = await client
    .from("project_deliverables")
    .update({ day_start: schedule.dayStart, day_end: schedule.dayEnd, start_date: schedule.startDate, due_date: schedule.dueDate })
    .eq("id", deliverableId);
  return plain ? { ok: false, failure: { status: 500, body: { error: "Failed to update deliverable schedule" } } } : { ok: true, unavailable: true };
}

const PAGE = 1000; // PostgREST's default response cap — paginate every multi-project read (CLAUDE.md convention).
const ID_CHUNK = 100; // keeps `.in()` URLs well under length limits

async function fetchAllPages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all;
}

const chunk = <T,>(items: T[]): T[][] => Array.from({ length: Math.ceil(items.length / ID_CHUNK) }, (_, i) => items.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));

export type PhaseSummary = Pick<
  ProjectPhaseRow,
  "id" | "project_id" | "phase_number" | "name" | "status" | "position" | "day_start" | "day_end" | "actual_start_date" | "actual_completed_date" | "owner_label"
> & { delay_note: string | null; delay_note_updated_at: string | null; delay_note_updated_by: string | null };
export type DeliverableSummary = Pick<ProjectDeliverableRow, "project_id" | "phase_id" | "deliverable_key" | "status" | "day_end">;
export type ProgrammeSummary = { phases: PhaseSummary[]; deliverables: DeliverableSummary[] };

/**
 * Lean, paginated programme read across many projects (portfolio/status report, listing, reminders). Phases come back in programme
 * order with the state row's delay note folded in; deliverables are the slim columns those callers need.
 */
export async function loadProgrammeSummaries(client: ProgrammeClient, projectIds: string[]): Promise<Map<string, ProgrammeSummary>> {
  const result = new Map<string, ProgrammeSummary>(projectIds.map((id) => [id, { phases: [], deliverables: [] }]));
  const phaseCols = "id, project_id, phase_number, name, status, position, day_start, day_end, actual_start_date, actual_completed_date, owner_label";
  const chunks = chunk(projectIds);
  const phases = (
    await Promise.all(
      chunks.map((ids) =>
        fetchAllPages<Omit<PhaseSummary, "delay_note" | "delay_note_updated_at" | "delay_note_updated_by">>((from, to) =>
          client.from("project_phases").select(phaseCols).eq("source", "programme").in("project_id", ids).order("id").range(from, to)
        )
      )
    )
  ).flat();
  type StateNote = Pick<PhaseProgrammeStateRow, "phase_id" | "delay_note"> & Partial<Pick<PhaseProgrammeStateRow, "delay_note_updated_at" | "delay_note_updated_by">>;
  const loadStates = async (cols: string) =>
    (
      await Promise.all(
        chunk(phases.map((p) => p.id)).map((ids) =>
          fetchAllPages<StateNote>((from, to) =>
            client.from("phase_programme_state").select(cols).in("phase_id", ids).order("phase_id").range(from, to) as unknown as PromiseLike<{ data: StateNote[] | null; error: { message: string } | null }>
          )
        )
      )
    ).flat();
  // Task 455: the audit columns arrive with migration 177 — fall back to the bare note until it's applied.
  const states = await loadStates("phase_id, delay_note, delay_note_updated_at, delay_note_updated_by").catch((err: Error) => {
    if (/delay_note_updated/.test(err.message)) return loadStates("phase_id, delay_note");
    throw err;
  });
  const stateByPhase = new Map(states.map((s) => [s.phase_id, s]));
  const deliverables = (
    await Promise.all(
      chunks.map((ids) =>
        fetchAllPages<DeliverableSummary>((from, to) =>
          client.from("project_deliverables").select("project_id, phase_id, deliverable_key, status, day_end").eq("source", "programme").in("project_id", ids).order("id").range(from, to)
        )
      )
    )
  ).flat();
  for (const p of phases) {
    const state = stateByPhase.get(p.id);
    result.get(p.project_id)?.phases.push({
      ...p,
      delay_note: state?.delay_note ?? null,
      delay_note_updated_at: state?.delay_note_updated_at ?? null,
      delay_note_updated_by: state?.delay_note_updated_by ?? null,
    });
  }
  for (const entry of result.values()) entry.phases = inProgrammeOrder(entry.phases);
  for (const d of deliverables) result.get(d.project_id)?.deliverables.push(d);
  return result;
}

// ── WP4 write helpers ───────────────────────────────────────────────────────────────────────────────────────────────

/** One programme phase row by its stable `phase_number` (null when the project has none). */
export async function getProgrammePhase(client: ProgrammeClient, projectId: string, phaseNumber: number): Promise<ProjectPhaseRow | null> {
  const { data, error } = await client.from("project_phases").select("*").eq("project_id", projectId).eq("source", "programme").eq("phase_number", phaseNumber).maybeSingle();
  if (error) throw new Error(`getProgrammePhase: ${error.message}`);
  return data;
}

/** One programme deliverable row, resolved through its phase's `phase_number` + its `deliverable_key`. */
export async function getProgrammeDeliverable(
  client: ProgrammeClient,
  projectId: string,
  phaseNumber: number,
  deliverableKey: string
): Promise<ProjectDeliverableRow | null> {
  const phase = await getProgrammePhase(client, projectId, phaseNumber);
  if (!phase) return null;
  const { data, error } = await client.from("project_deliverables").select("*").eq("phase_id", phase.id).eq("deliverable_key", deliverableKey).maybeSingle();
  if (error) throw new Error(`getProgrammeDeliverable: ${error.message}`);
  return data;
}

export type PhaseStatePatch = Partial<Pick<PhaseProgrammeStateRow, "wizard_data" | "delay_note" | "is_manual_override" | "override_note">>;

/** Create-or-update a phase's programme state row (wizard data, override flag/note, delay note). */
export async function upsertPhaseState(client: ProgrammeClient, phaseId: string, patch: PhaseStatePatch): Promise<PhaseProgrammeStateRow> {
  const { data, error } = await client
    .from("phase_programme_state")
    .upsert({ phase_id: phaseId, ...patch, updated_at: new Date().toISOString() }, { onConflict: "phase_id" })
    .select()
    .single();
  if (error) throw new Error(`upsertPhaseState: ${error.message}`);
  return data;
}
