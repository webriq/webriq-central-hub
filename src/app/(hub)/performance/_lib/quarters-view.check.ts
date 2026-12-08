// Run: npx tsx "src/app/(hub)/performance/_lib/quarters-view.check.ts"
import assert from "node:assert/strict";
import {
  barPercent, chartSummary, chipFor, dayText, endsText, helpLine, isBeforeQuarters, measureCells, scoreCell, visibleQuarters, yearOptions, yearToShow,
  type QuarterRow,
} from "./quarters-view";
import { MEASURE_COPY } from "./measure-copy";
import { MEASURES } from "@/lib/scorecard/score";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

const q = (o: Partial<QuarterRow>): QuarterRow => ({
  key: "2027-Q1", label: "Q1 2027", ends_on: "2027-03-31", phase: "in_progress", provisional_until: null, week: 6, score: 93.6, state: "stable",
  measures: [{ key: "ontime", weight: 30, points: 26.7 }, { key: "sla", weight: 20, points: 20 }], ...o,
});

ok("trial rows never render (R18 guard)", () => {
  const rows = visibleQuarters([q({ key: "2026-12-trial", phase: "trial" }), q({}), q({ key: "2027-Q2", phase: "not_started" })]);
  assert.deepEqual(rows.map((r) => r.key), ["2027-Q1", "2027-Q2"]);
  assert.deepEqual(visibleQuarters(null), []);
});
ok("years: 2027 before Jan 1; the selector runs 2027 → current", () => {
  assert.equal(yearToShow("2026-12-08"), 2027);
  assert.equal(yearToShow("2028-05-01"), 2028);
  assert.deepEqual(yearOptions("2026-12-08"), [2027]);
  assert.deepEqual(yearOptions("2029-01-02"), [2029, 2028, 2027]);
  assert.equal(isBeforeQuarters("2026-12-31"), true);
  assert.equal(isBeforeQuarters("2027-01-01"), false);
});
ok("dates: weekday text without a time-zone shift", () => {
  assert.equal(dayText("2027-03-31"), "Wed, Mar 31");
  assert.equal(dayText("2027-04-07"), "Wed, Apr 7");
  assert.equal(endsText({ ends_on: "2027-06-30" }), "Ends Wed, Jun 30");
});
ok("bar: 0–100 honest length, none for not started or no score", () => {
  assert.equal(barPercent(q({ score: 93.6 })), 94);
  assert.equal(barPercent(q({ score: 104 })), 100);
  assert.equal(barPercent(q({ score: -3 })), 0);
  assert.equal(barPercent(q({ phase: "not_started", score: null })), null);
  assert.equal(barPercent(q({ phase: "final", score: null })), null);
});
ok("chips per phase", () => {
  assert.deepEqual(chipFor(q({ week: 6 })), { label: "In progress · week 6 of 13", tone: "info", clock: false });
  assert.deepEqual(chipFor(q({ phase: "provisional", provisional_until: "2027-04-07" })), { label: "Provisional until Wed, Apr 7", tone: "warn", clock: true });
  assert.deepEqual(chipFor(q({ phase: "final" })), { label: "Final", tone: "neutral", clock: false });
  assert.equal(chipFor(q({ phase: "not_started" })).label, "Not started");
});
ok("help lines (D15)", () => {
  assert.equal(helpLine(q({ phase: "provisional", provisional_until: "2027-04-07" })), "Exceptions approved by Wed, Apr 7 still count.");
  assert.equal(helpLine(q({ phase: "final", provisional_until: "2027-04-07" })), "Exceptions still pending at Wed, Apr 7 were counted as not approved.");
  assert.equal(helpLine(q({})), null);
  assert.equal(helpLine(q({ phase: "not_started" })), null);
});
ok("score cell: to date while in progress, frozen number when final, dash otherwise", () => {
  assert.equal(scoreCell(q({})), "93.6 to date");
  assert.equal(scoreCell(q({ phase: "final", score: 88.04 })), "88.0");
  assert.equal(scoreCell(q({ phase: "provisional", score: 91 })), "91.0");
  assert.equal(scoreCell(q({ phase: "not_started", score: null })), "—");
});
ok("measure cells: six in fixed order, missing as dash, not started all dashes", () => {
  const c = measureCells(q({}));
  assert.deepEqual(c.map((x) => x.key), MEASURES.map((m) => m.key));
  assert.equal(c[0].text, "26.7");
  assert.equal(c[1].text, "20.0");
  assert.equal(c[2].text, "—");
  assert.ok(measureCells(q({ phase: "not_started" })).every((x) => x.text === "—"));
});
ok("chart text alternative names the axis, both lines and each quarter", () => {
  const s = chartSummary([q({}), q({ key: "2027-Q2", label: "Q2 2027", phase: "not_started", score: null })]);
  assert.match(s, /0 to 100/);
  assert.match(s, /minimum 70, target 90/);
  assert.match(s, /Q1 2027: 93\.6, in progress/);
  assert.match(s, /Q2 2027: not started/);
});
ok("measure copy covers all six measures, no money text (D8)", () => {
  for (const m of MEASURES) {
    const c = MEASURE_COPY[m.key];
    assert.ok(c.counts && c.notCounted && c.example && c.howPoints && c.notCountedLabel, m.key);
    assert.doesNotMatch(Object.values(c).join(" "), /pay[o]ut|po[o]l|\u20b1|pe[s]o/i);
  }
});

console.log(`\n${n} checks passed`);
