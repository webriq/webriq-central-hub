// Task 588 — the level rule text is built from the thresholds the run uses, and says exactly what Settings and the Escalations page said before.
// Run: npx tsx src/lib/scorecard/escalation-rules.check.ts
import assert from "node:assert/strict";
import { ALL_HANDS_AFTER_HOURS, ALL_HANDS_WHEN, CRITICAL_WITHIN_BUSINESS_DAYS, ESCALATION_RULES, HIGH_RISK_WITHIN_BUSINESS_DAYS, STALE_AFTER_BUSINESS_DAYS, allHandsWhen, ALL_HANDS_BUSINESS_HOURS_ONLY } from "./escalation";

const ON = "A critical Desk ticket still unresolved 2 hours after it was created. Raised only Mon–Fri 07:00–19:00 Manila, not on HR holidays; one that passes 2 hours outside those hours raises at 07:00 when business hours next start.";
const OFF = "A critical Desk ticket still unresolved 2 hours after it was created, at any time of day.";
assert.equal(allHandsWhen(true), ON);
assert.equal(allHandsWhen(false), OFF);
assert.equal(ALL_HANDS_WHEN, ALL_HANDS_BUSINESS_HOURS_ONLY ? ON : OFF);

assert.deepEqual([STALE_AFTER_BUSINESS_DAYS, HIGH_RISK_WITHIN_BUSINESS_DAYS, CRITICAL_WITHIN_BUSINESS_DAYS, ALL_HANDS_AFTER_HOURS], [2, 2, 1, 2]);

// Settings › Escalation, as it read before 588.
const SETTINGS: Record<string, string> = {
  stale: "In progress with no time log, comment or status change for 2 business days, and active in the last 30 days (tasks only).",
  high_risk: "2 business days or less to the committed date.",
  critical: "1 business day or less to the committed date, or due today.",
  overdue: "Past the committed date. One digest per person per day while it stays overdue.",
  all_hands: ALL_HANDS_WHEN,
};
// The Escalations page's ladder note, as it read before 588.
const LADDER = [
  "Stale: in progress with no time log, comment or status change for 2 business days, and active in the last 30 days.",
  "High risk: 2 business days left to the committed date.",
  "Critical: 1 business day left, or due today.",
  "Overdue: past the committed date; included in the daily digest.",
  `All hands: ${ALL_HANDS_WHEN}`,
];
assert.deepEqual(ESCALATION_RULES.map((r) => r.level), ["stale", "high_risk", "critical", "overdue", "all_hands"]);
for (const r of ESCALATION_RULES) assert.equal(r.when, SETTINGS[r.level], r.level);
assert.deepEqual(ESCALATION_RULES.map((r) => r.short), LADDER);
assert.ok(ESCALATION_RULES.every((r) => r.guide.startsWith(`${r.label}:`)));
console.log("escalation-rules: all checks passed");
