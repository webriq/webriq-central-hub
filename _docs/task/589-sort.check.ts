// Task 589 — pure-logic checks: ?sort= parse/serialize/cycle, orderBySpec, the rank fallback, sortTasks "hours".
// Run: npx tsx _docs/task/589-sort.check.ts
import assert from "node:assert/strict";
import {
  parseListSort, serializeListSort, nextListSort, effectiveSort, TASK_SORT_KEYS, TICKET_SORT_KEYS, type ListSort,
} from "../../src/lib/list-filters/sort";
import { orderBySpec, withRankFallback, isMissingRank } from "../../src/lib/list-filters/apply-sort";
import { sortTasks } from "../../src/lib/tasks/task-sort";

// ─── parse / serialize ───────────────────────────────────────────────────────
assert.deepEqual(parseListSort("priority_asc", TASK_SORT_KEYS), { key: "priority", dir: "asc" });
assert.equal(parseListSort("severity_asc", TASK_SORT_KEYS), null, "severity is a Tickets-only key");
assert.deepEqual(parseListSort("severity_desc", TICKET_SORT_KEYS), { key: "severity", dir: "desc" });
assert.equal(parseListSort("responded_desc", TASK_SORT_KEYS), null, "responded is a Tickets-only key");
assert.equal(parseListSort("title_sideways", TASK_SORT_KEYS), null);
assert.equal(parseListSort("bogus", TICKET_SORT_KEYS), null);
assert.equal(parseListSort("created_desc", TASK_SORT_KEYS), null, "created_desc is the default");
assert.deepEqual(parseListSort("created_asc", TASK_SORT_KEYS), { key: "created", dir: "asc" });
assert.equal(serializeListSort(null), null);
assert.equal(serializeListSort({ key: "created", dir: "desc" }), null);
assert.equal(serializeListSort({ key: "project", dir: "desc" }), "project_desc");
assert.deepEqual(effectiveSort(null), { key: "created", dir: "desc" });

// ─── header cycle: first direction → reverse → default ───────────────────────
const cycle = (key: Parameters<typeof nextListSort>[1]) => {
  const out: (string | null)[] = [];
  let s: ListSort | null = null;
  for (let i = 0; i < 3; i++) { s = nextListSort(s, key); out.push(serializeListSort(s)); }
  return out;
};
assert.deepEqual(cycle("title"), ["title_asc", "title_desc", null]);
assert.deepEqual(cycle("priority"), ["priority_asc", "priority_desc", null]);
assert.deepEqual(cycle("responded"), ["responded_desc", "responded_asc", null]);
assert.deepEqual(cycle("created"), ["created_asc", null, "created_asc"]);
// Switching columns starts the new column at its first direction.
assert.deepEqual(nextListSort({ key: "title", dir: "desc" }, "due"), { key: "due", dir: "asc" });

// ─── orderBySpec ─────────────────────────────────────────────────────────────
type Call = [string, { ascending?: boolean; nullsFirst?: boolean } | undefined];
class FakeQuery { calls: Call[] = []; order(c: string, o?: Call[1]) { this.calls.push([c, o]); return this; } }
const cols = { title: ["title"], due: ["due_date", "due_time"], created: ["created_at"], responded: ["inbox(first_response_at)"] };
let q = orderBySpec(new FakeQuery(), null, cols);
assert.deepEqual(q.calls, [["created_at", { ascending: false }], ["id", { ascending: true }]]);
q = orderBySpec(new FakeQuery(), { key: "due", dir: "desc" }, cols);
assert.deepEqual(q.calls, [
  ["due_date", { ascending: false, nullsFirst: false }], ["due_time", { ascending: false, nullsFirst: false }],
  ["created_at", { ascending: false }], ["id", { ascending: true }],
]);
q = orderBySpec(new FakeQuery(), { key: "created", dir: "asc" }, cols);
assert.deepEqual(q.calls, [["created_at", { ascending: true }], ["id", { ascending: true }]]);
q = orderBySpec(new FakeQuery(), { key: "priority", dir: "asc" }, cols); // no column mapped → default order
assert.deepEqual(q.calls, [["created_at", { ascending: false }], ["id", { ascending: true }]]);

// ─── rank fallback ───────────────────────────────────────────────────────────
assert.ok(isMissingRank({ code: "42703", message: "column tasks.priority_rank does not exist" }));
assert.ok(!isMissingRank({ code: "42703", message: "column tasks.kind does not exist" }));
assert.ok(!isMissingRank({ code: "PGRST100", message: "priority_rank" }));
assert.ok(!isMissingRank(null));

// ─── sortTasks "hours" ───────────────────────────────────────────────────────
const t = (id: string, title: string, due_date: string | null) => ({ id, title, status: "open", priority: "normal", due_date });
const tasks = [t("a", "Alpha", null), t("b", "Bravo", "2026-12-10"), t("c", "Charlie", "2026-12-01"), t("d", "Delta", null)];
const hours = { a: 5, b: 2, c: 2 }; // d has none → 0
assert.deepEqual(sortTasks(tasks, "hours", "desc", undefined, hours).map((x) => x.id), ["a", "c", "b", "d"]);
assert.deepEqual(sortTasks(tasks, "hours", "asc", undefined, hours).map((x) => x.id), ["d", "c", "b", "a"]);
assert.deepEqual(sortTasks(tasks, "hours", "desc").map((x) => x.id), ["c", "b", "a", "d"], "no map → all 0 → due, then title");

// ─── sortTasks "status_alpha" (A–Z by label; legacy spellings via normalize) ───
const norm: Record<string, string> = { "In Progress": "in_progress", Closed: "closed" };
const st = (id: string, status: string) => ({ id, title: id, status, priority: "normal", due_date: null });
const byStatus = [st("1", "open"), st("2", "In Progress"), st("3", "ready_for_qa"), st("4", "Closed"), st("5", "for_client_approval")];
assert.deepEqual(sortTasks(byStatus, "status_alpha", "asc", (s) => norm[s] ?? s).map((x) => x.id), ["4", "5", "2", "1", "3"]);
assert.deepEqual(sortTasks(byStatus, "status_alpha", "desc", (s) => norm[s] ?? s).map((x) => x.id), ["3", "1", "2", "5", "4"]);
assert.deepEqual(sortTasks(byStatus, "status", "asc", (s) => norm[s] ?? s).map((x) => x.id), ["1", "2", "3", "5", "4"], "pipeline order unchanged");

(async () => {
  const runs: (ListSort | null)[] = [];
  const res = await withRankFallback({ key: "status", dir: "asc" }, async (s) => {
    runs.push(s);
    return s ? { error: { code: "42703", message: "column tickets.status_rank does not exist" } } : { error: null };
  });
  assert.equal(res.error, null);
  assert.deepEqual(runs, [{ key: "status", dir: "asc" }, null]);
  const once: (ListSort | null)[] = [];
  await withRankFallback({ key: "title", dir: "asc" }, async (s) => { once.push(s); return { error: { code: "XX000", message: "boom" } }; });
  assert.equal(once.length, 1, "only a missing *_rank column retries");
  console.log("589 sort checks: PASS");
})();
