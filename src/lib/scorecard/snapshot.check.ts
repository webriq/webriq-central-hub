// Task 529 — `npx tsx src/lib/scorecard/snapshot.check.ts`. Pure checks of the snapshot plan, the D15 freeze date (QA's 516 fixtures),
// rows (O2), the "since yesterday" delta, and the improvements measure's points.
import { QUARTER_PHASE_FIXTURES } from "../../../_docs/testing/516-score-fixtures";
import { periodForKey } from "./compose";
import { points, provisionalUntil, quarterPhase } from "./score";
import { deltaOf, freezeBlockers, pastQuarterKeys, periodForDate, planRun, rowsFrom } from "./snapshot";
import type { MeasureResult } from "./measures/types";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
}
const ok = (good: number, total: number): MeasureResult => ({ good, total, items: [], attention: [] });
const at = (iso: string) => new Date(iso);

// ── A1: freeze date through QA's QUARTER_PHASE_FIXTURES (D15) ──
for (const f of QUARTER_PHASE_FIXTURES) {
  const key = f.period === "trial-2026-12" ? "2026-12-trial" : f.period;
  const p = periodForKey(key)!;
  eq(`516 fixture ${f.id}: phase`, quarterPhase(p, at(f.now), f.holidays).phase, f.phase);
  if (f.provisionalUntil) eq(`516 fixture ${f.id}: freeze date`, provisionalUntil(p.end, f.holidays), f.provisionalUntil);
}
eq("D15 Q1 2027 freezes after Wed Apr 7 (no holidays)", provisionalUntil("2027-03-31"), "2027-04-07");
eq("D15 Q1 2027 freezes after Apr 9 when Apr 1–2 are holidays", provisionalUntil("2027-03-31", ["2027-04-01", "2027-04-02"]), "2027-04-09");

// ── which day / period a run snapshots (Manila midnight boundaries) ──
eq("Jan 1 00:05 Manila snapshots Dec 31 in the trial", (() => { const d = planRun(at("2026-12-31T16:05:00Z")).day!; return [d.date, d.period.key]; })(), ["2026-12-31", "2026-12-trial"]);
eq("Jan 2 00:05 Manila snapshots Jan 1 in 2027-Q1", (() => { const d = planRun(at("2027-01-01T16:05:00Z")).day!; return [d.date, d.period.key]; })(), ["2027-01-01", "2027-Q1"]);
eq("Dec 1 00:05 Manila: Nov 30 is before the trial, no day row", planRun(at("2026-11-30T16:05:00Z")).day, null);
eq("Dec 2 00:05 Manila snapshots Dec 1 (trial day 1)", planRun(at("2026-12-01T16:05:00Z")).day?.date, "2026-12-01");
eq("Apr 1 00:05 Manila snapshots Mar 31 in Q1", (() => { const d = planRun(at("2027-03-31T16:05:00Z")).day!; return [d.date, d.period.key]; })(), ["2027-03-31", "2027-Q1"]);
eq("15:59Z on Mar 31 is still Mar 31 Manila (snapshots Mar 30)", planRun(at("2027-03-31T15:59:00Z")).day?.date, "2027-03-30");
eq("periodForDate 2027-04-01 is Q2", periodForDate("2027-04-01").key, "2027-Q2");
eq("periodForDate 2026-11-30 is none", periodForDate("2026-11-30").kind, "none");

// ── freeze plan (R18: never the trial or Q4 2026; catches up; holidays move it) ──
eq("pastQuarterKeys in Q1 2027: none", pastQuarterKeys("2027-02-10"), []);
eq("pastQuarterKeys in Q3 2027", pastQuarterKeys("2027-08-01"), ["2027-Q1", "2027-Q2"]);
eq("pastQuarterKeys in Jan 2028", pastQuarterKeys("2028-01-05"), ["2027-Q1", "2027-Q2", "2027-Q3", "2027-Q4"]);
eq("Jan 2027 run: nothing to freeze (trial / Q4 2026 never)", planRun(at("2027-01-05T16:05:00Z")).freeze, []);
eq("Apr 8 00:05 Manila: Q1 frozen (window closed 23:59 Apr 7)", planRun(at("2027-04-07T16:05:00Z")).freeze.map((p) => p.key), ["2027-Q1"]);
eq("Apr 7 00:05 Manila: Q1 provisional, not frozen", planRun(at("2027-04-06T16:05:00Z")).freeze, []);
eq("Apr 8 00:05 with Apr 1–2 holidays: not frozen yet", planRun(at("2027-04-07T16:05:00Z"), ["2027-04-01", "2027-04-02"]).freeze, []);
eq("Apr 10 00:05 with Apr 1–2 holidays: frozen", planRun(at("2027-04-09T16:05:00Z"), ["2027-04-01", "2027-04-02"]).freeze.map((p) => p.key), ["2027-Q1"]);
eq("Jul 3 2027: Q1 final, Q2 still provisional", planRun(at("2027-07-02T16:05:00Z")).freeze.map((p) => p.key), ["2027-Q1"]);
eq("Aug 2027: Q1 and Q2 final", planRun(at("2027-08-01T16:05:00Z")).freeze.map((p) => p.key), ["2027-Q1", "2027-Q2"]);

// ── rows (O2) ──
const base = { period_type: "day" as const, period: "2027-01-05", quarter: "2027-Q1" };
const partial = rowsFrom({ ontime: ok(18, 20), sla: { unavailable: true, reason: "x" } }, base);
eq("O2: unavailable measure has no row; missing measures have none", partial.map((r) => r.measure), ["ontime", "team"]);
eq("team row: unrounded sum, complete false", [partial[1].points, partial[1].complete, partial[1].good], [30, false, null]);
const full = rowsFrom({ ontime: ok(16, 20), sla: ok(19, 20), firstpass: ok(18, 20), rework: ok(2, 20), process: ok(9, 10), improve: ok(3, 3) }, base);
eq("full: 7 rows, team complete", [full.length, full[6].complete], [7, true]);
eq("full: points unrounded (ontime 16/20 = 26.666…)", full[0].points, 30 * (16 / 18));
eq("nothing due (D7) stored", rowsFrom({ sla: ok(0, 0) }, base)[0].nothing_due, true);
eq("day rows are never frozen", full.every((r) => !r.frozen), true);
eq("quarter rows are frozen", rowsFrom({ ontime: ok(1, 1) }, { period_type: "quarter", period: "2027-01-01", quarter: "2027-Q1" }).every((r) => r.frozen), true);

// ── delta ──
eq("delta: live 85.3 vs stored 84.1", deltaOf(85.3, true, { points: 84.1, complete: true }), 1.2);
eq("delta: down", deltaOf(80, true, { points: 81.25, complete: true }), -1.3);
eq("delta: stored unrounded 84.06 reads as 84.1", deltaOf(85.3, true, { points: 84.06, complete: true }), 1.2);
eq("delta: no earlier row → null", deltaOf(85, true, null), null);
eq("delta: completeness changed → null", deltaOf(85, true, { points: 60, complete: false }), null);
eq("delta: numeric string from PostgREST", deltaOf(85.3, false, { points: "84.1" as unknown as number, complete: false }), 1.2);

// ── improvements measure (O1 of 518: 0 verified = 0 points, not nothing due) ──
eq("improve 0 verified = 0 points", points("improve", 0, 3), { points: 0, nothingDue: false });
eq("improve 3 of 3 = 10", points("improve", 3, 3).points, 10);
eq("improve 5 verified caps at 10", points("improve", 5, 3).points, 10);

// ── freeze blockers: a registered measure that is unavailable defers the freeze; an unregistered one does not ──
const reg = ["ontime", "sla", "firstpass", "rework", "improve"] as const;
eq("all registered measured: no blocker (process unregistered is fine)", freezeBlockers({ ontime: ok(1, 1), sla: ok(1, 1), firstpass: ok(1, 1), rework: ok(0, 1), improve: ok(0, 3) }, reg), []);
eq("a registered measure unavailable blocks", freezeBlockers({ ontime: ok(1, 1), sla: { unavailable: true, reason: "x" }, firstpass: ok(1, 1), rework: ok(0, 1), improve: ok(0, 3) }, reg), ["sla"]);
eq("a registered measure missing from results blocks", freezeBlockers({ ontime: ok(1, 1) }, reg), ["sla", "firstpass", "rework", "improve"]);

console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
process.exit(failed ? 1 : 0);
