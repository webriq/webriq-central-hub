// Run: npx tsx "src/app/(hub)/performance/_lib/exceptions-view.check.ts"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approvedAfterFreeze } from "../../../../lib/scorecard/quarter-pick";
import { FROZEN_APPROVAL_TEXT, frozenApprovalLine } from "./exceptions-view";
import { blockedText, cappedText, pageCount, pausedText, dateMoveText, decidedText, errorText, loggedText, rowActions, statusPill, trackNote, type DeadlineRow } from "./exceptions-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const row = (o: Partial<DeadlineRow> = {}): DeadlineRow => ({
  kind: "deadline_change", id: 1, entity_type: "task", entity_id: "t", entity_title: "Booking widget", project_name: "Bayview", old_date: "2027-02-08", new_date: "2027-02-15",
  reason: "client_delay", note: null, recorded_at: "2027-02-05T02:00:00Z", reason_set_at: "2027-02-05T02:00:00Z", decision: null, decision_note: null, approved_at: null,
  deadline_in_force: "2027-02-08", logged_before_deadline: true, needs_reason: false, excusable: true, can_decide: true, blocked_reason: null, ...o,
});

ok("buttons: excusable rows approve, the rest acknowledge, all can reject", () => {
  assert.deepEqual(rowActions(row()), ["approve", "reject"]);
  assert.deepEqual(rowActions(row({ excusable: false, reason: "internal" })), ["acknowledge", "reject"]);
});
ok("no buttons when the viewer can't decide, it is decided, or no reason yet", () => {
  assert.deepEqual(rowActions(row({ can_decide: false, blocked_reason: "own_project" })), []);
  assert.deepEqual(rowActions(row({ decision: "approve" })), []);
  assert.deepEqual(rowActions(row({ needs_reason: true, reason: null })), []);
});
ok("block reasons in words", () => {
  assert.equal(blockedText(row({ can_decide: false, blocked_reason: "own_project" })), "You can't approve changes on your own project");
  assert.equal(blockedText(row({ can_decide: false, blocked_reason: "own_change" })), "You can't approve a change you recorded");
  assert.equal(blockedText(row()), null);
  assert.equal(blockedText(row({ can_decide: false, needs_reason: true, reason: null })), "Waiting for a reason to be added");
  assert.equal(blockedText(row({ decision: "approve", can_decide: false })), null);
});
ok("track notes", () => {
  assert.equal(trackNote(row()), null);
  assert.equal(trackNote(row({ excusable: false, reason: "internal" })), "Tracked, not excused");
  assert.equal(trackNote(row({ excusable: false, logged_before_deadline: false })), "Logged too late to excuse");
});
ok("dates and logged text", () => {
  assert.equal(dateMoveText(row()), "Mon, Feb 8 → Mon, Feb 15");
  assert.equal(dateMoveText(row({ new_date: null })), "Mon, Feb 8 → no due date");
  assert.equal(dateMoveText(row({ old_date: null })), "no date → Mon, Feb 15");
  assert.equal(loggedText(row()), "Fri, Feb 5 · before the deadline");
  assert.equal(loggedText(row({ logged_before_deadline: false })), "Fri, Feb 5 · after the deadline");
  assert.equal(loggedText(row({ reason_set_at: null, logged_before_deadline: null })), "Fri, Feb 5 · no reason yet");
});
ok("status pill and decided line", () => {
  assert.equal(statusPill(row()).text, "Pending");
  assert.equal(statusPill(row({ needs_reason: true })).text, "Needs a reason");
  assert.equal(statusPill(row({ decision: "approve" })).text, "Approved");
  assert.equal(statusPill(row({ decision: "acknowledge" })).text, "Acknowledged");
  assert.equal(statusPill(row({ decision: "reject" })).text, "Rejected");
  assert.equal(decidedText(row()), null);
  assert.equal(decidedText(row({ decision: "approve", approved_by_name: "Ana", approved_at: "2027-02-06T01:00:00Z" })), "Approved by Ana, Sat, Feb 6");
});
ok("server errors shown inline", () => {
  assert.equal(errorText(403, { error: "own_project" }), "You can't approve changes on your own project.");
  assert.equal(errorText(403, { error: "own_change" }), "You can't approve a change you recorded.");
  assert.match(errorText(403, null), /permission/);
  assert.match(errorText(409, null), /already decided/);
  assert.match(errorText(422, { error: "wrong_pairing" }), /doesn't fit/);
  assert.match(errorText(422, { error: "not_decidable" }), /can't be decided/);
  assert.equal(errorText(400, { error: "boom" }), "boom");
});
ok("pages count deadline changes only; holds never add pages (task 581)", () => {
  assert.equal(pageCount({ total: 130, deadline_total: 30, pageSize: 25 }), 2);
  assert.equal(pageCount({ total: 0, deadline_total: 0, pageSize: 25 }), 1);
  assert.equal(pageCount({ total: 51, pageSize: 25 }), 3); // older API without deadline_total
});
ok("capped text only when rows were cut", () => {
  assert.equal(cappedText(100, 130, "tickets on hold without a reason"), "Showing 100 of 130 tickets on hold without a reason");
  assert.equal(cappedText(12, 12, "x"), null);
  assert.equal(cappedText(3, undefined, "x"), null);
});
ok("paused text for waiting-on-client claims (Manila day)", () => {
  assert.equal(pausedText({ paused_days: 5, hold_since: "2027-02-05T02:00:00Z" }), "Paused 5 days · since Fri, Feb 5");
  assert.equal(pausedText({ paused_days: 1, hold_since: "2027-02-08T16:30:00Z" }), "Paused 1 day · since Tue, Feb 9");
  assert.equal(pausedText({ paused_days: 0, hold_since: "2027-02-10T01:00:00Z" }), "Paused since today (Wed, Feb 10)");
  assert.equal(pausedText({ paused_days: null, hold_since: null }), "Paused, start not recorded");
});
ok("task 578 (D15): approved after the item's quarter froze = the excuse counts in no quarter", () => {
  const frozen = [{ quarter: "2027-Q1", frozen_at: "2027-04-07T16:05:00Z" }]; // Apr 8 00:05 Manila
  const row = { decision: "approve", approved_at: "2027-04-09T02:00:00Z", deadline_in_force: "2027-03-20", old_date: "2027-03-20" };
  assert.deepEqual(approvedAfterFreeze(row, frozen), { quarter: "2027-Q1" });
  assert.equal(approvedAfterFreeze({ ...row, approved_at: "2027-04-06T02:00:00Z" }, frozen), null, "approved inside the provisional window: it counted");
  assert.equal(approvedAfterFreeze({ ...row, approved_at: "2027-04-07T16:05:00Z" }, frozen), null, "the same instant as the freeze is not after it");
  assert.equal(approvedAfterFreeze({ ...row, approved_at: "2027-04-08T00:04:00+08:00" }, frozen), null, "instants, not strings: 00:04 Manila is before the freeze");
  for (const decision of ["acknowledge", "reject", null]) assert.equal(approvedAfterFreeze({ ...row, decision }, frozen), null, `${decision}: no line`);
  assert.equal(approvedAfterFreeze({ ...row, deadline_in_force: "2027-04-20" }, frozen), null, "item due in Q2 (not frozen)");
  assert.deepEqual(approvedAfterFreeze({ ...row, deadline_in_force: null }, frozen), { quarter: "2027-Q1" }, "falls back to the old date");
  assert.equal(approvedAfterFreeze({ ...row, deadline_in_force: null, old_date: null }, frozen), null, "no date: no line");
  assert.equal(approvedAfterFreeze(row, []), null, "nothing frozen (today, or the list read failed): no line");
  assert.equal(approvedAfterFreeze({ ...row, deadline_in_force: "2026-12-15" }, frozen), null, "the trial never freezes");
});
ok("task 578 (D15): the row line", () => {
  assert.equal(FROZEN_APPROVAL_TEXT, "Approved after the quarter froze, so the excuse counts in no quarter.");
  assert.equal(frozenApprovalLine({ decision: "approve", approved_after_freeze: { quarter: "2027-Q1" } }), FROZEN_APPROVAL_TEXT);
  assert.equal(frozenApprovalLine({ decision: "approve", approved_after_freeze: null }), null);
  assert.equal(frozenApprovalLine({ decision: "acknowledge", approved_after_freeze: { quarter: "2027-Q1" } }), null);
  assert.equal(frozenApprovalLine({ decision: "approve" }), null, "an older API answer without the field");
  const route = readFileSync("src/app/api/performance/exceptions/route.ts", "utf8");
  assert.ok(route.includes('(rows ?? []).some((r) => r.decision === "approve") ? await frozenQuartersOrNone('), "one read per request, only with an approved row");
  assert.equal((route.match(/frozenQuartersOrNone\(/g) ?? []).length, 1, "never per row");
});
console.log(`${n} groups passed`);
