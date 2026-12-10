// Task 661 — pure checks for the "Work to reassign" alert. Run: npx tsx _docs/task/661-at-risk-work.check.ts
import assert from "node:assert/strict";
import { addWorkingDays } from "../../src/lib/hr/dates";
import { alertKey, alertKindFor, groupByRecipient, hitsFor, isOpenStatus, summaryBody, withoutSent, type WorkItem } from "../../src/lib/hr/at-risk-work";
import type { CalendarLeave } from "../../src/lib/hr/types";

// addWorkingDays: Thu 2026-12-10 + 5 working days, skipping the weekend → Thu 12-17; a holiday on Mon 12-14 → Fri 12-18.
assert.equal(addWorkingDays("2026-12-10", 5, new Set()), "2026-12-17");
assert.equal(addWorkingDays("2026-12-10", 5, new Set(["2026-12-14"])), "2026-12-18");
assert.equal(addWorkingDays("2026-12-11", 1, new Set()), "2026-12-14", "Fri + 1 → Mon");

const T = "2026-12-10";
const leave = (id: string, profile: string | null, start: string, end: string): CalendarLeave => ({
  id, employee_id: `e-${id}`, profile_id: profile, employee_name: `Name ${id}`, leave_type_name: "Paid time off", start_date: start, end_date: end, half_day: false,
});
const item = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({
  kind: "task", id, displayId: `TSK-${id}`, projectId: "p1", status: "in_progress", dueDate: "2026-12-16", assigneeIds: ["ana"], ...over,
});

// alertKindFor: start == today → day_of; later → ahead; already started → day_of.
assert.equal(alertKindFor(leave("a", "ana", T, T), T), "day_of");
assert.equal(alertKindFor(leave("a", "ana", "2026-12-15", "2026-12-16"), T), "ahead");
assert.equal(alertKindFor(leave("a", "ana", "2026-12-08", "2026-12-11"), T), "day_of");

// isOpenStatus: QA-or-later statuses are not open, case-insensitively.
assert.equal(isOpenStatus("in_progress"), true);
assert.equal(isOpenStatus("ready_for_qa"), false);
assert.equal(isOpenStatus("Closed"), false);

// hitsFor (D3, revised): due between the leave's first and last day, open, assigned; leaves without profile skipped.
const ana = leave("L1", "ana", "2026-12-15", "2026-12-16");
const items = [
  item("1"),                                            // due during the leave → hit
  item("2", { dueDate: "2026-12-01" }),                 // overdue before the leave → no (D3 revised)
  item("2b", { dueDate: "2026-12-15" }),                // first day of the leave → hit
  item("3", { dueDate: "2026-12-17" }),                 // due after the leave → no
  item("4", { status: "ready_for_qa" }),                // past QA → no
  item("5", { assigneeIds: ["ben"] }),                  // someone else → no
  item("6", { kind: "ticket", displayId: "TKT-6" }),    // ticket → hit
];
const hits = hitsFor([ana, leave("L2", null, T, T)], items, T);
assert.equal(hits.length, 1);
assert.deepEqual(hits[0].items.map((i) => i.id), ["1", "2b", "6"]);
assert.equal(hits[0].alertKind, "ahead");

// withoutSent: an item already sent with the same alert kind is dropped; a different kind is not.
const sent = new Set([alertKey("L1", "task", "1", "ahead"), alertKey("L1", "task", "2b", "day_of")]);
assert.deepEqual(withoutSent(hits, sent)[0].items.map((i) => i.id), ["2b", "6"]);
assert.equal(withoutSent(hits, new Set(items.map((i) => alertKey("L1", i.kind, i.id, "ahead")))).length, 0, "all sent → no hit");

// groupByRecipient (D2): one entry per recipient per leave; two projects, owners fan out; no-recipient project dropped.
const two = hitsFor([ana], [item("1"), item("7", { projectId: "p2" }), item("8", { projectId: "p3" })], T);
const grouped = groupByRecipient(two, new Map([["p1", ["owner1", "owner2"]], ["p2", ["owner1"]]]));
assert.deepEqual([...grouped.keys()].sort(), ["owner1", "owner2"]);
assert.equal(grouped.get("owner1")!.length, 1, "one entry per leave");
assert.deepEqual(grouped.get("owner1")![0].items.map((i) => i.id), ["1", "7"]);
assert.deepEqual(grouped.get("owner2")![0].items.map((i) => i.id), ["1"]);

// summaryBody: today vs. range wording, id list.
assert.equal(summaryBody(grouped.get("owner1")!, T), "Name L1 (out 15 Dec–16 Dec): TSK-1, TSK-7");
assert.equal(summaryBody([{ leave: leave("L3", "ana", T, T), alertKind: "day_of", items: [item("9")] }], T), "Name L3 (out today): TSK-9");

console.log("661 at-risk work: all checks pass");
