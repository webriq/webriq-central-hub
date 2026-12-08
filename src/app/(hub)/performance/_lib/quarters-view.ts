// Task 530 — pure view logic for /performance/quarters. No I/O. API: GET /api/performance/quarters?year= (task 529).
// The UI shows exactly what the API returns (a final quarter is its frozen snapshot); it only formats and drops trial rows (R18 guard).
import { MEASURES, MINIMUM_SCORE, TARGET_SCORE, type MeasureKey } from "@/lib/scorecard/score";

export type QuarterPhase = "in_progress" | "provisional" | "final" | "not_started" | "trial";
export type QuarterRow = {
  key: string;
  label: string;
  ends_on: string;
  phase: QuarterPhase;
  provisional_until: string | null;
  week: number | null;
  score: number | null;
  state: "stable" | "watch" | "risk" | "below" | null;
  complete?: boolean;
  frozen?: boolean;
  measures: { key: MeasureKey; weight: number; points: number | null }[];
};
export type QuartersResponse = { year: number; quarters: QuarterRow[] };

export const FIRST_YEAR = 2027;
export const WEEKS = 13;
/** 8a: shown before 2027, followed by a "see the overview" link. */
export const TRIAL_NOTE_LEAD = "December 2026 is a trial run;";
export { MINIMUM_SCORE, TARGET_SCORE };

/** R18 / 8a guard: never render the trial, whatever the API sends. */
export function visibleQuarters(rows: readonly QuarterRow[] | null | undefined): QuarterRow[] {
  return (rows ?? []).filter((r) => r.phase !== "trial" && !r.key.includes("trial"));
}

/** Before any 2027 data the page asks for 2027 (all four "Not started"). */
export const yearToShow = (todayYmd: string) => Math.max(FIRST_YEAR, +todayYmd.slice(0, 4));
export const isBeforeQuarters = (todayYmd: string) => todayYmd < `${FIRST_YEAR}-01-01`;
/** Years the selector offers: 2027 to the current one. */
export function yearOptions(todayYmd: string): number[] {
  const last = yearToShow(todayYmd);
  return Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => last - i);
}

/** "Wed, Mar 31" for a Manila calendar day (no time-zone shift: the date is formatted as UTC). */
export function dayText(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

export const endsText = (r: Pick<QuarterRow, "ends_on">) => `Ends ${dayText(r.ends_on)}`;

/** Bar height in whole percent of the 0–100 axis; null = no bar (not started, or no score yet). */
export function barPercent(r: Pick<QuarterRow, "phase" | "score">): number | null {
  if (r.phase === "not_started" || r.score === null || !Number.isFinite(r.score)) return null;
  return Math.round(Math.min(100, Math.max(0, r.score)));
}

export type Chip = { label: string; tone: "info" | "warn" | "neutral" | "muted"; clock: boolean };

export function chipFor(r: QuarterRow): Chip {
  switch (r.phase) {
    case "in_progress":
      return { label: `In progress · week ${r.week ?? 1} of ${WEEKS}`, tone: "info", clock: false };
    case "provisional":
      return { label: r.provisional_until ? `Provisional until ${dayText(r.provisional_until)}` : "Provisional", tone: "warn", clock: true };
    case "final":
      return { label: "Final", tone: "neutral", clock: false };
    default:
      return { label: "Not started", tone: "muted", clock: false };
  }
}

/** D15 help line under the state chip. */
export function helpLine(r: QuarterRow): string | null {
  if (r.phase === "provisional" && r.provisional_until) return `Exceptions approved by ${dayText(r.provisional_until)} still count.`;
  if (r.phase === "final" && r.provisional_until) return `Exceptions still pending at ${dayText(r.provisional_until)} were counted as not approved.`;
  if (r.phase === "final" && r.score === null) return "The quarter's final numbers haven't been saved yet.";
  return null;
}

/** "93.6" (final / provisional), "93.6 to date" (in progress), "—" (none). */
export function scoreCell(r: Pick<QuarterRow, "phase" | "score">): string {
  if (r.score === null || r.phase === "not_started") return "—";
  return r.phase === "in_progress" ? `${r.score.toFixed(1)} to date` : r.score.toFixed(1);
}

export type MeasureCell = { key: MeasureKey; label: string; weight: number; text: string };

/** The six measures in the fixed order, "26.7" of the weight, or "—". */
export function measureCells(r: Pick<QuarterRow, "measures" | "phase">): MeasureCell[] {
  const byKey = new Map(r.measures.map((m) => [m.key, m]));
  return MEASURES.map((m) => {
    const got = r.phase === "not_started" ? undefined : byKey.get(m.key);
    const pts = got?.points;
    return { key: m.key, label: m.label, weight: m.weight, text: typeof pts === "number" && Number.isFinite(pts) ? pts.toFixed(1) : "—" };
  });
}

const PHASE_WORD: Record<QuarterPhase, string> = { in_progress: "in progress", provisional: "provisional", final: "final", not_started: "not started", trial: "trial" };

/** The chart's text alternative. */
export function chartSummary(rows: readonly QuarterRow[]): string {
  const parts = rows.map((r) => {
    const pct = barPercent(r);
    return pct === null ? `${r.label}: ${PHASE_WORD[r.phase]}` : `${r.label}: ${r.score!.toFixed(1)}, ${PHASE_WORD[r.phase]}`;
  });
  return `Team score by quarter on a 0 to 100 scale, minimum ${MINIMUM_SCORE}, target ${TARGET_SCORE}. ${parts.join("; ")}.`;
}

/** Bar colour by the score band (same bands as the overview), with the provisional style decided separately. */
export const BAR_TONE: Record<NonNullable<QuarterRow["state"]>, string> = {
  stable: "bg-[#2FB36B]",
  watch: "bg-[#E0A000]",
  risk: "bg-[#D93A2B]", // no orange on these pages (AC 5): risk and below share the red
  below: "bg-[#D93A2B]",
};
