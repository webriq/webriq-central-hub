// Task 519 — checks for ontime.ts against QA's fixtures (_docs/testing/516-score-fixtures.ts).   npx tsx src/lib/scorecard/ontime.check.ts
import {
  D2_DOUBLE_EFFECT_FIXTURES, ONTIME_INCLUSION_FIXTURES, ONTIME_ITEM_FIXTURES, SUBTASK_FIXTURES, type TaskNode,
} from "../../../_docs/testing/516-score-fixtures";
import { committedDate, countsAsOnTimeItem, deliveryOf, firstDelivered, itemsFromTree, judgeOnTime, r8Flags, type TreeRow } from "./ontime";
import { points, round1 } from "./score";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const at = (s: string) => (s.length === 10 ? `${s}T12:00:00+08:00` : `${s}:00+08:00`); // Manila date or date-time

// Committed date + on-time verdict per fixture (kind decides the delivered-status set).
for (const f of ONTIME_ITEM_FIXTURES) {
  const rows = f.extensions.map((x) => ({
    reason: x.reason, decision: x.approved ? "approve" : null, reason_set_at: at(x.recordedOn), recorded_at: at(x.recordedOn), new_date: x.newDate,
  }));
  const committed = committedDate(f.baseline, rows);
  const kind = f.kind === "deliverable" ? "deliverable" : "task";
  const events = f.firstDeliveredOn
    ? [{ to_status: kind === "deliverable" ? "done" : "for_client_approval", at: at(f.firstDeliveredOn) },
       ...(f.finalAcceptedOn ? [{ to_status: "closed", at: at(f.finalAcceptedOn) }] : []),
       ...(f.redoneOn ? [{ to_status: "done", at: at(f.redoneOn) }] : [])]
    : [];
  const delivered = firstDelivered(events, kind);
  const verdict = judgeOnTime(committed, delivered, f.quarterEndedOn ?? "2027-12-31");
  eq(`on-time ${f.id}`, verdict === "good", f.onTime);
}

// R5: first delivery, not completed_on; reopen and redo never change it. Per-kind delivered sets.
{
  const ev = (to_status: string, d: string) => ({ to_status, at: at(d) });
  eq("R5 earliest wins regardless of order", firstDelivered([ev("done", "2027-01-20"), ev("for_client_approval", "2027-01-14")], "task"), at("2027-01-14"));
  eq("task: Closed and closed both count", firstDelivered([ev("Closed", "2027-01-10")], "task"), at("2027-01-10"));
  eq("task: in_progress / open / cancelled never count", firstDelivered([ev("in_progress", "2027-01-10"), ev("open", "2027-01-11"), ev("cancelled", "2027-01-12")], "task"), null);
  eq("deliverable: only done", firstDelivered([ev("for_client_approval", "2027-01-10"), ev("done", "2027-01-12")], "deliverable"), at("2027-01-12"));
  eq("ticket: first closed", firstDelivered([ev("on_hold", "2027-01-10"), ev("closed", "2027-01-12"), ev("closed", "2027-01-20")], "ticket"), at("2027-01-12"));
  eq("no events → null", firstDelivered([], "task"), null);
  eq("pending before the committed date has passed", judgeOnTime("2027-01-15", null, "2027-01-15"), "pending");
  eq("late the day after the committed date", judgeOnTime("2027-01-15", null, "2027-01-16"), "late");
  eq("no committed date → not an item", judgeOnTime(null, at("2027-01-10"), "2027-01-16"), null);
  // A delivery at 23:59 Manila on the deadline day is still on time; 00:01 the next day is late (a UTC-date bug would flip these).
  eq("23:59 Manila deadline day is on time", judgeOnTime("2027-01-15", "2027-01-15T15:59:00Z", "2027-02-01"), "good");
  eq("00:01 Manila next day is late", judgeOnTime("2027-01-15", "2027-01-15T16:01:00Z", "2027-02-01"), "late");
}

// No-history fallback (rows delivered before status_events existed)
{
  const ev = [{ to_status: "for_client_approval", at: at("2027-01-14") }];
  eq("deliveryOf: an event always wins over the row's timestamps", deliveryOf(ev, "task", { status: "done", completedAt: at("2027-01-20"), updatedAt: at("2027-01-21") }), { at: at("2027-01-14"), noHistory: false });
  eq("deliveryOf: no event, delivered now → completed_on", deliveryOf([], "task", { status: "done", completedAt: at("2027-01-18"), updatedAt: at("2027-01-25") }), { at: at("2027-01-18"), noHistory: true });
  eq("deliveryOf: no completed_on → updated_at", deliveryOf([], "task", { status: "Closed", completedAt: null, updatedAt: at("2027-01-25") }), { at: at("2027-01-25"), noHistory: true });
  eq("deliveryOf: not currently delivered never falls back", deliveryOf([], "task", { status: "in_progress", completedAt: at("2027-01-18"), updatedAt: at("2027-01-25") }), { at: null, noHistory: false });
  eq("deliveryOf: a reopened task (completed_on cleared) with no event is not delivered", deliveryOf([], "task", { status: "open", completedAt: null, updatedAt: at("2027-01-25") }), { at: null, noHistory: false });
  eq("deliveryOf: deliverable uses its own delivered set", deliveryOf([], "deliverable", { status: "for_client_approval", completedAt: null, updatedAt: at("2027-01-25") }), { at: null, noHistory: false });
  eq("deliveryOf: delivered but no timestamp at all", deliveryOf([], "task", { status: "done" }), { at: null, noHistory: false });
}

// Inclusion
for (const f of ONTIME_INCLUSION_FIXTURES) {
  eq(`inclusion ${f.id}`, countsAsOnTimeItem({ table: f.table, source: f.source, hasDueDate: f.hasDueDate }), f.counted);
}

// Subtasks (R17) and R8 flags
function flatten(n: TaskNode, parent: string | null, out: TreeRow[]) {
  out.push({ id: n.id, parent_task_id: parent, due_date: n.due ?? null });
  for (const c of n.children ?? []) flatten(c, n.id, out);
  return out;
}
for (const f of SUBTASK_FIXTURES) {
  const rows = flatten(f.tree, null, []);
  eq(`R17 items ${f.id}`, itemsFromTree(rows).sort(), [...f.items].sort());
  eq(`R8 flags ${f.id}`, r8Flags(rows).sort(), [...f.r8Flagged].sort());
}
eq("R17 order independent (children listed before parent)", itemsFromTree([{ id: "A", parent_task_id: "P", due_date: "2027-01-20" }, { id: "P", parent_task_id: null, due_date: "2027-01-29" }]), ["A"]);
eq("cycle does not loop", itemsFromTree([{ id: "A", parent_task_id: "B", due_date: "2027-01-20" }, { id: "B", parent_task_id: "A", due_date: "2027-01-21" }]).length >= 0, true);

// D2 double effect: the same ticket moves both measures; points come from 518.
for (const f of D2_DOUBLE_EFFECT_FIXTURES) {
  eq(`D2 ${f.id}: on-time points`, round1(points("ontime", f.ontime.good, f.ontime.total).points), f.ontime.points);
  eq(`D2 ${f.id}: SLA points`, round1(points("sla", f.sla.good, f.sla.total).points), f.sla.points);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("ontime: all checks passed");
