// Task 529 — pure planning for the daily scorecard snapshot and the D15 quarter freeze (no database, no clock of its own; checked by
// snapshot.check.ts). The cron route and overview.ts do the I/O around it.
//
// Rules:
// * The job runs at 00:05 Manila and snapshots the Manila day that JUST ENDED: Jan 1 00:05 writes the 2026-12-31 trial row (R18).
// * `day` rows carry the period key in `quarter` ("2026-12-trial" or "2027-Q1"), so "since yesterday" compares within one period.
// * A quarter is frozen once quarterPhase() says `final` (after 23:59 Manila of the 5th business day after it ends, holidays skipped),
//   from 2027-Q1 on; the trial and Q4 2026 never get quarter rows (R18). A missed run catches up: the route freezes every final quarter
//   that has no frozen rows yet, and never overwrites one.
// * O2: a measure that is unavailable that day gets no row. The `team` row holds the UNROUNDED sum of the measured points and
//   `complete` (all six measured); `delta` is null when today's completeness differs from the stored row's.
import { manilaDate } from "./deadline";
import { MEASURES, points as pointsOf, quarterPhase, round1, type MeasureKey, type Period } from "./score";
import { periodForKey } from "./compose";
import { periodOfDate } from "./quarter";
import type { MeasureResult } from "./measures/types";

export const FIRST_QUARTER = "2027-Q1";

export type SnapshotRow = {
  period_type: "day" | "quarter";
  period: string; // Manila date: the snapshotted day, or the quarter's first day
  quarter: string; // period key
  measure: MeasureKey | "team";
  good: number | null;
  total: number | null;
  points: number; // unrounded
  nothing_due: boolean;
  complete: boolean | null; // team row only
  frozen: boolean;
};

const DAY_MS = 86_400_000;
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Quarter keys from 2027-Q1 up to (not including) the quarter `today` is in. */
export function pastQuarterKeys(today: string): string[] {
  const keys: string[] = [];
  const year = +today.slice(0, 4);
  const q = Math.floor((+today.slice(5, 7) - 1) / 3) + 1;
  for (let y = 2027; y <= year; y++) {
    for (let n = 1; n <= 4; n++) {
      if (y === year && n >= q) return keys;
      keys.push(`${y}-Q${n}`);
    }
  }
  return keys;
}

export type RunPlan = {
  /** The Manila day being snapshotted (yesterday at 00:05), with its scored period; null before the trial. */
  day: { date: string; period: Period } | null;
  /** Quarters (≥ 2027-Q1) whose D15 window has closed at `now`: freeze them unless frozen rows already exist. */
  freeze: Period[];
};

export function planRun(now: Date, holidays: readonly string[] = []): RunPlan {
  const today = manilaDate(now.toISOString());
  const date = addDays(today, -1);
  const p = periodForDate(date);
  const freeze = pastQuarterKeys(today)
    .map((k) => periodForKey(k))
    .filter((q): q is Period => !!q && q.kind === "quarter" && quarterPhase(q, now, holidays).phase === "final");
  return { day: p.kind === "none" ? null : { date, period: p }, freeze };
}

/** The scored period a Manila date belongs to (quarter.ts). */
export const periodForDate = periodOfDate;

/**
 * Measures that HAVE a loader but came back unavailable (a read failed or a table is missing that night). A quarter is not frozen while
 * this is non-empty: the cron logs it and retries the next night, because a frozen row can never be corrected (D15). A measure with no
 * loader at all (e.g. `process` until task 525) is not a blocker: it is frozen as "not measured".
 */
export function freezeBlockers(results: Partial<Record<MeasureKey, MeasureResult>>, registered: readonly MeasureKey[]): MeasureKey[] {
  return registered.filter((k) => !results[k] || results[k]!.unavailable);
}

/** One row per MEASURED measure (O2) plus the team row. */
export function rowsFrom(results: Partial<Record<MeasureKey, MeasureResult>>, base: { period_type: "day" | "quarter"; period: string; quarter: string }): SnapshotRow[] {
  const frozen = base.period_type === "quarter";
  const rows: SnapshotRow[] = [];
  let sum = 0;
  let complete = true;
  for (const m of MEASURES) {
    const r = results[m.key];
    if (!r || r.unavailable) {
      complete = false;
      continue;
    }
    const p = pointsOf(m.key, r.good, r.total);
    sum += p.points;
    rows.push({ ...base, measure: m.key, good: r.good, total: r.total, points: p.points, nothing_due: p.nothingDue, complete: null, frozen });
  }
  rows.push({ ...base, measure: "team", good: null, total: null, points: sum, nothing_due: false, complete, frozen });
  return rows;
}

/** Live team score (displayed, one decimal) minus the stored team row's score; null without a row or across a completeness change. */
export function deltaOf(liveScore: number, liveComplete: boolean, prev: { points: number; complete: boolean | null } | null): number | null {
  if (!prev || prev.complete === null || prev.complete !== liveComplete) return null;
  return round1(liveScore - round1(Number(prev.points)));
}
