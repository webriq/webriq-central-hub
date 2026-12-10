// Run: npx tsx "src/app/(hub)/performance/_lib/overview-view.check.ts"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planOverviewQuarter } from "../../../../lib/scorecard/quarter-pick";
import {
  mergeAttention, attentionFooter, ATTENTION_SHOWN, decisionRows, attentionPill, quarterOptions, statusBarActive, statusBarLabel, tileTarget, tileValue, tilePoints, measureSubline, targetWords, isPastView, overviewSubtitle, pastAttentionText, deltaView, peakFraction, totalOf, isStale, monitorLabel, monitorMode, quarterEndLine, readoutLabel, resultText, tileState, barPercent, pointsText,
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
  assert.ok(decisionRows(null).every((r) => r.unavailable && r.badge === null));
  const d = decisionRows({ exceptions_pending: 3, exceptions_awaiting_reason: 2, exceptions_late: 1, outcomes_missing: 5, outcomes_missing_week: 2, spot_check: { month: "2027-02", reviewed: 4, total: 10, due_on: "2027-02-12" }, improvements: { verified: 3, live: 1 } }, "in_progress");
  assert.equal(d[0].badge, "3");
  assert.equal(d[0].note, "1 logged after deadline · 2 need a reason first");
  assert.equal(d[1].badge, "5");
  assert.equal(d[1].note, "2 left client approval this week");
  assert.equal(d[2].badge, "4 of 10");
  assert.equal(d[2].label, "February spot-check reviewed");
  assert.equal(d[2].note, "due Feb 12");
  assert.equal(d[3].badge, "3 of 3");
  assert.equal(d[3].note, "1 live, not yet verified");
  const nul = decisionRows({ exceptions_pending: 0, exceptions_awaiting_reason: 0, exceptions_late: 0, outcomes_missing: null, spot_check: null, improvements: null });
  assert.equal(nul[0].badge, "0");
  assert.equal(nul[1].unavailable, true);
  assert.equal(nul[2].unavailable, true);
  assert.equal(nul[3].unavailable, true);
  const none = decisionRows({ exceptions_pending: 0, exceptions_awaiting_reason: 0, exceptions_late: 0, outcomes_missing: 0, spot_check: "none", improvements: { verified: 0, live: 0 } }, "trial");
  assert.equal(none[2].unavailable, false);
  assert.equal(none[2].note, "No sample drawn yet");
  assert.equal(none[3].label, "Improvements verified this month");
});
ok("attention pill: level or reason", () => {
  assert.deepEqual(attentionPill({ level: "overdue" }), { text: "Overdue", level: "overdue" });
  assert.deepEqual(attentionPill({ level: null, kind: "r8_flag" }), { text: "No due date", level: null });
  assert.equal(attentionPill({ level: null }), null);
});
ok("status bar is read-only and follows the state", () => {
  assert.equal(statusBarActive("watch"), "watch");
  assert.equal(statusBarActive(null), null);
  assert.equal(statusBarLabel("stable"), "Score band: Stable");
  assert.ok(statusBarLabel(null).includes("partial"));
});
ok("tiles and table wording", () => {
  const t = m({ numerator: 16, denominator: 20, points: 26.7, weight: 30, target: 0.9 });
  assert.equal(tileTarget(t), "target 90%");
  assert.equal(tileTarget(m({ key: "rework", target: 0.1 })), "limit 10%");
  assert.equal(tileTarget(m({ key: "improve", target: 3 })), "target 3");
  assert.deepEqual(tileValue(t), { main: "80%", suffix: null });
  assert.deepEqual(tileValue(m({ key: "improve", numerator: 3, denominator: 3, target: 3 })), { main: "3", suffix: "of 3" });
  assert.equal(tilePoints(t), "26.7 of 30 pts");
  assert.equal(measureSubline(t), "16 of 20 deliveries");
  assert.equal(targetWords(t), "90% on time");
  assert.equal(targetWords(m({ key: "rework", target: 0.1 })), "Under 10% reworked");
  assert.equal(targetWords(m({ key: "improve", target: 3 })), "3 verified a quarter"); // task 588: matches the rules page and the Guide
});
ok("quarter options", () => {
  const trial = quarterOptions({ key: "2026-12", label: "December 2026 (trial)" }, "2026-12-08");
  assert.equal(trial[0].status, "current");
  assert.equal(trial[0].disabled, false);
  assert.ok(trial.slice(1).every((o) => o.status === "future" && o.disabled));
  // Task 578: a past quarter is listed only once it is frozen.
  const mid = quarterOptions({ key: "2027-Q2", label: "Q2 2027" }, "2027-05-01");
  assert.deepEqual(mid.map((o) => o.status), ["current", "future", "future"], "Q1 not frozen yet (provisional window or freeze pending): not listed");
  assert.equal(mid[0].disabled, false);
  const frozen = quarterOptions({ key: "2027-Q2", label: "Q2 2027" }, "2027-05-01", ["2027-Q1"]);
  assert.deepEqual(frozen.map((o) => [o.key, o.status, o.disabled]), [["2027-Q1", "past", false], ["2027-Q2", "current", false], ["2027-Q3", "future", true], ["2027-Q4", "future", true]]);
});
ok("task 578: no frozen quarter = the picker exactly as before 578", () => {
  // Today (December 2026 trial): the trial, then the four 2027 quarters, not started and disabled, with or without an (empty) frozen list.
  const before = quarterOptions({ key: "2026-12", label: "December 2026 (trial)" }, "2026-12-10");
  assert.deepEqual(quarterOptions({ key: "2026-12", label: "December 2026 (trial)" }, "2026-12-10", []), before);
  assert.deepEqual(before.map((o) => [o.key, o.disabled]), [["2026-12", false], ["2027-Q1", true], ["2027-Q2", true], ["2027-Q3", true], ["2027-Q4", true]]);
  // A frozen key that isn't past (bad data) is not made selectable.
  assert.ok(quarterOptions({ key: "2027-Q2", label: "Q2 2027" }, "2027-05-01", ["2027-Q3"]).find((o) => o.key === "2027-Q3")!.disabled);
});
ok("task 578: past (frozen) view vs today's view", () => {
  const live = base({});
  assert.equal(isPastView({ ...live, current: { key: live.quarter!.key, label: live.quarter!.label } }), false);
  assert.equal(isPastView({ ...live, current: undefined }), false, "an older API answer without `current` is today's view");
  const q1 = { ...live.quarter!, key: "2027-Q1", label: "Q1 2027", phase: "final" as const };
  const past = { ...live, quarter: q1, current: { key: "2027-Q2", label: "Q2 2027" }, computed_at: "2027-04-07T16:05:00Z" };
  assert.equal(isPastView(past), true);
  assert.equal(overviewSubtitle(past), "Q1 2027 · final score, frozen on Thu, Apr 8 · tracks the team, never individuals · ");
  assert.ok(overviewSubtitle(live).includes("live, recalculates every 5 minutes"));
  assert.equal(readoutLabel(q1), "Q1 2027 · final score");
  assert.equal(pastAttentionText({ label: "Q2 2027" }), "A final quarter keeps its numbers only, not its items or decisions. Switch to Q2 2027 to see what needs attention now.");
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
  assert.ok(Math.abs(peakFraction(100) - 1) < 1e-9);
  assert.ok(Math.abs(peakFraction(90) - 0.75) < 1e-9);
  assert.ok(peakFraction(93.6) > peakFraction(80));
});
ok("total of counts", () => {
  assert.equal(totalOf({ critical: 2, overdue: 1840, stale: 0 }), 1842);
  assert.equal(totalOf(undefined), 0);
});
ok("needs attention: escalated first, then own rows not already listed, capped at 20 (task 581)", () => {
  const r = (type: string, id: string, level: string | null = null) => ({ level, type, id, display_id: null, title: id, project: null, due: null, href: null });
  const esc = [r("task", "a", "critical"), r("ticket", "b", "overdue")];
  const own = [r("ticket", "b"), r("task", "c"), r("deliverable", "a")];
  const m = mergeAttention(esc, 2, own, 3);
  assert.deepEqual(m.rows.map((x) => `${x.type}:${x.id}`), ["task:a", "ticket:b", "task:c", "deliverable:a"]);
  assert.equal(m.rows[0].level, "critical");
  assert.equal(m.total, 4); // 2 escalated + 3 own − 1 duplicate
  const none = mergeAttention([], 0, own, 7);
  assert.deepEqual(none.rows.map((x) => x.id), ["b", "c", "a"]);
  assert.equal(none.total, 7);
  const many = mergeAttention(Array.from({ length: 15 }, (_, i) => r("task", `e${i}`, "stale")), 40, Array.from({ length: 10 }, (_, i) => r("task", `o${i}`)), 10);
  assert.equal(many.rows.length, ATTENTION_SHOWN);
  assert.equal(many.rows[15].id, "o0");
  assert.equal(many.total, 50);
});
ok("needs attention: escalations and other rows counted apart (task 587)", () => {
  const r = (type: string, id: string, level: string | null = null, kind?: string) => ({ level, kind, type, id, display_id: null, title: id, project: null, due: null, href: null });
  const esc = [r("task", "a", "critical"), r("ticket", "b", "overdue")];
  const own = [r("ticket", "b", null, "hold_without_reason"), r("task", "c", null, "r8_flag"), r("deliverable", "d", null, "kickoff_unconfirmed")];
  const m = mergeAttention(esc, 32, own, 1842, ATTENTION_SHOWN, { hold_without_reason: 9, kickoff_unconfirmed: 3, r8_flag: 1830 });
  assert.equal(m.escalations, 32);
  assert.equal(m.others, 1841); // the ticket already listed as an escalation is not counted twice
  assert.equal(m.total, 1873);
  assert.deepEqual(m.othersByKind, { hold_without_reason: 8, kickoff_unconfirmed: 3, r8_flag: 1830 });
  assert.equal(mergeAttention([], 0, own, 3).others, 3);
});
ok("needs attention footer (task 587)", () => {
  const kinds = { r8_flag: 1830, hold_without_reason: 9, kickoff_unconfirmed: 3 };
  assert.deepEqual(attentionFooter(4, 32, 1842, kinds), [
    "Showing 4 of 32 escalations",
    "1,842 other items (hold without a reason: 9 · kickoff not confirmed: 3 · no due date: 1,830)",
  ]);
  assert.deepEqual(attentionFooter(4, 0, 1842, kinds), ["Showing 4 of 1,842 items (hold without a reason: 9 · kickoff not confirmed: 3 · no due date: 1,830)"]);
  assert.deepEqual(attentionFooter(4, 2, 10, { r8_flag: 10 }), ["Showing 2 of 10 other items (no due date: 10)"]);
  assert.deepEqual(attentionFooter(4, 4, 0), []);
  assert.deepEqual(attentionFooter(3, 2, 1), []);
  assert.deepEqual(attentionFooter(4, 5, 0), ["Showing 4 of 5 escalations"]);
  assert.deepEqual(attentionFooter(1, 2, 1, { kickoff_unconfirmed: 1 }), ["Showing 1 of 2 escalations", "1 other item (kickoff not confirmed: 1)"]);
  assert.deepEqual(attentionFooter(0, 0, 0), []);
  assert.deepEqual(attentionFooter(4, 0, 6), ["Showing 4 of 6 items"]);
  assert.ok(attentionFooter(4, 32, 1842, kinds).slice(1).every((l) => !/escalation/i.test(l)));
});
ok("task 578: GET /api/performance/overview?quarter= — live, frozen or rejected", () => {
  const known = (k: string) => /^\d{4}-Q[1-4]$/.test(k) || k === "2026-12-trial";
  const frozen = [{ quarter: "2027-Q1", frozen_at: "2027-04-07T16:05:00Z" }];
  assert.deepEqual(planOverviewQuarter(null, "2027-Q2", known, frozen), { mode: "live" });
  assert.deepEqual(planOverviewQuarter("2027-Q2", "2027-Q2", known, frozen), { mode: "live" }, "today's period = live");
  assert.deepEqual(planOverviewQuarter("2027-Q1", "2027-Q2", known, frozen), { mode: "frozen", key: "2027-Q1", frozen_at: "2027-04-07T16:05:00Z" });
  const bad = planOverviewQuarter("2027-Q9", "2027-Q2", known, frozen);
  assert.equal(bad.mode === "reject" && bad.status, 400, "unknown key");
  for (const k of ["2027-Q3", "2026-12-trial"]) {
    const r = planOverviewQuarter(k, "2027-Q2", known, frozen);
    assert.equal(r.mode === "reject" && r.status, 404, `${k}: not frozen`);
  }
  const unfrozenPast = planOverviewQuarter("2027-Q1", "2027-Q2", known, []);
  assert.equal(unfrozenPast.mode === "reject" && unfrozenPast.status, 404, "a past quarter still provisional / not frozen yet");
});
ok("task 578: the route never recomputes a past quarter", () => {
  const route = readFileSync("src/app/api/performance/overview/route.ts", "utf8");
  assert.ok(route.includes('plan.mode === "frozen" ? await frozenScorecard(periodForKey(plan.key)!, now) : await getScorecard(live)'));
  assert.ok(route.includes('if (plan.mode === "reject") return NextResponse.json({ error: plan.error }, { status: plan.status });'));
  assert.ok(route.includes('decisions: plan.mode === "frozen" ? null : card.decisions'));
});
ok("task 578: a failed past-quarter load never leaves another quarter's numbers under today's", () => {
  const page = readFileSync("src/app/(hub)/performance/_components/performance-overview.tsx", "utf8");
  const branch = page.slice(page.indexOf('if (quarter && ov.status === "rejected")'), page.indexOf("return;", page.indexOf('if (quarter && ov.status === "rejected")')));
  for (const step of ["pickedRef.current = null;", "setPicked(null);", "setData(null);", "void reloadRef.current?.(true);"]) assert.ok(branch.includes(step), step);
});
ok("task 578: 612's page scope follows the picked quarter", () => {
  const page = readFileSync("src/app/(hub)/performance/_components/performance-overview.tsx", "utf8");
  assert.ok(page.includes("<CountedOnlyLine outside={past ? null : escOutside} quarter={past ? q?.key : null} />"));
  const line = readFileSync("src/app/(hub)/performance/_components/counted-only-line.tsx", "utf8");
  assert.ok(line.includes("/api/performance/project-scope?summary=1${quarter ? `&quarter=${encodeURIComponent(quarter)}` : \"\"}"));
  // The frozen numbers were scored with that quarter's list when it froze (the loaders use scopeQuarterOf(period.end)); nothing is recomputed.
  assert.equal(monitorLabel({ ...base({}), quarter: { ...base({}).quarter!, key: "2027-Q1", label: "Q1 2027", phase: "final" } }, "live"), "Q1 2027 final team score 93.6, Stable");
});
console.log(`${n} groups passed`);
