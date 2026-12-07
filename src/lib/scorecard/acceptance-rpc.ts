// Task 523 — the one server-side path that changes a task / ticket STATUS when the work may be leaving for_client_approval.
// Calls set_status_with_acceptance() (migration 223) through the CALLER's client, so RLS and the tasks / tickets guards still judge the
// write, and the outcome is written in the same transaction as the status. Whether a pm / admin MUST give the outcome is
// ACCEPTANCE_OUTCOME_REQUIRED (acceptance.ts, off until the UI asks for it). Other fields of the same PATCH are written by the route afterwards.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { ACCEPTANCE_OUTCOME_REQUIRED, FOR_CLIENT_APPROVAL, mustGiveOutcome, type AcceptanceInput } from "@/lib/scorecard/acceptance";

type Db = SupabaseClient<Database>;

export type ApplyStatusResult =
  | { ok: true; unavailable: boolean }
  | { ok: false; status: number; body: { error: string } };

// Migration 223 not applied yet: the RPC (or table) is missing. The routes then fall back to the plain status update.
function isMissingRpc(error: { code?: string; message?: string }): boolean {
  return error.code === "42883" || error.code === "PGRST202" || error.code === "42P01";
}

/**
 * Sets a status. `currentStatus` is the row's status BEFORE the change (the route already read it): only a change away from
 * for_client_approval goes through the RPC; every other status change stays a plain update, exactly as before.
 * `role` is the EFFECTIVE role (after asTestRole), which decides whether the outcome is required.
 */
export async function applyStatus(
  client: Db,
  entity: "task" | "ticket",
  id: string,
  nextStatus: string,
  currentStatus: string | null | undefined,
  acceptance: AcceptanceInput | null,
  role: string | null | undefined,
  table: "tasks" | "tickets"
): Promise<ApplyStatusResult> {
  const leaving = currentStatus === FOR_CLIENT_APPROVAL && nextStatus !== FOR_CLIENT_APPROVAL;
  if (!leaving) {
    const { error } = await client.from(table).update({ status: nextStatus, updated_at: new Date().toISOString() }).eq("id", id);
    return error ? { ok: false, status: 400, body: { error: error.message } } : { ok: true, unavailable: false };
  }
  const { error } = await client.rpc("set_status_with_acceptance", {
    p_entity_type: entity,
    p_entity_id: id,
    p_status: nextStatus,
    p_outcome: mustGiveOutcome(role) ? acceptance?.outcome ?? null : null, // a developer's outcome is never recorded (D5)
    p_return_reason: mustGiveOutcome(role) ? acceptance?.return_reason ?? null : null,
    p_note: mustGiveOutcome(role) ? acceptance?.note ?? null : null,
    p_require_outcome: ACCEPTANCE_OUTCOME_REQUIRED && mustGiveOutcome(role),
  });
  if (!error) return { ok: true, unavailable: false };
  if (isMissingRpc(error)) {
    const { error: plain } = await client.from(table).update({ status: nextStatus, updated_at: new Date().toISOString() }).eq("id", id);
    return plain ? { ok: false, status: 400, body: { error: plain.message } } : { ok: true, unavailable: true };
  }
  if (error.message === "acceptance_required") return { ok: false, status: 422, body: { error: "acceptance_required" } };
  if (error.message === "entity_not_found") return { ok: false, status: 404, body: { error: "Not found" } };
  if (error.code === "42501") return { ok: false, status: 403, body: { error: error.message } };
  if (error.code === "22023") return { ok: false, status: 400, body: { error: error.message } };
  console.error("[set_status_with_acceptance] failed:", error.message);
  return { ok: false, status: 400, body: { error: error.message } };
}
