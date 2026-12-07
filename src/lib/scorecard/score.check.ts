// Task 518 — checks for src/lib/scorecard/score.ts against QA's fixtures (task 516).   npx tsx src/lib/scorecard/score.check.ts
import {
  BELOW_70_FIXTURES, PERIOD_FIXTURES, POINTS_FIXTURES, QUARTER_PHASE_FIXTURES, TOTAL_FIXTURES, type MeasureKey,
} from "../../../_docs/testing/516-score-fixtures";
import { MEASURES, displayPoints, isBelow70, periodFor, points, provisionalUntil, quarterPhase, stateOf, teamScore } from "./score";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
function throws(name: string, fn: () => unknown) {
  try { fn(); failed++; console.error(`FAIL ${name}: did not throw`); } catch { console.log(`ok   ${name}`); }
}

eq("weights add up to 100 and use the 516 measure keys", [MEASURES.reduce((a, m) => a + m.weight, 0), MEASURES.map((m) => m.key)], [100, ["ontime", "sla", "firstpass", "rework", "process", "improve"]]);

// Per-measure points: compared after displayPoints (the deck shows one decimal); D7 rows also assert the nothingDue flag.
for (const f of POINTS_FIXTURES) {
  const r = points(f.measure, f.good, f.total);
  eq(`points ${f.id}`, displayPoints(r.points), f.points);
  if (f.id.startsWith("d7-")) eq(`nothingDue ${f.id}`, r.nothingDue, true);
  if (f.id === "improve-zero-is-zero") eq("improve 0 verified is NOT 'nothing due'", r.nothingDue, false);
}
eq("rework: zero reworked with work delivered is full points, not nothing due", points("rework", 0, 40), { points: 10, nothingDue: false });
eq("a measure with something to count is never nothingDue", points("ontime", 16, 20).nothingDue, false);
eq("over target is capped at the weight", points("sla", 100, 100).points, 20);
throws("negative counts are refused", () => points("ontime", -1, 5));
throws("NaN counts are refused", () => points("sla", NaN, 5));
throws("unknown measure is refused", () => points("bogus" as MeasureKey, 1, 1));

// The deck's own figures, spelled out.
eq("deck: 16 of 20 on time = 26.7", displayPoints(points("ontime", 16, 20).points), 26.7);
eq("deck: 17 of 20 = 28.3", displayPoints(points("ontime", 17, 20).points), 28.3);
eq("deck: 15 of 20 = 25", displayPoints(points("ontime", 15, 20).points), 25);
eq("deck: rework 5 / 6 / 8 of 40 = 8 / 6.7 / 5", [5, 6, 8].map((n) => displayPoints(points("rework", n, 40).points)), [8, 6.7, 5]);
// Deck total 93.7: the deck's first-pass 'just short' is 19, so the six points are 26.67, 20, 19, 8, 10, 10 (unrounded sum 93.67).
eq("deck: 93.7", teamScore([points("ontime", 16, 20).points, 20, 19, 8, 10, 10]), 93.7);

// Team totals compare exactly (R4: sum unrounded, round once).
for (const f of TOTAL_FIXTURES) {
  const p = f.points;
  const score = teamScore([p.ontime, p.sla, p.firstpass, p.rework, p.process, p.improve]);
  eq(`total ${f.id}`, score, f.score);
  eq(`below70 of total ${f.id}`, isBelow70(score), f.below70);
}
eq("R4: summing the displayed points would wrongly give 94.5", [26.7, 20, 18.9, 10, 8.9, 10].reduce((a, b) => a + b, 0).toFixed(1), "94.5");
eq("R4: the unrounded sum gives 94.4", teamScore([80 / 3, 20, 170 / 9, 10, 80 / 9, 10]), 94.4);
for (const f of BELOW_70_FIXTURES) eq(`below70 ${f.id}`, isBelow70(f.score), f.below70);
eq("R4: 69.98 raw shows 70 and is not below 70", [teamScore([20, 15, 14.98, 5, 5, 10]), isBelow70(teamScore([20, 15, 14.98, 5, 5, 10]))], [70, false]);
eq("R4: 69.94 raw shows 69.9 and is below 70", [teamScore([20, 15, 14.94, 5, 5, 10]), isBelow70(teamScore([20, 15, 14.94, 5, 5, 10]))], [69.9, true]);
eq("teamScore of nothing is 0", teamScore([]), 0);
throws("teamScore refuses NaN", () => teamScore([1, NaN]));

// Bands on the displayed score.
for (const [s, want] of [[100, "stable"], [93.7, "stable"], [90, "stable"], [89.9, "watch"], [80, "watch"], [79.9, "risk"], [70, "risk"], [69.9, "below"], [0, "below"]] as const) eq(`stateOf ${s}`, stateOf(s), want);

// periodFor at the Orchestrator's boundaries (Manila, UTC+8).
const kindAt = (iso: string) => { const p = periodFor(new Date(iso)); return p.kind === "quarter" ? p.key : p.kind; };
eq("2026-11-30T15:59Z -> none", kindAt("2026-11-30T15:59:00Z"), "none");
eq("2026-12-31T15:55Z -> trial", kindAt("2026-12-31T15:55:00Z"), "trial");
eq("2026-12-31T16:05Z -> 2027-Q1", kindAt("2026-12-31T16:05:00Z"), "2027-Q1");
eq("2027-03-31T15:59Z -> 2027-Q1", kindAt("2027-03-31T15:59:00Z"), "2027-Q1");
eq("2027-03-31T16:00Z -> 2027-Q2", kindAt("2027-03-31T16:00:00Z"), "2027-Q2");
eq("trial key", periodFor(new Date("2026-12-15T03:00:00Z")).key, "2026-12-trial");
eq("Q4 is a real quarter later in the year (never Q4 2026)", periodFor(new Date("2027-11-15T03:00:00Z")), { kind: "quarter", key: "2027-Q4", label: "Q4 2027", start: "2027-10-01", end: "2027-12-31", newQuarterDay: false });
eq("a year later: Q1 2028 starts on Manila Jan 1", periodFor(new Date("2027-12-31T16:00:00Z")).key, "2028-Q1");
throws("periodFor refuses an invalid date", () => periodFor(new Date("nope")));
for (const f of PERIOD_FIXTURES) {
  const p = periodFor(new Date(f.now));
  eq(`period ${f.id}`, { kind: p.kind, label: p.label, start: p.start, end: p.end, newQuarterDay: p.newQuarterDay }, { kind: f.kind, label: f.label, start: f.start, end: f.end, newQuarterDay: f.newQuarterDay });
}

// quarterPhase against QA's fixtures. The fixtures name periods as strings; 518's keys are "2026-12-trial" / "2027-Q1".
const periodAt: Record<string, Date> = { "trial-2026-12": new Date("2026-12-15T03:00:00Z"), "2027-Q1": new Date("2027-02-10T03:00:00Z") };
for (const f of QUARTER_PHASE_FIXTURES) {
  const r = quarterPhase(periodFor(periodAt[f.period]), new Date(f.now), f.holidays);
  eq(`quarterPhase ${f.id}`, r.phase, f.phase);
  if (f.provisionalUntil) eq(`provisional_until ${f.id}`, r.provisional_until, f.provisionalUntil);
}
eq("provisionalUntil skips weekends: Q1 2027 ends Wed Mar 31 -> Wed Apr 7", provisionalUntil("2027-03-31"), "2027-04-07");
eq("provisionalUntil skips holidays: Apr 1-2 off -> Fri Apr 9", provisionalUntil("2027-03-31", ["2027-04-01", "2027-04-02"]), "2027-04-09");
eq("a holiday on a weekend changes nothing", provisionalUntil("2027-03-31", ["2027-04-03"]), "2027-04-07");

// The 521 readout (prototype: Q1 on Feb 8 = week 6 of 13, 51 days left).
const feb8 = quarterPhase(periodFor(new Date("2027-02-07T16:00:00Z")), new Date("2027-02-07T16:00:00Z"));
eq("Feb 8 (Manila): week 6 of 13, 51 days left, in progress", [feb8.phase, feb8.week, feb8.weeks, feb8.days_left], ["in_progress", 6, 13, 51]);
const jan1 = quarterPhase(periodFor(new Date("2026-12-31T16:05:00Z")), new Date("2026-12-31T16:05:00Z"));
eq("Jan 1 (Manila): week 1 of 13, 89 days left", [jan1.week, jan1.weeks, jan1.days_left], [1, 13, 89]);
const last = quarterPhase(periodFor(new Date("2027-03-31T15:59:00Z")), new Date("2027-03-31T15:59:00Z"));
eq("last Manila day: week 13, 0 days left, still in progress", [last.phase, last.week, last.days_left], ["in_progress", 13, 0]);
const afterEnd = quarterPhase(periodFor(new Date("2027-03-31T15:59:00Z")), new Date("2027-04-02T03:00:00Z"));
eq("after the end (provisional): last week, 0 days left, window date given", [afterEnd.phase, afterEnd.week, afterEnd.days_left, afterEnd.provisional_until], ["provisional", 13, 0, "2027-04-07"]);
const trial = quarterPhase(periodFor(new Date("2026-12-15T03:00:00Z")), new Date("2026-12-15T03:00:00Z"));
eq("trial: no provisional date, 5 weeks, 16 days left on Dec 15", [trial.phase, trial.provisional_until, trial.weeks, trial.days_left], ["trial", null, 5, 16]);
throws("quarterPhase refuses the 'none' period", () => quarterPhase(periodFor(new Date("2026-11-01T00:00:00Z")), new Date()));

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("518 score checks OK");
