// Task 525 — checks for spot-check.ts against QA's fixtures.   npx tsx src/lib/scorecard/spot-check.check.ts
import { SAMPLE_SIZE_FIXTURES, SPOT_CHECK_QUARTER_FIXTURES } from "../../../_docs/testing/516-score-fixtures";
import {
  CRON_DRAW_LAST_DAY, addBusinessDays, autoLines, cronDrawAction, drawKey, isLocked, itemPassed, itemState, monthKey, noteRequired, pickSample, quarterOf, reviewerBlock, sampleSize,
  scoreOutcome, shiftMonth, workTypeOf, type TemplateLine,
} from "./spot-check";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}

for (const f of SAMPLE_SIZE_FIXTURES) eq(`sampleSize(${f.population})`, sampleSize(f.population), f.sample);
eq("sampleSize negative", sampleSize(-3), 0);
eq("sampleSize 1001 = ceil(100.1) = 101", sampleSize(1001), 101);

// Deterministic draw (R14): the same set and order however the population arrives; month-dependent; prefix property.
const pop = Array.from({ length: 137 }, (_, i) => ({ entity_type: i % 3 === 0 ? "inbox" : "task", entity_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
const a = pickSample(pop, "2026-12");
const b = pickSample([...pop].reverse(), "2026-12-01");
eq("sample size for 137 = 14", a.length, 14);
eq("same sample for the same month in any input order", a.map((x) => x.entity_id), b.map((x) => x.entity_id));
eq("sample is unique", new Set(a.map((x) => x.entity_id)).size, a.length);
eq("another month draws another sample", JSON.stringify(a) === JSON.stringify(pickSample(pop, "2027-01")), false);
// The md5 key is cross-checked against Postgres md5() in _docs/task/525-spot-checks.sql-check.sh.
if (process.argv[2] === "--key") { console.log(drawKey(process.argv[3], process.argv[4], process.argv[5])); process.exit(0); }
eq("below 10 takes everyone", pickSample(pop.slice(0, 7), "2026-12").length, 7);
eq("monthKey", [monthKey("2026-12"), monthKey("2026-12-15")], ["2026-12-01", "2026-12-01"]);
eq("shiftMonth", [shiftMonth("2027-01", -1), shiftMonth("2026-12", 1), shiftMonth("2027-03", -3)], ["2026-12", "2027-01", "2026-12"]);

// Pass only when every required line passes; null until every line is marked.
const L: TemplateLine[] = [
  { key: "a", label: "A", required: true }, { key: "b", label: "B", required: true }, { key: "c", label: "C", required: false },
];
eq("incomplete is null", itemPassed(L, { a: "pass", b: "pass" }), null);
eq("all pass", itemPassed(L, { a: "pass", b: "pass", c: "pass" }), true);
eq("a failed required line fails", itemPassed(L, { a: "pass", b: "fail", c: "pass" }), false);
eq("a failed optional line still passes", itemPassed(L, { a: "pass", b: "pass", c: "fail" }), true);
eq("no lines is never passed", itemPassed([], {}), null);
eq("itemState", [itemState(true), itemState(false), itemState(null)], ["pass", "fail", "to_review"]);

// Note rule (422): only when complete + a failure + no note. A failed OPTIONAL line also needs a note.
eq("note not needed while incomplete", noteRequired(L, { a: "fail" }, null), false);
eq("note needed when complete with a fail", noteRequired(L, { a: "pass", b: "fail", c: "pass" }, null), true);
eq("blank note is no note", noteRequired(L, { a: "pass", b: "fail", c: "pass" }, "   "), true);
eq("note given", noteRequired(L, { a: "pass", b: "fail", c: "pass" }, "missing X"), false);
eq("optional fail needs a note too", noteRequired(L, { a: "pass", b: "pass", c: "fail" }, ""), true);
eq("all pass needs none", noteRequired(L, { a: "pass", b: "pass", c: "pass" }, null), false);

// R8: a flagged task fails has_due_date automatically (only when the template has the line).
const T: TemplateLine[] = [{ key: "has_due_date", label: "D", required: true }, { key: "x", label: "X", required: true }];
eq("R8 flagged -> pre-set fail", autoLines(true, T), { auto: { has_due_date: "r8_no_due_date" }, results: { has_due_date: "fail" } });
eq("not flagged -> nothing", autoLines(false, T), { auto: {}, results: {} });
eq("template without the line -> nothing", autoLines(true, [{ key: "x", label: "X", required: true }]), { auto: {}, results: {} });
eq("R8 item fails once its last line is marked", itemPassed(T, { has_due_date: "fail", x: "pass" }), false);
eq("R8 item needs a note then", noteRequired(T, { has_due_date: "fail", x: "pass" }, null), true);

// Lock + R7.
eq("locked only after due_on", [isLocked("2027-02-11", "2027-02-11"), isLocked("2027-02-12", "2027-02-11")], [false, true]);
eq("passed -> good", scoreOutcome(true, false), "good");
eq("failed -> missed even before the lock", scoreOutcome(false, false), "missed");
eq("unreviewed before the lock is pending (left out)", scoreOutcome(null, false), "pending");
eq("R7: unreviewed after the lock counts as a fail", scoreOutcome(null, true), "missed");
eq("passed stays good after the lock", scoreOutcome(true, true), "good");

// Reviewer rule (D6, locked) + the configurable key.
eq("pm not on the project", reviewerBlock("pm", false, true), null);
eq("pm on the project", reviewerBlock("pm", true, true), "own_project");
eq("admin not on the project", reviewerBlock("admin", false, true), null);
eq("super_admin on the project", reviewerBlock("super_admin", true, true), "own_project");
eq("developer never, even with the key granted", reviewerBlock("developer", false, true), "not_reviewer");
eq("developer on a project: not_reviewer first", reviewerBlock("developer", true, true), "not_reviewer");
eq("marketing/hr/client never", [reviewerBlock("marketing", false, true), reviewerBlock("hr", false, true), reviewerBlock("client", false, true)], ["not_reviewer", "not_reviewer", "not_reviewer"]);
eq("pm without the key", reviewerBlock("pm", false, false), "not_reviewer");
eq("no role", reviewerBlock(null, false, true), "not_reviewer");

// Work type mapping (D-d).
eq("work types", [workTypeOf("inbox", false, false), workTypeOf("task", true, false), workTypeOf("task", false, false), workTypeOf("project_deliverable", false, true), workTypeOf("project_deliverable", false, false)],
  ["support_fix", "stackshift_i_build", "general_task", "stackshift_i_build", "general_task"]);

// due_on = draw + 8 business days (holiday-aware); R20 quarter.
eq("Feb 1 2027 (Mon) + 8 bd = Feb 11", addBusinessDays("2027-02-01", 8), "2027-02-11");
eq("Jan 1 2027 (Fri) + 8 bd = Jan 13", addBusinessDays("2027-01-01", 8), "2027-01-13");
eq("a holiday pushes it a day", addBusinessDays("2027-02-01", 8, ["2027-02-03"]), "2027-02-12");
eq("weekend start", addBusinessDays("2027-01-02", 1), "2027-01-04");
eq("zero days", addBusinessDays("2027-02-01", 0), "2027-02-01");
for (const f of SPOT_CHECK_QUARTER_FIXTURES) eq(`quarter drawn ${f.drawnOn} (samples ${f.samplesMonth})`, quarterOf(`${f.drawnOn}T00:30:00+08:00`), f.quarter);
eq("quarter: Manila boundary (Dec 31 17:00Z is Jan 1 Manila)", quarterOf("2026-12-31T17:00:00Z"), "2027-Q1");

// Task 581 — own_ticket: a Desk item the reviewer wrote on (migration 230).
eq("reviewerBlock: pm who handled the ticket → own_ticket", reviewerBlock("pm", false, true, true), "own_ticket");
eq("reviewerBlock: pm who didn't → null", reviewerBlock("pm", false, true, false), null);
eq("reviewerBlock: project member wins over handled", reviewerBlock("pm", true, true, true), "own_project");
eq("reviewerBlock: developer who handled → not_reviewer", reviewerBlock("developer", false, true, true), "not_reviewer");
eq("reviewerBlock: default handled=false keeps old callers", reviewerBlock("admin", false, true), null);
// Task 581 — the cron's draw window (1st–10th, Manila).
eq("cron: the 1st, undrawn → draws", cronDrawAction("2027-01-01", false), "draw");
eq("cron: the 2nd of the month, undrawn → draws", cronDrawAction("2027-01-02", false), "draw");
eq("cron: the 10th, undrawn → draws", cronDrawAction("2027-01-10", false), "draw");
eq("cron: already drawn → no-op", cronDrawAction("2027-01-02", true), "already_drawn");
eq("cron: the 1st, already drawn → no-op", cronDrawAction("2027-01-01", true), "already_drawn");
eq("cron: the 11th → outside the window", cronDrawAction("2027-01-11", false), "outside_window");
eq("cron: window ends on the 10th", CRON_DRAW_LAST_DAY, 10);
// due_on counts from the DRAW day: a draw on Sat Jan 2 2027 is due 8 business days later, never earlier than a draw on the 1st.
eq("due_on: draw Fri Jan 1 → Wed Jan 13", addBusinessDays("2027-01-01", 8, new Set()), "2027-01-13");
eq("due_on: draw Sat Jan 2 → Wed Jan 13 (same window)", addBusinessDays("2027-01-02", 8, new Set()), "2027-01-13");
eq("due_on: draw Mon Jan 4 → Thu Jan 14 (later, never shorter)", addBusinessDays("2027-01-04", 8, new Set()), "2027-01-14");

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall spot-check checks passed");
process.exit(failed ? 1 : 0);
