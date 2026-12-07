// Task 521 — pure view logic for the Team Performance overview (no React, run by overview-view.check.ts).
// Shapes mirror GET /api/performance/overview (task 519, with 529's delta).

export type ScoreStateKey = "stable" | "watch" | "risk" | "below";
export type PhaseName = "trial" | "in_progress" | "provisional" | "final";

export type OverviewMeasure = {
  key: string; name: string; weight: number; points: number | null; numerator: number | null; denominator: number | null;
  target: number; nothing_due: boolean; unavailable: boolean; reason?: string;
};
export type AttentionRow = {
  level: string | null; type: string; id: string; display_id: string | null; title: string; project: string | null; due: string | null; href: string | null;
};
export type Decisions = {
  exceptions_pending: number | null; exceptions_awaiting_reason: number | null; exceptions_late: number | null; outcomes_missing: number | null;
  spot_check: { month: string; reviewed: number; total: number; due_on: string } | null;
  improvements: { verified: number; live: number } | null;
};
export type OverviewData = {
  computed_at: string;
  quarter: { key: string; label: string; ends_on: string; new_day: boolean; week: number; weeks: number; days_left: number; phase: PhaseName; provisional_until: string | null } | null;
  score: number | null; state: ScoreStateKey | null; below_minimum?: boolean | null; complete: boolean; delta: number | null;
  measures: OverviewMeasure[]; attention: AttentionRow[]; attention_total?: number; hidden_count: number; decisions: Decisions | null;
};
export const totalOf = (counts: unknown): number => (counts && typeof counts === "object" ? Object.values(counts as Record<string, unknown>).reduce<number>((s, v) => s + (typeof v === "number" ? v : 0), 0) : 0);


export const STALE_AFTER_MS = 15 * 60_000;
export const REFRESH_MS = 5 * 60_000;

export const STATE_WORD: Record<ScoreStateKey, string> = { stable: "Stable", watch: "Watch", risk: "At risk", below: "Below 70" };
export const STATE_HELP: Record<ScoreStateKey, string> = {
  stable: "At or above the 90 target. Keep going.",
  watch: "Under the 90 target, above the 70 minimum. A few more on-time deliveries close the gap.",
  risk: "Close to the 70 minimum. Look at the measures that are short.",
  below: "Under the 70 minimum. Start with the biggest shortfall in the table.",
};
export const TRIAL_HELP = "Practice run on December's work. It doesn't count toward any quarter.";
/** Beats per minute by state (monitor spec). */
export const BPM: Record<ScoreStateKey, number> = { stable: 66, watch: 78, risk: 92, below: 108 };

/** R-peak height as a fraction of the trace height: the score on the 60–100 axis (axis spans 76% of the height), but never under 15%, so a
 *  score below 60 still draws visible beats instead of a flat line. */
export const MIN_PEAK = 0.15;
export function peakFraction(score: number): number {
  const onAxis = (0.76 * (Math.min(100, Math.max(60, score)) - 60)) / 40;
  return Math.max(MIN_PEAK, onAxis);
}

const MANILA = "Asia/Manila";

/** "Wed, Mar 31" from YYYY-MM-DD, with no time-zone shift. */
export function fmtDay(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/** HH:MM (24h) in Manila time from the server's computed_at. */
export function fmtClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: MANILA });
}

export function readoutLabel(q: OverviewData["quarter"]): string {
  if (!q) return "Today";
  return q.phase === "trial" ? `Today · ${q.label}` : `Today · ${q.label} score to date`;
}

const daysLeft = (n: number) => (n <= 0 ? "ends today" : `${n} day${n === 1 ? "" : "s"} left`);

export function quarterEndLine(q: OverviewData["quarter"]): string | null {
  if (!q) return null;
  if (q.phase === "final") return "Final score";
  if (q.phase === "provisional") return q.provisional_until ? `Provisional until ${fmtDay(q.provisional_until)}` : "Provisional";
  const n = q.days_left;
  const tail = n <= 0 ? "today" : `${fmtDay(q.ends_on)} · ${daysLeft(n)}`;
  if (q.phase === "trial") return n <= 0 ? "Trial ends today" : `Trial ends ${tail}`;
  const num = /Q([1-4])$/.exec(q.key)?.[1];
  return `Quarter ${num ?? ""} ${n <= 0 ? "ends today" : `ends ${tail}`}`.replace("  ", " ");
}

export type DeltaView = { dir: "up" | "down" | "flat" | "new"; text: string } | null;

/** "Up 0.4 since yesterday" | "Down …" | "No change since yesterday" | "New quarter"; null when there is nothing to say (no snapshot yet, partial score). */
export function deltaView(d: Pick<OverviewData, "delta" | "quarter" | "complete">): DeltaView {
  if (d.quarter?.new_day && d.quarter.phase !== "trial") return { dir: "new", text: "New quarter" };
  if (d.delta === null || d.delta === undefined) return null;
  const n = Math.round(Math.abs(d.delta) * 10) / 10;
  if (n === 0) return { dir: "flat", text: "No change since yesterday" };
  return d.delta > 0 ? { dir: "up", text: `Up ${n.toFixed(1)} since yesterday` } : { dir: "down", text: `Down ${n.toFixed(1)} since yesterday` };
}

/** Stale = last update older than 15 minutes, or the last fetch failed. */
export function isStale(computedAt: string | null, now: number, fetchFailed: boolean): boolean {
  if (fetchFailed) return true;
  if (!computedAt) return false;
  return now - new Date(computedAt).getTime() > STALE_AFTER_MS;
}

export type MonitorMode = "loading" | "live" | "stale" | "partial" | "nodata";

export function monitorMode(d: OverviewData | null, loading: boolean, stale: boolean): MonitorMode {
  if (!d) return loading ? "loading" : "stale";
  if (stale) return "stale";
  if (!d.quarter || d.score === null) return "nodata";
  if (!d.complete) return "partial";
  return "live";
}

export type TileState = "unavailable" | "nothing_due" | "full" | "short" | "low";

/** Full = all the points; Short = above 80% of them; Low = 80% or less. Unavailable and nothing-due are never scored as Full/Short/Low. */
export function tileState(m: OverviewMeasure): TileState {
  if (m.unavailable || m.points === null) return "unavailable";
  if (m.nothing_due) return "nothing_due";
  if (m.points >= m.weight) return "full";
  return m.points / m.weight > 0.8 ? "short" : "low";
}

export const TILE_WORD: Record<TileState, string> = { unavailable: "Not available yet", nothing_due: "Nothing due", full: "Full", short: "Short", low: "Low" };

/** Points bar width in whole percent (0 when unavailable). */
export function barPercent(m: OverviewMeasure): number {
  if (m.unavailable || m.points === null || m.weight <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((m.points / m.weight) * 100)));
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/** Result text: a share ("80%"), a count for improvements ("3"), "—" when not measured, "Nothing due" for D7. */
export function resultText(m: OverviewMeasure): string {
  if (m.unavailable || m.numerator === null || m.denominator === null) return "—";
  if (m.nothing_due) return "Nothing due";
  if (m.key === "improve") return String(m.numerator);
  return pct(m.numerator / m.denominator);
}

export function targetText(m: OverviewMeasure): string {
  if (m.key === "improve") return `${m.target} a quarter`;
  if (m.key === "rework") return `under ${pct(m.target)}`;
  return pct(m.target);
}

export function pointsText(m: OverviewMeasure): string {
  return m.unavailable || m.points === null ? "—" : `${m.points.toFixed(1)} of ${m.weight}`;
}

export function measuredCount(ms: OverviewMeasure[]): number {
  return ms.filter((m) => !m.unavailable).length;
}

/** The score as shown: one decimal. */
export const scoreText = (s: number | null) => (s === null ? "—" : s.toFixed(1));

export type DecisionLine = { key: "exceptions" | "outcomes" | "spot_check" | "improvements"; text: string; detail: string | null; unavailable: boolean; target: "exceptions" | "outcomes" | "spot-checks" | "improvements" };

export function decisionLines(d: Decisions | null): DecisionLine[] {
  const na = (key: DecisionLine["key"], text: string, target: DecisionLine["target"]): DecisionLine => ({ key, text, detail: null, unavailable: true, target });
  if (!d) return [na("exceptions", "Deadline changes to approve", "exceptions"), na("outcomes", "Client outcomes not recorded", "outcomes"), na("spot_check", "This month's spot-check", "spot-checks"), na("improvements", "Improvements verified this quarter", "improvements")];
  const lines: DecisionLine[] = [];
  if (d.exceptions_pending === null) lines.push(na("exceptions", "Deadline changes to approve", "exceptions"));
  else {
    const bits: string[] = [];
    if (d.exceptions_late) bits.push(`${d.exceptions_late} logged after the deadline`);
    if (d.exceptions_awaiting_reason) bits.push(`${d.exceptions_awaiting_reason} need a reason first`);
    lines.push({ key: "exceptions", text: `${d.exceptions_pending} deadline change${d.exceptions_pending === 1 ? "" : "s"} to approve`, detail: bits.join(" · ") || null, unavailable: false, target: "exceptions" });
  }
  lines.push(d.outcomes_missing === null ? na("outcomes", "Client outcomes not recorded", "outcomes")
    : { key: "outcomes", text: `${d.outcomes_missing} client outcome${d.outcomes_missing === 1 ? "" : "s"} not recorded`, detail: null, unavailable: false, target: "outcomes" });
  lines.push(d.spot_check === null ? na("spot_check", "This month's spot-check", "spot-checks")
    : { key: "spot_check", text: `Spot-check: ${d.spot_check.reviewed} of ${d.spot_check.total} reviewed`, detail: `Due ${fmtDay(d.spot_check.due_on)}`, unavailable: false, target: "spot-checks" });
  lines.push(d.improvements === null ? na("improvements", "Improvements verified this quarter", "improvements")
    : { key: "improvements", text: `${d.improvements.verified} improvement${d.improvements.verified === 1 ? "" : "s"} verified this quarter`, detail: d.improvements.live ? `${d.improvements.live} live, not yet verified` : null, unavailable: false, target: "improvements" });
  return lines;
}

export const LEVEL_WORD: Record<string, string> = { critical: "Critical", overdue: "Overdue", high_risk: "High risk", stale: "Stale", all_hands: "All hands" };

/** The accessible label of the monitor canvas; it changes only when the data does. */
export function monitorLabel(d: OverviewData | null, mode: MonitorMode): string {
  if (!d || mode === "loading") return "Team vital signs: reading the score";
  if (mode === "nodata") return "Team vital signs: no score yet";
  const at = fmtClock(d.computed_at);
  if (mode === "stale") return `Team score not updated since ${at}`;
  const dv = deltaView(d);
  const state = d.state ? `, ${STATE_WORD[d.state]}` : ", partial score";
  return `Team score today ${scoreText(d.score)}${state}${dv ? `, ${dv.text.toLowerCase()}` : ""}, updated ${at}`;
}
