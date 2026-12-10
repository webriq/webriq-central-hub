// Task 521 — pure view logic for the Team Performance overview (no React, run by overview-view.check.ts).
// Shapes mirror GET /api/performance/overview (task 519, with 529's delta).

export type ScoreStateKey = "stable" | "watch" | "risk" | "below";
export type PhaseName = "trial" | "in_progress" | "provisional" | "final";

export type OverviewMeasure = {
  key: string; name: string; weight: number; points: number | null; numerator: number | null; denominator: number | null;
  target: number; nothing_due: boolean; unavailable: boolean; reason?: string;
};
export type AttentionRow = {
  level: string | null; kind?: string; type: string; id: string; display_id: string | null; title: string; project: string | null; due: string | null; href: string | null;
};
export type Decisions = {
  exceptions_pending: number | null; exceptions_awaiting_reason: number | null; exceptions_late: number | null; outcomes_missing: number | null; outcomes_missing_week?: number | null;
  spot_check: { month: string; reviewed: number; total: number; due_on: string } | "none" | null;
  improvements: { verified: number; live: number } | null;
  /** Task 612 — left out because their project doesn't count this period. */
  exceptions_outside?: number | null; outcomes_outside?: number | null;
};
export type OverviewData = {
  computed_at: string;
  quarter: { key: string; label: string; ends_on: string; new_day: boolean; week: number; weeks: number; days_left: number; phase: PhaseName; provisional_until: string | null } | null;
  score: number | null; state: ScoreStateKey | null; below_minimum?: boolean | null; complete: boolean; delta: number | null;
  measures: OverviewMeasure[]; attention: AttentionRow[]; attention_total?: number; attention_by_kind?: Record<string, number>; hidden_count: number; decisions: Decisions | null;
  /** Task 578 — for the picker: today (Manila), today's period, and the quarters that are frozen (the only past ones it lists). */
  today?: string; current?: { key: string; label: string } | null; frozen_quarters?: string[];
};

/** Task 578 — true when the page shows a frozen past quarter rather than today's period. */
export function isPastView(d: Pick<OverviewData, "quarter" | "current"> | null): boolean {
  return !!d?.quarter && !!d.current && d.quarter.key !== d.current.key;
}

/** Task 578 — the line under the title: the live period as before, or a frozen quarter's "final score, frozen on …". */
export function overviewSubtitle(d: Pick<OverviewData, "quarter" | "current" | "computed_at"> | null): string {
  const q = d?.quarter ?? null;
  if (d && q && isPastView(d)) return `${q.label} · final score, frozen on ${fmtDay(new Date(Date.parse(d.computed_at) + 8 * 3_600_000).toISOString().slice(0, 10))} · tracks the team, never individuals · `;
  return `${q ? `${q.label} · week ${q.week} of ${q.weeks} · ` : ""}live, recalculates every 5 minutes · tracks the team, never individuals · `;
}

/** Task 578 — the Needs attention card on a frozen quarter: item lists aren't kept, so it points at today's period. */
export function pastAttentionText(current: { label: string } | null | undefined): string {
  return `A final quarter keeps its numbers only, not its items or decisions.${current ? ` Switch to ${current.label} to see what needs attention now.` : ""}`;
}
/** Task 581 (578 item 6) — the Needs attention list: escalated rows first (risk level, in the escalations API's order, highest first), then
 *  the overview's own rows (holds with no reason, unconfirmed kickoffs, R8 flags) that aren't already listed, capped at `max`. */
export const ATTENTION_SHOWN = 20;
export function mergeAttention(
  esc: readonly AttentionRow[], escTotal: number, own: readonly AttentionRow[], ownTotal: number, max = ATTENTION_SHOWN,
  ownByKind: Readonly<Record<string, number>> = {},
): { rows: AttentionRow[]; total: number; escalations: number; others: number; othersByKind: Record<string, number> } {
  const seen = new Set(esc.map((r) => `${r.type}:${r.id}`));
  const rest = own.filter((r) => !seen.has(`${r.type}:${r.id}`));
  const escalations = Math.max(escTotal, esc.length);
  const others = ownTotal - (own.length - rest.length);
  // Task 587: per-kind counts of the non-escalation rows, less the rows already listed as escalations.
  const othersByKind: Record<string, number> = { ...ownByKind };
  for (const r of own) if (!rest.includes(r) && r.kind && othersByKind[r.kind]) othersByKind[r.kind]--;
  return { rows: [...esc, ...rest].slice(0, max), total: escalations + others, escalations, others, othersByKind };
}

/** Task 587 — short labels for the overview's own (non-escalation) attention rows, in the overview route's order. */
export const ATTENTION_KIND_LABEL: Record<string, string> = {
  hold_without_reason: "hold without a reason", kickoff_unconfirmed: "kickoff not confirmed", r8_flag: "no due date",
};
const n0 = (v: number) => v.toLocaleString("en-US");

/**
 * Task 587 — the Needs attention footer. The card lists escalations first, then the other rows; the footer counts each group on its own line
 * so the non-escalation rows are never called escalations. `shown` = rows on the card. Empty when every row is shown.
 */
export function attentionFooter(shown: number, escalations: number, others: number, byKind: Readonly<Record<string, number>> = {}): string[] {
  const shownEsc = Math.min(shown, escalations);
  const shownOthers = Math.min(shown - shownEsc, others);
  const lines: string[] = [];
  if (shownEsc < escalations) lines.push(`Showing ${n0(shownEsc)} of ${n0(escalations)} ${escalations === 1 ? "escalation" : "escalations"}`);
  if (shownOthers < others) {
    const kinds = Object.keys(ATTENTION_KIND_LABEL).filter((k) => (byKind[k] ?? 0) > 0).map((k) => `${ATTENTION_KIND_LABEL[k]}: ${n0(byKind[k])}`).join(" · ");
    const noun = `${escalations > 0 ? "other " : ""}${others === 1 ? "item" : "items"}`;
    lines.push(`${shownOthers > 0 ? `Showing ${n0(shownOthers)} of ` : ""}${n0(others)} ${noun}${kinds ? ` (${kinds})` : ""}`);
  }
  return lines;
}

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

/** R-peak height as a fraction of the plotted axis span (60 at the bottom, 100 at the top): the score's position on that axis, but never under 15%,
 *  so a score below 60 still draws visible beats instead of a flat line. The prototype's axis is 60–100 (task 579, confirmed). */
export const MIN_PEAK = 0.15;
export function peakFraction(score: number): number {
  return Math.max(MIN_PEAK, (Math.min(100, Math.max(60, score)) - 60) / 40);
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
  if (q.phase === "final") return `${q.label} · final score`; // task 578: a frozen quarter picked in the dropdown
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

export const SHORT_NAME: Record<string, string> = { ontime: "On-time", sla: "SLA", firstpass: "First pass", rework: "Rework", process: "Process", improve: "Improvements" };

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
  if (m.key === "improve") return `${m.target} verified a quarter`;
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

export type DecisionTarget = "exceptions" | "outcomes" | "spot-checks" | "improvements";
export type DecisionRow = {
  key: "exceptions" | "outcomes" | "spot_check" | "improvements";
  /** The count badge on the left ("3", "4 of 10"); null when the number isn't available. */
  badge: string | null;
  tone: "ok" | "warn" | "neutral";
  label: string;
  /** The grey note on the right. */
  note: string | null;
  unavailable: boolean;
  target: DecisionTarget;
};

export const IMPROVEMENTS_GOAL = 3;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;
/** "Feb 12" from YYYY-MM-DD. */
export const fmtShort = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The four "Waiting on a decision" rows: a badge, a label, a grey note. A count that is null (its migration is missing) is "not available yet", never 0. */
export function decisionRows(d: Decisions | null, phase: PhaseName | null = null): DecisionRow[] {
  const na = (key: DecisionRow["key"], label: string, target: DecisionTarget): DecisionRow => ({ key, badge: null, tone: "neutral", label, note: null, unavailable: true, target });
  const rows: DecisionRow[] = [];
  if (!d || d.exceptions_pending === null) rows.push(na("exceptions", "Deadline changes to approve", "exceptions"));
  else {
    const bits: string[] = [];
    if (d.exceptions_late) bits.push(`${d.exceptions_late} logged after deadline`);
    if (d.exceptions_awaiting_reason) bits.push(`${d.exceptions_awaiting_reason} need a reason first`);
    rows.push({ key: "exceptions", badge: String(d.exceptions_pending), tone: d.exceptions_pending > 0 ? "warn" : "ok", label: "Deadline changes to approve", note: bits.join(" · ") || null, unavailable: false, target: "exceptions" });
  }
  if (!d || d.outcomes_missing === null) rows.push(na("outcomes", "Client outcomes not recorded", "outcomes"));
  else {
    const w = d.outcomes_missing_week;
    rows.push({ key: "outcomes", badge: String(d.outcomes_missing), tone: d.outcomes_missing > 0 ? "warn" : "ok", label: "Client outcomes not recorded", note: w ? `${w} left client approval this week` : null, unavailable: false, target: "outcomes" });
  }
  if (!d || d.spot_check === null) rows.push(na("spot_check", "Monthly spot-check", "spot-checks"));
  else if (d.spot_check === "none") rows.push({ key: "spot_check", badge: null, tone: "neutral", label: "Monthly spot-check", note: "No sample drawn yet", unavailable: false, target: "spot-checks" });
  else {
    const sc = d.spot_check;
    rows.push({ key: "spot_check", badge: `${sc.reviewed} of ${sc.total}`, tone: sc.total > 0 && sc.reviewed === sc.total ? "ok" : "neutral", label: `${monthName(sc.month)} spot-check reviewed`, note: `due ${fmtShort(sc.due_on)}`, unavailable: false, target: "spot-checks" });
  }
  const label = phase === "trial" ? "Improvements verified this month" : "Improvements verified this quarter";
  if (!d || d.improvements === null) rows.push(na("improvements", label, "improvements"));
  else rows.push({ key: "improvements", badge: `${d.improvements.verified} of ${IMPROVEMENTS_GOAL}`, tone: d.improvements.verified >= IMPROVEMENTS_GOAL ? "ok" : "neutral", label, note: d.improvements.live ? `${d.improvements.live} live, not yet verified` : null, unavailable: false, target: "improvements" });
  return rows;
}

/** Neutral reason pill for an attention row that has no escalation level (the overview's own list). */
export const KIND_PILL: Record<string, string> = { r8_flag: "No due date", kickoff_unconfirmed: "Kickoff unconfirmed", hold_without_reason: "On hold, no reason" };
export function attentionPill(r: Pick<AttentionRow, "level" | "kind">): { text: string; level: string | null } | null {
  if (r.level) return { text: LEVEL_WORD[r.level] ?? r.level, level: r.level };
  return r.kind && KIND_PILL[r.kind] ? { text: KIND_PILL[r.kind], level: null } : null;
}

export const LEVEL_WORD: Record<string, string> = { critical: "Critical", overdue: "Overdue", high_risk: "High risk", stale: "Stale", all_hands: "All hands" };

/** The accessible label of the monitor canvas; it changes only when the data does. */
export function monitorLabel(d: OverviewData | null, mode: MonitorMode): string {
  if (!d || mode === "loading") return "Team vital signs: reading the score";
  if (mode === "nodata") return "Team vital signs: no score yet";
  const at = fmtClock(d.computed_at);
  if (d.quarter?.phase === "final") return `${d.quarter.label} final team score ${scoreText(d.score)}${d.state ? `, ${STATE_WORD[d.state]}` : ", partial score"}`; // task 578
  if (mode === "stale") return `Team score not updated since ${at}`;
  const dv = deltaView(d);
  const state = d.state ? `, ${STATE_WORD[d.state]}` : ", partial score";
  return `Team score today ${scoreText(d.score)}${state}${dv ? `, ${dv.text.toLowerCase()}` : ""}, updated ${at}`;
}

// ── status bar (579): the prototype's segmented "Stable · Watch · At risk · Below 70", as a read-only indicator ──
export const STATUS_BAR: { key: ScoreStateKey; label: string }[] = [
  { key: "stable", label: "Stable" }, { key: "watch", label: "Watch" }, { key: "risk", label: "At risk" }, { key: "below", label: "Below 70" },
];
/** Which segment is lit: the API's state (the prototype's band() of the real score); none while the score is partial (state null). */
export const statusBarActive = (state: ScoreStateKey | null | undefined): ScoreStateKey | null => state ?? null;
export const statusBarLabel = (state: ScoreStateKey | null | undefined): string => (state ? `Score band: ${STATE_WORD[state]}` : "Score band: not available while the score is partial");

// ── tiles inside the monitor (579) ──
/** "target 90%" | "limit 10%" | "target 3" (the prototype's .tg). */
export function tileTarget(m: OverviewMeasure): string {
  if (m.key === "improve") return `target ${m.target}`;
  const p = `${Math.round(m.target * 1000) / 10}%`;
  return m.key === "rework" ? `limit ${p}` : `target ${p}`;
}
/** The big number: a share, or for improvements "3" with an "of 3" suffix. */
export function tileValue(m: OverviewMeasure): { main: string; suffix: string | null } {
  if (m.unavailable || m.numerator === null || m.denominator === null) return { main: "—", suffix: null };
  if (m.nothing_due) return { main: "—", suffix: null };
  if (m.key === "improve") return { main: String(m.numerator), suffix: `of ${m.target}` };
  return { main: resultText(m), suffix: null };
}
/** "26.7 of 30 pts". */
export const tilePoints = (m: OverviewMeasure): string => (m.unavailable || m.points === null ? "—" : `${m.points.toFixed(1)} of ${m.weight} pts`);

// ── six-measures table (579) ──
const UNIT: Record<string, string> = { ontime: "deliveries", sla: "tickets", firstpass: "submissions", rework: "deliverables", process: "spot-checked items" };
/** "16 of 20 deliveries" / "5 of 40 deliverables reworked" / "3 verified". */
export function measureSubline(m: OverviewMeasure): string {
  if (m.unavailable || m.numerator === null || m.denominator === null) return "Not available yet";
  if (m.nothing_due) return "Nothing due";
  if (m.key === "improve") return `${m.numerator} verified`;
  return `${m.numerator} of ${m.denominator} ${UNIT[m.key] ?? "items"}${m.key === "rework" ? " reworked" : ""}`;
}
const TARGET_WORDS: Record<string, string> = {
  ontime: "on time", sla: "within SLA", firstpass: "accepted first time", process: "pass the spot-check",
};
/** "90% on time" / "Under 10% reworked" / "3 verified a quarter" (the prototype's tgtTxt; "verified" added in task 588 to match the rules page and the Guide). */
export function targetWords(m: OverviewMeasure): string {
  if (m.key === "improve") return `${m.target} verified a quarter`;
  const p = `${Math.round(m.target * 1000) / 10}%`;
  if (m.key === "rework") return `Under ${p} reworked`;
  return `${p} ${TARGET_WORDS[m.key] ?? ""}`.trim();
}

// ── quarter dropdown (579) ──
export type QuarterOption = { key: string; label: string; status: "current" | "future" | "past"; disabled: boolean };
const Q_START = ["01-01", "04-01", "07-01", "10-01"];

/** Today's period first; quarters that haven't started are listed disabled; a past quarter is listed (and selectable) only once it is frozen
 *  (task 578: it is then read from its frozen rows). With no frozen quarter the list is what it was before 578. */
export function quarterOptions(current: { key: string; label: string } | null, todayManila: string, frozen: readonly string[] = []): QuarterOption[] {
  const lastYear = Math.max(2027, Number(todayManila.slice(0, 4)));
  const out: QuarterOption[] = [];
  if (current && !/^\d{4}-Q[1-4]$/.test(current.key)) out.push({ key: current.key, label: current.label, status: "current", disabled: false }); // the trial month
  for (let y = 2027; y <= lastYear; y++) {
    for (let q = 1; q <= 4; q++) {
      const key = `${y}-Q${q}`;
      const status: QuarterOption["status"] = key === current?.key ? "current" : `${y}-${Q_START[q - 1]}` > todayManila ? "future" : "past";
      if (status === "past" && !frozen.includes(key)) continue;
      out.push({ key, label: `Q${q} ${y}`, status, disabled: status === "future" });
    }
  }
  return out;
}
