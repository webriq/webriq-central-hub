// Task 512 — due-date baselines and deadline changes (Team Performance). Pure helpers, no server imports (run by deadline.check.ts).
// On-time delivery is judged against the committed date: the ORIGINAL (baseline) date, moved only by an excused extension.

/**
 * The one switch for "a later or cleared due date on a baselined row needs a reason".
 * true (task 584) = a later or cleared date on a baselined row is refused (422 date_change_required) without a reason; every dialog asks first.
 * false = capture only (task 512): the change is saved and logged with reason null (= unexplained, never excused). Every route, MCP and
 * ops-chat path reads it from here, so turning it off again is this one line.
 */
export const DATE_CHANGE_REASON_REQUIRED = true;

export const DATE_CHANGE_REASONS = ["scope_change", "client_delay", "internal"] as const;
export type DateChangeReason = (typeof DATE_CHANGE_REASONS)[number];

export type DateChangeInput = { reason: DateChangeReason; note?: string; linked_task_id?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates the optional `date_change` body field. `value: null` = not sent. */
export function parseDateChange(raw: unknown): { ok: true; value: DateChangeInput | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "date_change must be an object" };
  const o = raw as Record<string, unknown>;
  if (typeof o.reason !== "string" || !(DATE_CHANGE_REASONS as readonly string[]).includes(o.reason)) {
    return { ok: false, error: `date_change.reason must be one of: ${DATE_CHANGE_REASONS.join(", ")}` };
  }
  if (o.note !== undefined && o.note !== null && typeof o.note !== "string") return { ok: false, error: "date_change.note must be a string" };
  if (o.linked_task_id !== undefined && o.linked_task_id !== null && (typeof o.linked_task_id !== "string" || !UUID_RE.test(o.linked_task_id))) {
    return { ok: false, error: "date_change.linked_task_id must be a task id" };
  }
  return {
    ok: true,
    value: {
      reason: o.reason as DateChangeReason,
      ...(typeof o.note === "string" && o.note.trim() ? { note: o.note.trim() } : {}),
      ...(typeof o.linked_task_id === "string" ? { linked_task_id: o.linked_task_id } : {}),
    },
  };
}

export type DeadlineChangeRow = {
  reason: string | null;
  decision: string | null;
  reason_set_at: string | null;
  recorded_at: string;
  new_date: string | null;
};

/** The calendar date (YYYY-MM-DD) of an instant in Manila (UTC+8, no DST). */
export function manilaDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Excused = scope_change / client_delay, approved, and the reason was set on or before the baseline date, Manila time
 * (R6: the deadline day itself still counts as before). A reason added late (reason_set_at) never counts as in time.
 */
export function isExcused(row: Pick<DeadlineChangeRow, "reason" | "decision" | "reason_set_at">, baseline: string | null): boolean {
  if (!baseline || !row.reason_set_at) return false;
  if (row.reason !== "scope_change" && row.reason !== "client_delay") return false;
  if (row.decision !== "approve") return false;
  return manilaDate(row.reason_set_at) <= baseline;
}

/**
 * The committed date: the baseline, moved by excused extensions applied IN ORDER (516 fixtures "two-excused-extensions-chain" and
 * "second-extension-after-moved-deadline"): each extension must have its reason logged on or before the committed date in force when it
 * was recorded, i.e. the baseline for the first and the already-moved date for the next. Never earlier than the baseline.
 * `internal`, unapproved, rejected, acknowledged, late-logged and baseline_correction rows never move it.
 */
export function committedDate(baseline: string | null, rows: DeadlineChangeRow[]): string | null {
  if (!baseline) return null;
  let current = baseline;
  const ordered = [...rows].sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : 0));
  for (const r of ordered) {
    if (r.new_date && r.new_date > current && isExcused(r, current)) current = r.new_date;
  }
  return current;
}
