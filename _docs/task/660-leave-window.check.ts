// Task 660 — the assignee on-leave lookup window (D1, A-3). Run: npx tsx _docs/task/660-leave-window.check.ts
import assert from "node:assert/strict";
import { leaveWindow } from "../../src/app/(hub)/projects/_shared/_use-leaves-in-window";

const T = "2026-12-10";
assert.deepEqual(leaveWindow(null, T), { from: T, to: T }, "no due date → today only");
assert.deepEqual(leaveWindow("", T), { from: T, to: T }, "empty due (form) → today only");
assert.deepEqual(leaveWindow("2026-12-17", T), { from: T, to: "2026-12-17" }, "due date → today..due");
assert.deepEqual(leaveWindow("2026-12-17T19:00", T), { from: T, to: "2026-12-17" }, "datetime-local value is cut to the date");
assert.deepEqual(leaveWindow("2026-12-01", T), { from: T, to: T }, "overdue → today only");
assert.deepEqual(leaveWindow("2027-12-31", T), { from: T, to: "2027-03-19" }, "capped at today + 99 days (route limit 100)");
console.log("660 leave window: all checks pass");
