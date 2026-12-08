// Task 512 (rule B follow-up) — checks for exceptions-inforce.ts.   npx tsx src/lib/scorecard/exceptions-inforce.check.ts
import { chainsByEntity, deadlineInForce, entityKey, loggedBeforeDeadline, pausedDays, type ChainRow } from "./exceptions-inforce";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const at = (s: string) => (s.length === 10 ? `${s}T12:00:00+08:00` : `${s}:00+08:00`); // Manila date or date-time
let n = 0;
const row = (o: Partial<ChainRow> & { reason_set_at: string | null; new_date: string; recorded_at: string }): ChainRow => ({
  id: ++n, entity_type: "task", entity_id: "T1", reason: "client_delay", decision: "approve", ...o,
});
/** The route's per-row computation. */
function verdict(rows: ChainRow[], target: ChainRow, baseline: string | null) {
  const inForce = deadlineInForce(baseline, chainsByEntity(rows).get(entityKey(target.entity_type, target.entity_id)), target);
  return { inForce, logged: loggedBeforeDeadline(target.reason_set_at, inForce) };
}
const B = "2027-01-15";

// Chain of two: the second request's reason is logged 01-20, after the baseline but before the moved date 01-22.
{
  const x1 = row({ recorded_at: at("2027-01-10"), reason_set_at: at("2027-01-10"), new_date: "2027-01-22" });
  const x2 = row({ recorded_at: at("2027-01-20"), reason_set_at: at("2027-01-20"), new_date: "2027-01-29", decision: null });
  eq("first request: in force is the baseline, logged before it", verdict([x1, x2], x1, B), { inForce: "2027-01-15", logged: true });
  eq("second request: true only against the moved date (in force 01-22)", verdict([x1, x2], x2, B), { inForce: "2027-01-22", logged: true });
  const against = loggedBeforeDeadline(x2.reason_set_at, B);
  eq("the same second request against the baseline alone would be false", against, false);
  // The first request still pending: the date has not moved.
  const x1p = { ...x1, decision: null };
  eq("second request while the first is undecided: in force is still the baseline → false", verdict([x1p, x2], x2, B), { inForce: "2027-01-15", logged: false });
  // Third in the chain judged against the second's date.
  const x3 = row({ recorded_at: at("2027-01-28"), reason_set_at: at("2027-01-28"), new_date: "2027-02-05", decision: null, reason: "scope_change" });
  const x2a = { ...x2, decision: "approve" };
  eq("third request: in force 01-29", verdict([x1, x2a, x3], x3, B), { inForce: "2027-01-29", logged: true });
}

// Logged after the moved deadline.
{
  const x1 = row({ recorded_at: at("2027-01-10"), reason_set_at: at("2027-01-10"), new_date: "2027-01-22" });
  const x2 = row({ recorded_at: at("2027-01-25"), reason_set_at: at("2027-01-25"), new_date: "2027-01-29", decision: null });
  eq("second logged 01-25, after the moved deadline 01-22 → false", verdict([x1, x2], x2, B), { inForce: "2027-01-22", logged: false });
}

// Midnight (Manila): 23:59 on the date in force is in time, 00:01 the next day (same UTC date) is not.
{
  const a1 = row({ entity_id: "A", recorded_at: at("2027-01-10"), reason_set_at: "2027-01-15T23:59:00+08:00", new_date: "2027-01-22", decision: null });
  const a2 = row({ entity_id: "A2", recorded_at: at("2027-01-10"), reason_set_at: "2027-01-16T00:01:00+08:00", new_date: "2027-01-22", decision: null });
  eq("baseline day 23:59 Manila → true", verdict([a1], a1, B).logged, true);
  eq("baseline next day 00:01 Manila → false", verdict([a2], a2, B).logged, false);
  const x1 = row({ entity_id: "M", recorded_at: at("2027-01-10"), reason_set_at: at("2027-01-10"), new_date: "2027-01-22" });
  const m1 = row({ entity_id: "M", recorded_at: at("2027-01-20"), reason_set_at: "2027-01-22T23:59:00+08:00", new_date: "2027-01-29", decision: null });
  const m2 = row({ entity_id: "M", recorded_at: at("2027-01-20"), reason_set_at: "2027-01-23T00:01:00+08:00", new_date: "2027-01-29", decision: null });
  eq("moved date 23:59 Manila → true", verdict([x1, m1], m1, B), { inForce: "2027-01-22", logged: true });
  eq("moved date + 1, 00:01 Manila → false", verdict([x1, m2], m2, B), { inForce: "2027-01-22", logged: false });
}

// Predecessors that never move the date.
{
  const target = row({ entity_id: "N", recorded_at: at("2027-01-20"), reason_set_at: at("2027-01-20"), new_date: "2027-01-29", decision: null });
  const pred = (o: Partial<ChainRow>): ChainRow => ({ ...row({ entity_id: "N", recorded_at: at("2027-01-10"), reason_set_at: at("2027-01-10"), new_date: "2027-01-22" }), ...o });
  eq("rejected predecessor", verdict([pred({ decision: "reject" }), target], target, B).inForce, "2027-01-15");
  eq("acknowledged internal predecessor", verdict([pred({ reason: "internal", decision: "acknowledge" }), target], target, B).inForce, "2027-01-15");
  eq("predecessor with a late-logged reason (after the baseline)", verdict([pred({ reason_set_at: at("2027-01-18") }), target], target, B).inForce, "2027-01-15");
  eq("baseline_correction predecessor", verdict([pred({ reason: "baseline_correction", decision: "approve" }), target], target, B).inForce, "2027-01-15");
  eq("a predecessor moving the date EARLIER never shrinks it", verdict([pred({ new_date: "2027-01-10" }), target], target, B).inForce, "2027-01-15");
}

// Ordering and isolation.
{
  const t = at("2027-01-10");
  const p = row({ entity_id: "O", recorded_at: t, reason_set_at: t, new_date: "2027-01-22" });
  const q = row({ entity_id: "O", recorded_at: t, reason_set_at: t, new_date: "2027-01-29", decision: null }); // same instant, later id
  eq("equal timestamps: the lower id is earlier", verdict([q, p], q, B).inForce, "2027-01-22");
  eq("equal timestamps: the higher id is not earlier", verdict([q, p], p, B).inForce, "2027-01-15");
  const other = row({ entity_id: "OTHER", recorded_at: at("2027-01-05"), reason_set_at: at("2027-01-05"), new_date: "2027-03-01" });
  eq("another entity's changes never interfere", verdict([other, p, q], q, B).inForce, "2027-01-22");
  eq("another entity TYPE with the same id never interferes", verdict([{ ...other, entity_id: "O", entity_type: "ticket" }, p, q], q, B).inForce, "2027-01-22");
  eq("no baseline → in force null, a logged reason is not 'before'", verdict([p], p, null), { inForce: null, logged: false });
  eq("no reason logged yet → null", verdict([p], { ...p, reason_set_at: null }, B).logged, null);
}

// Task 581 — paused days of a waiting-on-client hold (Manila days, current hold only).
const NOW = new Date("2027-02-10T03:00:00Z"); // Wed Feb 10, 11:00 Manila
eq("paused: same Manila day → 0", pausedDays("2027-02-10T01:00:00Z", NOW), 0);
eq("paused: 5 Manila days", pausedDays("2027-02-05T02:00:00Z", NOW), 5);
eq("paused: 23:30 Manila on Feb 9 is 1 day", pausedDays("2027-02-09T15:30:00Z", NOW), 1);
eq("paused: no start → null", pausedDays(null, NOW), null);
eq("paused: future start → 0", pausedDays("2027-02-12T00:00:00Z", NOW), 0);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("exceptions-inforce: all checks passed");
