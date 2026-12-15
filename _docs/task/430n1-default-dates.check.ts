// Task 430 follow-up N1 — New Task modal default start/due. Run: node_modules/.bin/tsx _docs/task/430n1-default-dates.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nowDateTimeValue, taskDueDefaultValue, dueDefaultValue, addDays } from "../../src/app/(hub)/projects/_shared/_datetime-helpers";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; };
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi);
// the modal's own rule: start must not be after due (compared as "YYYY-MM-DDTHH:mm" strings)
const startAfterDue = (now: Date, due: string) => nowDateTimeValue(now) > due;

// 2026-12-14 is a Monday, 2026-12-18 a Friday
const CASES: [string, Date, string][] = [
  ["09:00 -> today 19:00 (unchanged)", at(2026, 12, 14, 9, 0), "2026-12-14T19:00"],
  ["18:59 -> today 19:00 (unchanged)", at(2026, 12, 14, 18, 59), "2026-12-14T19:00"],
  ["19:00 -> tomorrow 19:00", at(2026, 12, 14, 19, 0), "2026-12-15T19:00"],
  ["23:30 -> tomorrow 19:00", at(2026, 12, 14, 23, 30), "2026-12-15T19:00"],
  ["Friday 20:00 -> Saturday 19:00 (the helper has no working-day rule)", at(2026, 12, 18, 20, 0), "2026-12-19T19:00"],
  ["month end 23:59 -> next month", at(2026, 12, 31, 23, 59), "2027-01-01T19:00"],
  ["00:00 -> today 19:00", at(2026, 12, 14, 0, 0), "2026-12-14T19:00"],
];
for (const [name, now, want] of CASES) {
  t(name, () => {
    const due = taskDueDefaultValue(null, now);
    assert.equal(due, want);
    assert.equal(startAfterDue(now, due), false, "default start is never after the default due");
  });
}
t("every minute of the day yields start <= due", () => {
  for (let m = 0; m < 24 * 60; m++) { const now = at(2026, 12, 14, Math.floor(m / 60), m % 60); assert.equal(startAfterDue(now, taskDueDefaultValue(null, now)), false, `minute ${m}`); }
});
t("before 19:00 identical to the old default", () => {
  for (let m = 0; m < 19 * 60; m++) { const now = at(2026, 12, 14, Math.floor(m / 60), m % 60); assert.equal(taskDueDefaultValue(null, now), dueDefaultValue(null).replace(/^\d{4}-\d{2}-\d{2}/, "2026-12-14")); }
});
t("a caller-supplied due date is never rolled (Calendar 'add on day', parent task)", () => {
  assert.equal(taskDueDefaultValue("2026-12-20", at(2026, 12, 14, 23, 30)), "2026-12-20T19:00");
  assert.equal(taskDueDefaultValue("2026-12-14", at(2026, 12, 14, 23, 30)), "2026-12-14T19:00");
});
t("addDays across a DST change keeps the calendar day", () => { assert.equal(addDays("2026-03-07", 1), "2026-03-08"); assert.equal(addDays("2026-03-08", 1), "2026-03-09"); assert.equal(addDays("2026-10-31", 1), "2026-11-01"); });
t("both modals use taskDueDefaultValue; the ticket modal is untouched", () => {
  for (const f of ["src/app/(hub)/projects/_shared/_create-task-modal.tsx", "src/app/(hub)/projects-old/[projectId]/_create-task-modal.tsx"]) {
    const s = readFileSync(f, "utf8");
    assert.ok(s.includes("taskDueDefaultValue(defaults.due_date)"), f);
    assert.ok(!/[^k]dueDefaultValue\(/.test(s), `${f}: no plain dueDefaultValue left`);
  }
  assert.ok(readFileSync("src/app/(hub)/projects/_shared/_create-ticket-modal.tsx", "utf8").includes("dueDefaultValue()"));
});
console.log(`430 N1 default dates: all checks passed (${n} assertions)`);
