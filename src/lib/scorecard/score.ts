// Task 518 (_docs/task/518-scorecard-score-lib.md) — Team Performance score library. Pure: no database, no I/O, no clock of its own.
// Every loader and the overview API call this module, so the maths lives in exactly one place. Spec: "How the score is calculated",
// R4 (the displayed score decides the 70 minimum), D7 (nothing due = full points), R18 (trial month / calendar quarters, Asia/Manila),
// D15 (a quarter stays provisional for 5 business days). D8: the Hub shows scores and dates only; no money amounts live here.
import { manilaDate } from "./deadline";

export type MeasureKey = "ontime" | "sla" | "firstpass" | "rework" | "process" | "improve";
export type Measure = { key: MeasureKey; label: string; weight: number; target: number; unit: "share" | "max_share" | "count" };

/** Weights add up to 100. `target`: a share of `total` (ontime, sla, firstpass, process), a maximum share (rework), or a count a quarter (improve). */
export const MEASURES: readonly Measure[] = [
  { key: "ontime", label: "On-time delivery", weight: 30, target: 0.9, unit: "share" },
  { key: "sla", label: "SLA compliance", weight: 20, target: 0.95, unit: "share" },
  { key: "firstpass", label: "First-pass acceptance", weight: 20, target: 0.9, unit: "share" },
  { key: "rework", label: "Rework", weight: 10, target: 0.1, unit: "max_share" },
  { key: "process", label: "Process compliance", weight: 10, target: 0.9, unit: "share" },
  { key: "improve", label: "Verified improvements", weight: 10, target: 3, unit: "count" },
];
const BY_KEY = new Map(MEASURES.map((m) => [m.key, m]));

export const MINIMUM_SCORE = 70;
export const TARGET_SCORE = 90;
/** Task 591: how long the overview scorecard is cached, in seconds (the score refreshes this often). Pure, so the Guide can read it. */
export const SCORECARD_CACHE_SECONDS = 300;
/** The lower edge of the Watch band (80–89.9). */
export const WATCH_SCORE = 80;
/** D15: business days a finished quarter stays provisional before it is final. */
export const PROVISIONAL_BUSINESS_DAYS = 5;

export type PointsResult = { points: number; nothingDue: boolean };

function checkCount(name: string, n: number) {
  if (!Number.isFinite(n) || n < 0) throw new RangeError(`${name} must be a finite number ≥ 0 (got ${n})`);
}

/**
 * Points one measure earns, UNROUNDED (round only for display with displayPoints()).
 * `good` = on time / met / accepted / passed / verified; for `rework` it is the number REWORKED (lower is better).
 * `total` = the denominator (submitted for rework, sampled for process); unused for `improve`.
 * D7: total 0 earns full points with nothingDue = true. `improve` has no denominator (the target is a fixed 3), so 0 verified = 0 points.
 */
export function points(measure: MeasureKey, good: number, total: number): PointsResult {
  const m = BY_KEY.get(measure);
  if (!m) throw new RangeError(`unknown measure ${measure}`);
  checkCount("good", good);
  if (measure === "improve") return { points: m.weight * Math.min(1, good / m.target), nothingDue: false };
  checkCount("total", total);
  if (total === 0) return { points: m.weight, nothingDue: true };
  if (measure === "rework") {
    if (good === 0) return { points: m.weight, nothingDue: false };
    return { points: m.weight * Math.min(1, (m.target * total) / good), nothingDue: false };
  }
  return { points: m.weight * Math.min(1, good / (m.target * total)), nothingDue: false };
}

/** One decimal, half up, tolerant of binary floats (69.98 → 70, 26.6667 → 26.7). */
export function round1(n: number): number {
  return Math.round((n + 1e-9) * 10) / 10;
}

/** For the UI only (one decimal). Never feed the result back into teamScore(). */
export function displayPoints(n: number): number {
  return round1(n);
}

/** R4: the six measures' points added UNROUNDED, rounded once to one decimal. */
export function teamScore(measurePoints: readonly number[]): number {
  let sum = 0;
  for (const p of measurePoints) {
    if (!Number.isFinite(p)) throw new RangeError("points must be finite numbers");
    sum += p;
  }
  return round1(sum);
}

/** R4: decided on the DISPLAYED score (raw 69.98 displays 70.0, which is not below 70). */
export function isBelow70(displayedScore: number): boolean {
  return displayedScore < MINIMUM_SCORE;
}

export type ScoreState = "stable" | "watch" | "risk" | "below";

/** Band of the displayed score: stable ≥ 90, watch 80–89.9, risk 70–79.9, below < 70. */
export function stateOf(displayedScore: number): ScoreState {
  if (displayedScore >= TARGET_SCORE) return "stable";
  if (displayedScore >= WATCH_SCORE) return "watch";
  if (displayedScore >= MINIMUM_SCORE) return "risk";
  return "below";
}

// ── Periods (R18) and the quarter life cycle (D15). Dates are Manila calendar days, "YYYY-MM-DD". ──

export type Period = {
  kind: "none" | "trial" | "quarter";
  key: string; // "2026-12-trial" | "2027-Q1" | ""
  label: string; // "Trial · December 2026" | "Q1 2027" | ""
  start: string; // first Manila day, inclusive
  end: string; // last Manila day, inclusive
  newQuarterDay: boolean; // the first Manila day of a quarter: the "since yesterday" delta is hidden, "New quarter" shown
};

const TRIAL_START = "2026-12-01";
const TRIAL_END = "2026-12-31";
const NONE: Period = { kind: "none", key: "", label: "", start: "", end: "", newQuarterDay: false };

const pad2 = (n: number) => String(n).padStart(2, "0");
const ymdOf = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
const dayNumber = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86_400_000;
const fromDayNumber = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

/** The scored period for an instant: none before Dec 1 2026 (Manila), the December trial, then calendar quarters from Jan 1 2027. */
export function periodFor(now: Date): Period {
  if (Number.isNaN(now.getTime())) throw new RangeError("periodFor needs a valid Date");
  const today = manilaDate(now.toISOString());
  if (today < TRIAL_START) return NONE;
  if (today <= TRIAL_END) {
    return { kind: "trial", key: "2026-12-trial", label: "Trial · December 2026", start: TRIAL_START, end: TRIAL_END, newQuarterDay: false };
  }
  const year = +today.slice(0, 4);
  const month = +today.slice(5, 7);
  const q = Math.floor((month - 1) / 3) + 1;
  const startMonth = (q - 1) * 3 + 1;
  const start = ymdOf(year, startMonth, 1);
  return { kind: "quarter", key: `${year}-Q${q}`, label: `Q${q} ${year}`, start, end: lastDayOfQuarter(year, q), newQuarterDay: today === start };
}

function lastDayOfQuarter(year: number, q: number): string {
  const nextStart = q === 4 ? ymdOf(year + 1, 1, 1) : ymdOf(year, q * 3 + 1, 1);
  return fromDayNumber(dayNumber(nextStart) - 1);
}

export type QuarterPhaseName = "trial" | "in_progress" | "provisional" | "final";
export type QuarterPhase = {
  phase: QuarterPhaseName;
  /** D15: last Manila day of the dispute window (5 business days after the quarter end); null for the trial and while in progress. */
  provisional_until: string | null;
  week: number; // 1-based week of the period `now` is in (the last week once it has ended)
  weeks: number; // weeks in the period (13 for a quarter)
  days_left: number; // Manila days from today to the period end (0 on the last day and after)
};

const isBusinessDay = (ymd: string, holidays: ReadonlySet<string>) => {
  const dow = new Date(dayNumber(ymd) * 86_400_000).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(ymd);
};

/** The 5th business day (Mon–Fri, `holidays` skipped) after `end`. */
export function provisionalUntil(end: string, holidays: readonly string[] = []): string {
  const skip = new Set(holidays);
  let n = dayNumber(end);
  for (let counted = 0; counted < PROVISIONAL_BUSINESS_DAYS; ) {
    n += 1;
    if (isBusinessDay(fromDayNumber(n), skip)) counted += 1;
  }
  return fromDayNumber(n);
}

/**
 * D15 life cycle: the trial month is `trial`; a quarter is `in_progress` until its last Manila day, `provisional` until 23:59:59 Manila
 * of the 5th business day after it, then `final` (exceptions approved inside the window count; still pending at the freeze = not approved).
 * `holidays` are Manila "YYYY-MM-DD" days (hr_holidays). Shared with the quarter-freeze job (529).
 */
export function quarterPhase(period: Period, now: Date, holidays: readonly string[] = []): QuarterPhase {
  if (period.kind === "none") throw new RangeError("quarterPhase needs a trial or quarter period");
  const today = manilaDate(now.toISOString());
  const startN = dayNumber(period.start);
  const endN = dayNumber(period.end);
  const weeks = Math.ceil((endN - startN + 1) / 7);
  const week = Math.min(weeks, Math.max(1, Math.floor((dayNumber(today) - startN) / 7) + 1));
  const daysLeft = Math.max(0, endN - dayNumber(today));
  if (period.kind === "trial") return { phase: "trial", provisional_until: null, week, weeks, days_left: daysLeft };
  if (today <= period.end) return { phase: "in_progress", provisional_until: null, week, weeks, days_left: daysLeft };
  const until = provisionalUntil(period.end, holidays);
  return { phase: today <= until ? "provisional" : "final", provisional_until: until, week: weeks, weeks, days_left: 0 };
}
