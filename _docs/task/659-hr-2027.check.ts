// Task 659 pure checks: new-hire PTO proration + per-person overrides. Run: npx tsx _docs/task/659-hr-2027.check.ts
import assert from "node:assert/strict";
import { allottedFor, computeCredits } from "../../src/lib/hr/credits";
import type { AllotmentPeriod, LeaveTypeRow } from "../../src/lib/hr/types";

const pto: AllotmentPeriod = { id: "p1", leave_type_id: "t-pto", period_start: "2026-01-01", period_end: "2026-12-31", days_allotted: 12 };
const sick: AllotmentPeriod = { id: "p2", leave_type_id: "t-sick", period_start: "2026-01-01", period_end: "2026-12-31", days_allotted: 12 };
const a = (period: AllotmentPeriod, typeCode: string, dateHired: string | null, override: number | null = null) =>
  allottedFor({ period, typeCode, dateHired, override });

// The HR sheet (Nicole, Paul) + edges (D6, A-3)
assert.deepEqual(a(pto, "paid_time_off", "2026-09-21"), { allotted: 3, source: "prorated" });
assert.deepEqual(a(pto, "paid_time_off", "2026-10-05"), { allotted: 3, source: "prorated" });
assert.deepEqual(a(pto, "paid_time_off", "2026-01-01"), { allotted: 12, source: "period" });
assert.deepEqual(a(pto, "paid_time_off", "2025-06-01"), { allotted: 12, source: "period" });
assert.deepEqual(a(pto, "paid_time_off", "2027-02-01"), { allotted: 0, source: "prorated" });
assert.deepEqual(a(pto, "paid_time_off", null), { allotted: 12, source: "period" });
// 2027 example from the doc: 12 × 292/365 = 9.6 → 10
assert.equal(a({ ...pto, period_start: "2027-01-01", period_end: "2027-12-31" }, "paid_time_off", "2027-03-15").allotted, 10);

// D7: sick leave is never prorated
assert.deepEqual(a(sick, "personal_sick_leave", "2026-09-21"), { allotted: 12, source: "period" });
// A-2: override beats proration; unlimited stays unlimited
assert.deepEqual(a(pto, "paid_time_off", "2026-09-21", 5), { allotted: 5, source: "override" });
assert.deepEqual(a({ ...pto, days_allotted: null }, "paid_time_off", "2026-09-21"), { allotted: null, source: "period" });

// remaining = allotted − approved − days_used_before, with an override
const types: LeaveTypeRow[] = [{ id: "t-pto", name: "Paid time off", code: "paid_time_off", paid: true, active: true }];
const [c] = computeCredits({
  types,
  periods: [pto],
  requests: [{ leave_type_id: "t-pto", start_date: "2026-11-02", end_date: "2026-11-03", half_day: false, status: "approved" }], // Mon–Tue
  adjustments: [{ period_id: "p1", days_used_before: 1 }],
  overrides: [{ period_id: "p1", days_allotted: 8 }],
  dateHired: "2026-09-21",
  holidays: new Set(),
  today: "2026-12-09",
});
assert.equal(c.allotted, 8);
assert.equal(c.allottedSource, "override");
assert.equal(c.used, 3);
assert.equal(c.remaining, 5);

console.log("659 checks passed");
