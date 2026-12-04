// Task 523 — the Duration (manual `duration_hours`) rules shared by the task and ticket
// time-log routes. They mirror `/api/v2/time-logs` (task 292): the client sends decimal hours
// instead of a start/end pair, the row is stored with null start_time/end_time, and `hours` is
// the typed duration. Kept separate from the period path so a start/end save is unchanged.

/** A finite number from the request body, or null when the client sent a start/end period. */
export function readDurationHours(body: { duration_hours?: unknown }): number | null {
  const v = body.duration_hours;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export const DURATION_RANGE_ERROR = "Duration must be more than 0 and no more than 24 hours";
export const PERIOD_RANGE_ERROR = "End time must be after start time, and no more than 24 hours later";

/** Returns an error message when `hours` is out of range, else null. */
export function hoursRangeError(hours: number, isDuration: boolean): string | null {
  if (!(hours > 0) || hours > 24) return isDuration ? DURATION_RANGE_ERROR : PERIOD_RANGE_ERROR;
  return null;
}
