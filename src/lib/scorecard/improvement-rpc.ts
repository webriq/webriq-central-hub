// Task 529 — maps the errors raised by set_improvement_live / verify_improvement (migration 227) and by the improvements insert to HTTP
// responses. `unavailable` = migration 227 not applied (function / table missing).
type DbError = { code?: string; message?: string; details?: string | null };

export type MappedImprovementError = { status: number; body: { error: string; fields?: Record<string, string>; unavailable?: boolean } };

const BY_MESSAGE: Record<string, number> = {
  not_permitted: 403,
  own_submission: 403,
  not_found: 404,
  already_verified: 409,
  not_live: 422,
  missing_fields: 422,
  wiki_page_not_found: 422,
};

export function mapImprovementError(error: DbError): MappedImprovementError {
  if (error.code === "42883" || error.code === "PGRST202" || error.code === "42P01" || error.code === "PGRST205") {
    return { status: 503, body: { error: "The improvements register is not available yet (migration 227 not applied)", unavailable: true } };
  }
  const status = error.message ? BY_MESSAGE[error.message] : undefined;
  if (status) {
    if (error.message === "missing_fields") {
      const fields = Object.fromEntries((error.details ?? "").split(",").filter(Boolean).map((f) => [f, "required"]));
      return { status, body: { error: "missing_fields", fields } };
    }
    return { status, body: { error: error.message! } };
  }
  if (error.code === "42501") return { status: 403, body: { error: "not_permitted" } }; // RLS refused the insert
  if (error.code === "23503") return { status: 422, body: { error: "wiki_page_not_found", fields: { wiki_page_id: "not found" } } };
  console.error("[improvements] failed:", error.message);
  return { status: 400, body: { error: error.message ?? "failed" } };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TITLE_MAX = 200;
export const TEXT_MAX = 5000;

/** Validates a free-text field: undefined / null pass when optional; otherwise a non-empty string up to `max`. */
export function textError(v: unknown, required: boolean, max = TEXT_MAX): string | null {
  if (v === undefined || v === null) return required ? "required" : null;
  if (typeof v !== "string") return "must be a string";
  if (required && !v.trim()) return "required";
  if (v.length > max) return `at most ${max} characters`;
  return null;
}
