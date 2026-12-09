// Task 587 — pure-logic checks: nulls-last due-date sort + the ?sort= header cycle.
// Run: npx tsx _docs/task/587-due-sort.check.ts
import assert from "node:assert/strict";
import { sortTasks, compareDueDate } from "../../src/lib/tasks/task-sort";
import { parseDueSort, nextDueSort } from "../../src/lib/list-filters/sort";

const t = (title: string, due_date: string | null) => ({ title, status: "open", priority: "normal", due_date });
const list = [t("none1", null), t("mid", "2026-12-10"), t("late", "2026-12-20"), t("none2", null), t("early", "2026-12-01")];

assert.deepEqual(sortTasks(list, "due_date", "asc").map((x) => x.title), ["early", "mid", "late", "none1", "none2"]);
assert.deepEqual(sortTasks(list, "due_date", "desc").map((x) => x.title), ["late", "mid", "early", "none1", "none2"]);
assert.equal(compareDueDate(null, null, "desc"), 0);
assert.ok(compareDueDate(null, "2026-01-01", "desc") > 0);
assert.ok(compareDueDate("2026-01-01", null, "asc") < 0);
// Other keys unchanged
assert.deepEqual(sortTasks(list, "title", "desc").map((x) => x.title)[0], "none2");

assert.equal(parseDueSort("due_asc"), "due_asc");
assert.equal(parseDueSort("due_desc"), "due_desc");
assert.equal(parseDueSort("garbage"), null);
assert.equal(parseDueSort(undefined), null);
assert.equal(nextDueSort(null), "due_asc");
assert.equal(nextDueSort("due_asc"), "due_desc");
assert.equal(nextDueSort("due_desc"), null);

console.log("587 due-sort checks: PASS");
