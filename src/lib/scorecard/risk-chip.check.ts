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
console.log("risk-chip: 9 cases pass");
