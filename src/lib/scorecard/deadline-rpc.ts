// Task 512 — maps the errors raised by the deadline RPCs (migration 219) to HTTP responses. Shared by the deadline-changes and
// performance/exceptions routes. `unavailable` = the migration is not applied yet (function / table missing).
type RpcError = { code?: string; message?: string };

export type MappedRpcError = { status: number; body: { error: string; unavailable?: boolean } };

const BY_MESSAGE: Record<string, number> = {
  not_permitted: 403,
  own_project: 403,
  own_change: 403,
  not_found: 404,
  entity_not_found: 404,
  already_decided: 409,
  reason_already_set: 409,
  programme_dates_use_kickoff: 409,
  wrong_pairing: 422,
  not_decidable: 422,
  note_required: 422,
  date_required: 422,
  invalid_reason: 422,
};

export function mapDeadlineRpcError(error: RpcError): MappedRpcError {
  if (error.code === "42883" || error.code === "PGRST202" || error.code === "42P01") {
    return { status: 503, body: { error: "Deadline tracking is not available yet (migration 219 not applied)", unavailable: true } };
  }
  const status = error.message ? BY_MESSAGE[error.message] : undefined;
  if (status) return { status, body: { error: error.message! } };
  if (error.code === "42501") return { status: 403, body: { error: "not_permitted" } };
  console.error("[deadline rpc] failed:", error.message);
  return { status: 400, body: { error: error.message ?? "failed" } };
}

export const ENTITY_TYPES = ["task", "ticket", "project_phase", "project_deliverable"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
