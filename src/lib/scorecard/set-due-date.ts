// Task 512 — the one server-side path that changes a task / ticket / phase due date. Calls the set_due_date() RPC (migration 219)
// through the CALLER's client, so RLS and the tasks / tickets guards still apply, and the reason is written in the same transaction
// as the date. Whether a later or cleared date needs a reason is DATE_CHANGE_REASON_REQUIRED (deadline.ts, flipped by task 514).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { committedDate, DATE_CHANGE_REASON_REQUIRED, type DateChangeInput, type DeadlineChangeRow } from "@/lib/scorecard/deadline";

export type DueDateEntity = "task" | "ticket" | "project_phase";
type Db = SupabaseClient<Database>;

export type ApplyDueDateResult =
  | { ok: true; unavailable: boolean }
  | { ok: false; status: number; body: { error: string; committed_date?: string | null } };

const ENTITY_TABLE = { task: "tasks", ticket: "tickets", project_phase: "project_phases", project_deliverable: "project_deliverables" } as const;

// Migration 219 not applied yet: the RPC (or a column it needs) is missing. The routes then fall back to the plain update.
function isMissingRpc(error: { code?: string; message?: string }): boolean {
  return error.code === "42883" || error.code === "PGRST202" || (error.code === "42703" && /baseline_due_date/.test(error.message ?? ""));
}

/** The committed date of one entity (baseline + excused extensions), or null before the migration / without a baseline. */
export async function loadCommittedDate(client: Db, entity: DueDateEntity | "project_deliverable", id: string): Promise<string | null> {
  const base = await client.from(ENTITY_TABLE[entity]).select("baseline_due_date").eq("id", id).maybeSingle();
  if (base.error) return null; // 42703 before the migration
  const baseline = (base.data as { baseline_due_date?: string | null } | null)?.baseline_due_date ?? null;
  if (!baseline) return null;
  const { data, error } = await client
    .from("deadline_changes")
    .select("reason, decision, reason_set_at, recorded_at, new_date")
    .eq("entity_type", entity)
    .eq("entity_id", id);
  if (error) return baseline;
  return committedDate(baseline, (data ?? []) as DeadlineChangeRow[]);
}

/** Sets a due date through set_due_date(); `fallbackTable` is the table the old route wrote to (milestones for phases). */
export async function applyDueDate(
  client: Db,
  entity: DueDateEntity,
  id: string,
  dueDate: string | null,
  dateChange: DateChangeInput | null,
  fallbackTable: "tasks" | "tickets" | "milestones"
): Promise<ApplyDueDateResult> {
  const { error } = await client.rpc("set_due_date", {
    p_entity_type: entity,
    p_entity_id: id,
    p_due_date: dueDate,
    p_reason: dateChange?.reason ?? null,
    p_note: dateChange?.note ?? null,
    p_linked_task_id: dateChange?.linked_task_id ?? null,
    p_require_reason: DATE_CHANGE_REASON_REQUIRED,
  });
  if (!error) return { ok: true, unavailable: false };
  if (isMissingRpc(error)) {
    // Migration 219 is not applied: behave exactly as before (plain update, nothing logged).
    const { error: plain } = await client.from(fallbackTable).update({ due_date: dueDate, updated_at: new Date().toISOString() }).eq("id", id);
    return plain ? { ok: false, status: 400, body: { error: plain.message } } : { ok: true, unavailable: true };
  }
  if (error.message === "date_change_required") {
    return { ok: false, status: 422, body: { error: "date_change_required", committed_date: await loadCommittedDate(client, entity, id) } };
  }
  if (error.message === "entity_not_found") return { ok: false, status: 404, body: { error: "Not found" } };
  if (error.message === "programme_dates_use_kickoff") return { ok: false, status: 409, body: { error: "Programme dates are changed through the kickoff flow" } };
  if (error.code === "42501") return { ok: false, status: 403, body: { error: error.message } };
  console.error("[set_due_date] failed:", error.message);
  return { ok: false, status: 400, body: { error: error.message } };
}
