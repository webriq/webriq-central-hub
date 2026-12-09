// Run: npx tsx src/lib/scorecard/risk-chip.check.ts
import assert from "node:assert/strict";
import { riskChipText } from "./risk-chip";

assert.equal(riskChipText("high_risk"), "High risk");
assert.equal(riskChipText("critical", "task"), "Critical");
assert.equal(riskChipText("overdue"), "Overdue");
assert.equal(riskChipText("stale"), "Stale");
assert.equal(riskChipText("all_hands"), "All hands");
assert.equal(riskChipText(null), null);
assert.equal(riskChipText(undefined), null);
assert.equal(riskChipText("critical", "checklist"), null);
assert.equal(riskChipText("something_else"), null);
// Task 589 — the item's status: a status the run clears hides the chip (isRiskCleared, the same rule as 587).
const T = (status: string | null) => ({ type: "task" as const, status });
const K = (status: string | null) => ({ type: "ticket" as const, status });
assert.equal(riskChipText("high_risk", "task", T("ready_for_qa")), null);
assert.equal(riskChipText("overdue", "task", T("done")), null);
assert.equal(riskChipText("overdue", "task", T("Closed")), null);
assert.equal(riskChipText("critical", "task", T("in_progress")), "Critical");
assert.equal(riskChipText("stale", "task", T("open")), "Stale");
assert.equal(riskChipText("critical", undefined, K("closed")), null);
assert.equal(riskChipText("high_risk", undefined, K("Closed")), null);
assert.equal(riskChipText("high_risk", undefined, K("on_hold")), "High risk");
assert.equal(riskChipText("all_hands", undefined, K("open")), "All hands");
assert.equal(riskChipText("high_risk", undefined, K("done")), "High risk"); // the run clears tickets only when closed
assert.equal(riskChipText("critical", "task", T(null)), "Critical");
assert.equal(riskChipText("critical", "checklist", T("open")), null);
assert.equal(riskChipText("critical", "task"), "Critical"); // no item passed → as before, whatever the status
console.log("risk-chip: 22 cases pass");
