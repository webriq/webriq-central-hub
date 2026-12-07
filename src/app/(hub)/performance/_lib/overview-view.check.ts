// Run: npx tsx "src/app/(hub)/performance/_lib/overview-view.check.ts"
import assert from "node:assert/strict";
import {
  decisionLines, deltaView, peakFraction, totalOf, isStale, monitorLabel, monitorMode, quarterEndLine, readoutLabel, resultText, tileState, barPercent, pointsText,
  type OverviewData, type OverviewMeasure,
} from "./overview-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const m = (o: Partial<OverviewMeasure>): OverviewMeasure => ({ key: "ontime", name: "On-time delivery", weight: 30, points: 26.7, numerator: 16, denominator: 20, target: 0.9, nothing_due: false, unavailable: false, ...o });
const q = (o: object) => ({ key: "2027-Q1", label: "Q1 2027", ends_on: "2027-03-31", new_day: false, week: 6, weeks: 13, days_left: 51, phase: "in_progress" as const, provisional_until: null, ...o });
const base = (o: Partial<OverviewData>): OverviewData => ({ computed_at: "2027-02-08T02:05:00Z", quarter: q({}), score: 93.6, state: "stable", complete: true, delta: 0.4, measures: [], attention: [], hidden_count: 0, decisions: null, ...o });

ok("delta up/down/none/new", () => {
  assert.equal(deltaView(base({ delta: 0.4 }))?.text, "Up 0.4 since yesterday");
  assert.equal(deltaView(base({ delta: -1.25 }))?.text, "Down 1.3 since yesterday");
  assert.equal(deltaView(base({ delta: 0 }))?.text, "No change since yesterday");
  assert.equal(deltaView(base({ delta: 0.04 }))?.text, "No change since yesterday");
  assert.equal(deltaView(base({ delta: null })), null);
  assert.equal(deltaView(base({ delta: null, quarter: q({ new_day: true }) }))?.text, "New quarter");
  assert.equal(deltaView(base({ delta: null, quarter: q({ new_day: true, phase: "trial" }) })), null);
});
ok("readout label and trial", () => {
  assert.equal(readoutLabel(q({})), "Today · Q1 2027 score to date");
  assert.equal(readoutLabel(q({ phase: "trial", label: "Trial · December 2026", key: "2026-12-trial" })), "Today · Trial · December 2026");
});
ok("quarter end line", () => {
  assert.equal(quarterEndLine(q({})), "Quarter 1 ends Wed, Mar 31 · 51 days left");
  assert.equal(quarterEndLine(q({ days_left: 1 })), "Quarter 1 ends Wed, Mar 31 · 1 day left");
  assert.equal(quarterEndLine(q({ days_left: 0 })), "Quarter 1 ends today");
  assert.equal(quarterEndLine(q({ phase: "trial", key: "2026-12-trial", ends_on: "2026-12-31", days_left: 24 })), "Trial ends Thu, Dec 31 · 24 days left");
  assert.equal(quarterEndLine(q({ phase: "provisional", provisional_until: "2027-04-07" })), "Provisional until Wed, Apr 7");
  assert.equal(quarterEndLine(q({ phase: "final" })), "Final score");
  assert.equal(quarterEndLine(null), null);
});
ok("stale: 15 minutes or a failed fetch", () => {
  const t = new Date("2027-02-08T02:05:00Z").getTime();
  assert.equal(isStale("2027-02-08T02:05:00Z", t + 15 * 60_000, false), false);
  assert.equal(isStale("2027-02-08T02:05:00Z", t + 15 * 60_000 + 1, false), true);
  assert.equal(isStale("2027-02-08T02:05:00Z", t, true), true);
  assert.equal(isStale(null, t, false), false);
});
ok("monitor mode", () => {
  assert.equal(monitorMode(null, true, false), "loading");
  assert.equal(monitorMode(null, false, true), "stale");
  assert.equal(monitorMode(base({}), false, true), "stale");
  assert.equal(monitorMode(base({ quarter: null, score: null }), false, false), "nodata");
  assert.equal(monitorMode(base({ complete: false, state: null }), false, false), "partial");
  assert.equal(monitorMode(base({}), false, false), "live");
});
ok("tile states: unavailable is never Full or Nothing due", () => {
  const u = m({ unavailable: true, points: null, numerator: null, denominator: null });
  assert.equal(tileState(u), "unavailable");
  assert.equal(barPercent(u), 0);
  assert.equal(pointsText(u), "—");
  assert.equal(resultText(u), "—");
  assert.equal(tileState(m({ nothing_due: true, points: 30, numerator: 0, denominator: 0 })), "nothing_due");
  assert.equal(tileState(m({ points: 30 })), "full");
  assert.equal(tileState(m({ points: 26.7 })), "short");
  assert.equal(tileState(m({ key: "rework", weight: 10, points: 8 })), "low");
  assert.equal(tileState(m({ key: "firstpass", weight: 20, points: 18.9 })), "short");
});
ok("result text", () => {
  assert.equal(resultText(m({ numerator: 16, denominator: 20 })), "80%");
  assert.equal(resultText(m({ key: "improve", numerator: 3, denominator: 3 })), "3");
  assert.equal(resultText(m({ nothing_due: true, numerator: 0, denominator: 0 })), "Nothing due");
});
ok("decisions: null is never zero", () => {
  const all = decisionLines(null);
  assert.ok(all.every((l) => l.unavailable));
  const d = decisionLines({ exceptions_pending: 3, exceptions_awaiting_reason: 2, exceptions_late: 1, outcomes_missing: null, spot_check: { month: "2027-02", reviewed: 4, total: 10, due_on: "2027-02-12" }, improvements: { verified: 3, live: 1 } });
  assert.equal(d[0].text, "3 deadline changes to approve");
  assert.equal(d[0].detail, "1 logged after the deadline · 2 need a reason first");
  assert.equal(d[1].unavailable, true);
  assert.equal(d[2].text, "Spot-check: 4 of 10 reviewed");
  const nul = decisionLines({ exceptions_pending: 0, exceptions_awaiting_reason: 0, exceptions_late: 0, outcomes_missing: 0, spot_check: null, improvements: null });
  assert.equal(nul[2].unavailable, true);
  assert.equal(nul[2].text, "This month's spot-check");
  assert.equal(d[3].text, "3 improvements verified this quarter");
});
ok("monitor label only carries data", () => {
  assert.equal(monitorLabel(base({}), "live"), "Team score today 93.6, Stable, up 0.4 since yesterday, updated 10:05");
  assert.equal(monitorLabel(base({}), "stale"), "Team score not updated since 10:05");
  assert.equal(monitorLabel(null, "loading"), "Team vital signs: reading the score");
});
ok("trace peak: below 60 keeps visible beats", () => {
  assert.equal(peakFraction(40), 0.15);
  assert.equal(peakFraction(0), 0.15);
  assert.equal(peakFraction(59.9), 0.15);
  assert.ok(Math.abs(peakFraction(100) - 0.76) < 1e-9);
  assert.ok(Math.abs(peakFraction(90) - 0.57) < 1e-9);
  assert.ok(peakFraction(93.6) > peakFraction(80));
});
ok("total of counts", () => {
  assert.equal(totalOf({ critical: 2, overdue: 1840, stale: 0 }), 1842);
  assert.equal(totalOf(undefined), 0);
});
console.log(`${n} groups passed`);
