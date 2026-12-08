// Run: npx tsx "src/app/(hub)/performance/_lib/spot-check-page.check.ts"
import assert from "node:assert/strict";
import {
  ALL_HIDDEN_LINE, NOT_REVIEWER_LINE, OWN_TICKET_LINE, REVIEWER_RULE, autoReasonText, canSaveNote, clampMonth, drawnLine, emptyKind, errorText, headerTitle, hiddenLine, itemMode,
  monthNav, workTypeLabel, noteDirty, noteRequired, notDrawnLine, pillText, pillTone, planClick, progressText, quarterLine, resultOf, reviewerLine, setLine, shortDate, withPending,
  type SpotData, type SpotItem, type SpotLine,
} from "./spot-check-page";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const L = (key: string, result: SpotLine["result"] = null, o: Partial<SpotLine> = {}): SpotLine => ({ key, label: key, required: true, result, auto: false, auto_reason: null, ...o });
const item = (lines: SpotLine[], o: Partial<SpotItem> = {}): SpotItem => ({
  id: "i1", entity_type: "task", entity_id: "e1", display_id: "TSK-1", title: "t", work_type: "general_task", project: "P", href: "/x", can_mark: true, blocked_reason: null,
  lines, note: null, result: resultOf(lines), ...o,
});
const data = (o: Partial<SpotData>): SpotData => ({
  month: "2027-02", source_month: "2027-01", quarter: "2027-Q1", drawn: true, drawn_on: "2027-02-01", due_on: "2027-02-11", locked: false,
  total: 10, reviewed: 4, passing: 3, hidden_count: 0, items: [], can_review: true, ...o,
});

ok("header strings", () => {
  assert.equal(headerTitle("2027-02"), "Spot-check · February 2027");
  assert.equal(drawnLine(data({})), "10 items drawn from January's closed work on Feb 1 · due Feb 11");
  assert.equal(drawnLine(data({ total: 1, due_on: null })), "1 item drawn from January's closed work on Feb 1");
  assert.equal(quarterLine(data({})), "Counts toward Q1 2027");
  assert.equal(quarterLine(data({ quarter: "2027-Q4" })), "Counts toward Q4 2027");
  assert.equal(quarterLine(data({ quarter: null })), null);
  assert.equal(progressText(data({})), "4 of 10 reviewed · 3 passing");
  assert.equal(shortDate("2027-12-09"), "Dec 9");
});
ok("can_review picks the reviewer line", () => {
  assert.equal(reviewerLine(true), REVIEWER_RULE);
  assert.equal(reviewerLine(false), NOT_REVIEWER_LINE);
  assert.equal(reviewerLine(undefined), NOT_REVIEWER_LINE);
});
ok("empty states: unavailable, not drawn, all hidden, normal", () => {
  assert.equal(emptyKind(data({ unavailable: true, drawn: false })), "unavailable");
  assert.equal(emptyKind(data({ drawn: false, total: 0, items: [] })), "not_drawn");
  assert.equal(emptyKind(data({ items: [], hidden_count: 10 })), "all_hidden");
  assert.equal(emptyKind(data({ items: [item([L("a")])], hidden_count: 2 })), null);
  assert.equal(ALL_HIDDEN_LINE, "This month's sample is from projects you can't open. Another reviewer marks it.");
  assert.equal(hiddenLine(3), "3 more sampled items from projects you can't open.");
  assert.equal(hiddenLine(1), "1 more sampled item from projects you can't open.");
  assert.match(notDrawnLine("2027-02", "2027-02"), /No spot-check has been drawn for February 2027/);
  assert.equal(notDrawnLine("2027-01", "2027-02"), "No spot-check was drawn for January 2027.");
});
ok("month nav and clamp", () => {
  assert.deepEqual(monthNav("2027-02", "2027-02"), { prev: "2027-01", next: null });
  assert.deepEqual(monthNav("2027-01", "2027-02"), { prev: "2026-12", next: "2027-02" });
  assert.equal(monthNav("2027-01", "2027-12").prev, "2026-12");
  assert.equal(clampMonth("2027-03", "2027-02"), "2027-02");
  assert.equal(clampMonth("2027-01", "2027-02"), "2027-01");
  assert.equal(clampMonth("nope", "2027-02"), "2027-02");
  assert.equal(clampMonth(null, "2027-02"), "2027-02");
  assert.equal(clampMonth("2027-13", "2027-02"), "2027-02");
});
ok("pill: to review, locked unreviewed, pass, fail", () => {
  assert.equal(pillText("to_review", false), "To review");
  assert.equal(pillText("to_review", true), "Not reviewed · counted as fail");
  assert.equal(pillTone("to_review", true), "fail");
  assert.equal(pillTone("to_review", false), "todo");
  assert.equal(pillText("pass", true), "Pass");
  assert.equal(pillText("fail", false), "Fail");
  assert.equal(pillTone("pass", false), "pass");
});
ok("result: null until every line is set; non-required fail still passes", () => {
  assert.equal(resultOf([L("a", "pass"), L("b")]), "to_review");
  assert.equal(resultOf([L("a", "pass"), L("b", "pass")]), "pass");
  assert.equal(resultOf([L("a", "pass"), L("b", "fail")]), "fail");
  assert.equal(resultOf([L("a", "pass"), L("b", "fail", { required: false })]), "pass");
  assert.equal(resultOf([]), "to_review");
});
ok("mode: locked, editable, own project, developer", () => {
  assert.equal(itemMode({ can_mark: true, blocked_reason: null }, false), "editable");
  assert.equal(itemMode({ can_mark: true, blocked_reason: null }, true), "readonly");
  assert.equal(itemMode({ can_mark: false, blocked_reason: "own_project" }, false), "own_project");
  assert.equal(itemMode({ can_mark: false, blocked_reason: "not_reviewer" }, false), "readonly");
});
ok("locked month: unreviewed read-only, pass/fail shown", () => {
  const it = item([L("a", "pass"), L("b")], { can_mark: false });
  assert.equal(itemMode(it, true), "readonly");
  assert.equal(pillText(it.result, true), "Not reviewed · counted as fail");
});
ok("auto line: reason text, never changed", () => {
  const it = item([L("has_due_date", "fail", { auto: true, auto_reason: "r8_no_due_date" }), L("b")]);
  assert.equal(autoReasonText("r8_no_due_date"), "No due date was set; counts as a process fail");
  assert.match(autoReasonText("future_code"), /Decided by the system/);
  assert.deepEqual(planClick(it, {}, "has_due_date", "pass", ""), { kind: "none" });
});
ok("click: same value does nothing; unset line saves at once", () => {
  const it = item([L("a", "pass"), L("b")]);
  assert.deepEqual(planClick(it, {}, "a", "pass", ""), { kind: "none" });
  assert.deepEqual(planClick(it, {}, "b", "pass", ""), { kind: "save", body: { line: "b", result: "pass" } });
  assert.deepEqual(planClick(it, {}, "zzz", "pass", ""), { kind: "none" });
});
ok("pending note: last line fail without a note is held, not sent", () => {
  const it = item([L("a", "pass"), L("b")]);
  assert.deepEqual(planClick(it, {}, "b", "fail", ""), { kind: "hold", pending: { b: "fail" } });
  assert.deepEqual(planClick(it, {}, "b", "fail", "   "), { kind: "hold", pending: { b: "fail" } });
  // an earlier fail does not need a note until the item is complete
  assert.deepEqual(planClick(item([L("a"), L("b")]), {}, "a", "fail", ""), { kind: "save", body: { line: "a", result: "fail" } });
});
ok("pending note: with a note it saves line and note in one body", () => {
  const it = item([L("a", "pass"), L("b")]);
  assert.deepEqual(planClick(it, {}, "b", "fail", " Missing the estimate "), { kind: "save", body: { line: "b", result: "fail", note: "Missing the estimate" } });
  // a note already saved is not resent
  assert.deepEqual(planClick(item([L("a", "pass"), L("b")], { note: "x" }), {}, "b", "fail", "x"), { kind: "save", body: { line: "b", result: "fail" } });
});
ok("pending note: held line shows as fail, going back drops the hold, a pass saves", () => {
  const it = item([L("a", "pass"), L("b")]);
  const held = { b: "fail" } as const;
  assert.equal(withPending(it.lines, held).find((l) => l.key === "b")?.result, "fail");
  assert.deepEqual(planClick(it, held, "b", "pass", ""), { kind: "save", body: { line: "b", result: "pass" } });
  assert.equal(noteRequired(withPending(it.lines, held), ""), true);
  assert.equal(noteRequired(withPending(it.lines, held), "why"), false);
  // changing a saved pass to fail on a finished all-pass item holds too; flipping it back drops the hold
  const done = item([L("a", "pass"), L("b", "pass")]);
  assert.deepEqual(planClick(done, {}, "a", "fail", ""), { kind: "hold", pending: { a: "fail" } });
  assert.deepEqual(planClick(done, { a: "fail" }, "a", "pass", ""), { kind: "hold", pending: {} });
  // two held fails
  assert.deepEqual(planClick(done, { a: "fail" }, "b", "fail", ""), { kind: "hold", pending: { a: "fail", b: "fail" } });
});
ok("note save: dirty / allowed", () => {
  assert.equal(noteDirty(null, "", {}), false);
  assert.equal(noteDirty(null, "x", {}), true);
  assert.equal(noteDirty("x", " x ", {}), false);
  assert.equal(noteDirty(null, "", { b: "fail" }), true);
  assert.equal(canSaveNote("", { b: "fail" }), false);
  assert.equal(canSaveNote("why", { b: "fail" }), true);
  assert.equal(canSaveNote("", {}), true);
});
ok("optimistic set / revert recomputes the item result", () => {
  const it = item([L("a", "pass"), L("b")]);
  const marked = setLine(it, "b", "pass");
  assert.equal(marked.result, "pass");
  assert.equal(setLine(marked, "b", null).result, "to_review");
  assert.equal(it.lines[1].result, null);
});
ok("work type labels", () => {
  assert.equal(workTypeLabel("stackshift_i_build"), "StackShift I build");
  assert.equal(workTypeLabel("support_fix"), "Support fix");
  assert.equal(workTypeLabel("new_kind"), "new kind");
});
ok("error texts", () => {
  assert.equal(errorText("own_project"), "You're on this project, so another reviewer marks it.");
  assert.match(errorText("note_required"), /note is required/);
  assert.match(errorText(undefined), /Couldn't save/);
});

ok("own_ticket (task 581): toggles disabled with the reason; locked still wins; error text", () => {
  assert.equal(itemMode({ can_mark: false, blocked_reason: "own_ticket" }, false), "own_ticket");
  assert.equal(itemMode({ can_mark: false, blocked_reason: "own_ticket" }, true), "readonly");
  assert.equal(errorText("own_ticket"), OWN_TICKET_LINE);
  assert.equal(OWN_TICKET_LINE, "You worked on this ticket, so another reviewer marks it.");
});

console.log(`${n} ok`);
