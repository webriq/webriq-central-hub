// Task 662 — run: npx tsx _docs/task/662-notification-types.check.ts
import assert from "node:assert/strict";
import { NOTIFICATION_TYPES, preferenceKeyFor } from "../../src/lib/notifications/types";

assert.equal(preferenceKeyFor("hr_whos_out"), "hr_whos_out");
assert.equal(preferenceKeyFor("hr_leave_work_at_risk"), "hr_leave_work_at_risk");
assert.equal(preferenceKeyFor("programme_reminder_kickoff_due"), "programme_reminder_", "prefix family maps to one key");
assert.equal(preferenceKeyFor("hr_whos_out_extra"), null, "exact types don't prefix-match");
assert.equal(preferenceKeyFor("password_reset"), null, "types outside the catalog are never mutable");
assert.equal(new Set(NOTIFICATION_TYPES.map((e) => e.type)).size, NOTIFICATION_TYPES.length, "no duplicate keys");
assert.ok(NOTIFICATION_TYPES.every((e) => e.type.length <= 64), "fits event_type");
console.log("662 notification-types: all checks pass");
