// Task 512 — pure checks for src/lib/scorecard/deadline.ts.   npx tsx src/lib/scorecard/deadline.check.ts
import { committedDate, DATE_CHANGE_REASON_REQUIRED, isExcused, manilaDate, parseDateChange, type DeadlineChangeRow } from "./deadline";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}

const B = "2027-01-15"; // baseline
const row = (o: Partial<DeadlineChangeRow> & { reason_set_at: string | null }): DeadlineChangeRow =>
  ({ reason: "client_delay", decision: "approve", recorded_at: o.reason_set_at ?? "2027-01-01T00:00:00Z", new_date: "2027-01-25", ...o });

eq("switch is on (task 584): a later or cleared date needs a reason", DATE_CHANGE_REASON_REQUIRED, true);

// Manila day boundaries (UTC+8): 2027-01-15 23:59 Manila = 15:59Z; 2027-01-16 00:01 Manila = 2027-01-15T16:01Z.
eq("manilaDate: 23:59 Manila", manilaDate("2027-01-15T15:59:00Z"), "2027-01-15");
eq("manilaDate: 00:01 Manila next day", manilaDate("2027-01-15T16:01:00Z"), "2027-01-16");
eq("excused: logged the day before", isExcused(row({ reason_set_at: "2027-01-14T03:00:00Z" }), B), true);
eq("excused: same day 23:59 Manila", isExcused(row({ reason_set_at: "2027-01-15T15:59:00Z" }), B), true);
eq("not excused: next day 00:01 Manila", isExcused(row({ reason_set_at: "2027-01-15T16:01:00Z" }), B), false);
eq("excused: scope_change counts too", isExcused(row({ reason: "scope_change", reason_set_at: "2027-01-10T00:00:00Z" }), B), true);
eq("not excused: internal never", isExcused(row({ reason: "internal", reason_set_at: "2027-01-10T00:00:00Z" }), B), false);
eq("not excused: unapproved", isExcused(row({ decision: null, reason_set_at: "2027-01-10T00:00:00Z" }), B), false);
eq("not excused: acknowledged", isExcused(row({ decision: "acknowledge", reason_set_at: "2027-01-10T00:00:00Z" }), B), false);
eq("not excused: rejected", isExcused(row({ decision: "reject", reason_set_at: "2027-01-10T00:00:00Z" }), B), false);
eq("not excused: no reason", isExcused(row({ reason: null, reason_set_at: null }), B), false);
eq("not excused: baseline_correction", isExcused(row({ reason: "baseline_correction", reason_set_at: "2027-01-10T00:00:00Z" }), B), false);
eq("not excused: no baseline", isExcused(row({ reason_set_at: "2027-01-10T00:00:00Z" }), null), false);

eq("committed: no changes = baseline", committedDate(B, []), B);
eq("committed: no baseline = null", committedDate(null, []), null);
eq("committed: excused extension moves it", committedDate(B, [row({ reason_set_at: "2027-01-10T00:00:00Z" })]), "2027-01-25");
eq("committed: late-logged extension does not", committedDate(B, [row({ reason_set_at: "2027-01-16T05:00:00Z" })]), B);
eq("committed: internal never moves it", committedDate(B, [row({ reason: "internal", reason_set_at: "2027-01-10T00:00:00Z" })]), B);
eq("committed: unapproved never moves it", committedDate(B, [row({ decision: null, reason_set_at: "2027-01-10T00:00:00Z" })]), B);
eq("committed: newest excused wins", committedDate(B, [
  row({ reason_set_at: "2027-01-05T00:00:00Z", new_date: "2027-01-20", recorded_at: "2027-01-05T00:00:00Z" }),
  row({ reason_set_at: "2027-01-12T00:00:00Z", new_date: "2027-02-01", recorded_at: "2027-01-12T00:00:00Z" }),
]), "2027-02-01");
eq("committed: an excused move earlier than baseline never goes before it", committedDate(B, [row({ reason_set_at: "2027-01-10T00:00:00Z", new_date: "2027-01-05" })]), B);
eq("committed: cleared date (null) is ignored", committedDate(B, [row({ reason_set_at: "2027-01-10T00:00:00Z", new_date: null })]), B);

eq("parseDateChange: not sent", parseDateChange(undefined), { ok: true, value: null });
eq("parseDateChange: valid", parseDateChange({ reason: "client_delay", note: " waiting on logo " }), { ok: true, value: { reason: "client_delay", note: "waiting on logo" } });
eq("parseDateChange: baseline_correction is not allowed inline", parseDateChange({ reason: "baseline_correction" }).ok, false);
eq("parseDateChange: bad linked task", parseDateChange({ reason: "internal", linked_task_id: "nope" }).ok, false);
eq("parseDateChange: not an object", parseDateChange("x").ok, false);

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log("512 deadline checks OK");
