// Task 532 — maps the errors of apply_programme_kickoff() / apply_programme_dates() (migration 221) to HTTP responses and detects
// "migration 221 not applied" so the routes can fall back to today's writes. Shared by the kickoff and schedule routes.

export type ProgrammeRpcError = { code?: string; message?: string };
export type ProgrammeRpcFailure = { status: number; body: { error: string; committed_date?: string | null } };

/** RPC (or a column it needs) missing: migration 221 is not applied. */
export function isMissingProgrammeRpc(error: ProgrammeRpcError): boolean {
  return error.code === "42883" || error.code === "PGRST202";
}

/** The RPC's own error messages -> status + body. Anything unknown is a 500 with a generic message. */
export function mapProgrammeRpcError(error: ProgrammeRpcError): ProgrammeRpcFailure {
  switch (error.message) {
    case "date_change_required":
      return { status: 422, body: { error: "date_change_required" } };
    case "invalid_reason":
      return { status: 400, body: { error: "date_change.reason must be one of: scope_change, client_delay, internal" } };
    case "project_not_found":
      return { status: 404, body: { error: "Project not found" } };
    case "programme_not_started":
      return { status: 409, body: { error: "The programme hasn't started yet — start it first" } };
    case "patch_target_not_found":
      return { status: 409, body: { error: "The programme changed while you were editing — reload and try again" } };
    case "not_permitted":
      return { status: 403, body: { error: "Not permitted" } };
  }
  if (error.code === "42501") return { status: 403, body: { error: "Not permitted" } };
  console.error("[programme rpc] failed:", error.message);
  return { status: 500, body: { error: "Failed to save the programme dates" } };
}
