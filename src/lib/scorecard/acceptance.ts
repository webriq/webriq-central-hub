// Task 523 — client acceptance outcomes (Team Performance D4, D5, R5). Pure helpers, no server imports (run by acceptance.check.ts).
// Each time work leaves for_client_approval the client's outcome is recorded once (migration 223, acceptance_reviews).
//   first-pass ✓  accepted, accepted_minor
//   first-pass ✗, rework ✓ (D4)   major_correction + not_as_instructed
//   first-pass ✗, not rework       major_correction + client_changed | new_scope
//   excluded from both             new_request

/**
 * The one switch for "a PM / admin leaving for_client_approval must give the client's outcome".
 * true (task 584) = an exit without an outcome is refused (422 acceptance_required); every status writer asks first (developers never are).
 * false = capture only (task 523): the status saves; an exit without an outcome is listed as "missing" for the project PM to record.
 * Routes, MCP and ops-chat read it from here, so turning it off again is this one line.
 */
export const ACCEPTANCE_OUTCOME_REQUIRED = true;

export const ACCEPTANCE_OUTCOMES = ["accepted", "accepted_minor", "major_correction", "new_request"] as const;
export type AcceptanceOutcome = (typeof ACCEPTANCE_OUTCOMES)[number];
export const RETURN_REASONS = ["not_as_instructed", "client_changed", "new_scope"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const FOR_CLIENT_APPROVAL = "for_client_approval";

export type AcceptanceInput = { outcome: AcceptanceOutcome; return_reason?: ReturnReason; note?: string };

/** Validates the optional `acceptance` body field. `value: null` = not sent. */
export function parseAcceptance(raw: unknown): { ok: true; value: AcceptanceInput | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "acceptance must be an object" };
  const o = raw as Record<string, unknown>;
  if (typeof o.outcome !== "string" || !(ACCEPTANCE_OUTCOMES as readonly string[]).includes(o.outcome)) {
    return { ok: false, error: `acceptance.outcome must be one of: ${ACCEPTANCE_OUTCOMES.join(", ")}` };
  }
  const reason = o.return_reason;
  if (reason !== undefined && reason !== null && (typeof reason !== "string" || !(RETURN_REASONS as readonly string[]).includes(reason))) {
    return { ok: false, error: `acceptance.return_reason must be one of: ${RETURN_REASONS.join(", ")}` };
  }
  if (o.outcome === "major_correction" && !reason) return { ok: false, error: "acceptance.return_reason is required for a major correction" };
  if (o.outcome !== "major_correction" && reason) return { ok: false, error: "acceptance.return_reason only applies to a major correction" };
  if (o.note !== undefined && o.note !== null && typeof o.note !== "string") return { ok: false, error: "acceptance.note must be a string" };
  return {
    ok: true,
    value: {
      outcome: o.outcome as AcceptanceOutcome,
      ...(typeof reason === "string" ? { return_reason: reason as ReturnReason } : {}),
      ...(typeof o.note === "string" && o.note.trim() ? { note: o.note.trim() } : {}),
    },
  };
}

/** Roles whose exit from for_client_approval must carry the outcome (D5). */
export function mustGiveOutcome(role: string | null | undefined): boolean {
  return role === "pm" || role === "admin" || role === "super_admin";
}

export type ReviewLite = { outcome: AcceptanceOutcome; return_reason: ReturnReason | null; submission_no: number };

export type Counts = { good: number; total: number };

/** First-pass rate: (accepted + accepted_minor) ÷ first submissions, `new_request` excluded. A later round never counts. */
export function firstPassCounts(reviews: readonly ReviewLite[]): Counts {
  const first = reviews.filter((r) => r.submission_no === 1 && r.outcome !== "new_request");
  return { good: first.filter((r) => r.outcome === "accepted" || r.outcome === "accepted_minor").length, total: first.length };
}

/** True when the review is a rework (D4): the work was not done as instructed. */
export const isRework = (r: Pick<ReviewLite, "outcome" | "return_reason">) => r.outcome === "major_correction" && r.return_reason === "not_as_instructed";

/** Rework: `good` is the number REWORKED (lower is better); the denominator is every submission, `new_request` excluded. */
export function reworkCounts(reviews: readonly ReviewLite[]): Counts {
  const all = reviews.filter((r) => r.outcome !== "new_request");
  return { good: all.filter(isRework).length, total: all.length };
}
