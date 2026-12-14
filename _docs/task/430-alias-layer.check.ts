// Task 430 PR A — pure check for the work-breakdown alias layer (src/lib/tasks/work-breakdown-names.ts) and its wiring.
// Run: npx tsx _docs/task/430-alias-layer.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readDeliverableId, readPhaseId, withDeliverableAliases, withTaskAliases } from "@/lib/tasks/work-breakdown-names";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

// ── Input: phase ──
assert.deepEqual(readPhaseId({}), { has: false, value: null, raw: undefined, conflict: false }, "neither name: nothing to write");
assert.equal(readPhaseId(undefined).has, false);
assert.equal(readPhaseId(null).has, false);
assert.equal(readPhaseId({ milestone_id: undefined }).has, false, "undefined = not sent");
assert.deepEqual([readPhaseId({ milestone_id: P1 }).has, readPhaseId({ milestone_id: P1 }).value], [true, P1], "old name only");
assert.deepEqual([readPhaseId({ phase_id: P1 }).has, readPhaseId({ phase_id: P1 }).value], [true, P1], "new name only");
const both = readPhaseId({ phase_id: P1, milestone_id: P1 });
assert.deepEqual([both.value, both.conflict], [P1, false], "both, same value");
const clash = readPhaseId({ phase_id: P1, milestone_id: P2 });
assert.deepEqual([clash.value, clash.conflict], [P1, true], "conflicting values: the new name wins and the conflict is flagged");
assert.equal(readPhaseId({ phase_id: P1, milestone_id: null }).value, P1, "new wins over an old null");
assert.equal(readPhaseId({ phase_id: null, milestone_id: P2 }).value, null, "new null wins over an old id (clears)");
for (const clear of [null, ""]) {
  for (const key of ["milestone_id", "phase_id"]) {
    const r = readPhaseId({ [key]: clear });
    assert.deepEqual([r.has, r.value], [true, null], `${key}=${JSON.stringify(clear)} clears`);
  }
}
assert.equal(readPhaseId({ milestone_id: 42 }).value, null, "a non-string clears (callers validate the shape first where they did before)");
assert.equal(readPhaseId({ milestone_id: "" }).raw, "", "raw keeps what was sent (move answers 400 for \"\")");

// ── Input: deliverable ──
assert.equal(readDeliverableId({}).has, false);
assert.equal(readDeliverableId({ tasklist_id: P1 }).value, P1);
assert.equal(readDeliverableId({ deliverable_id: P1 }).value, P1);
assert.deepEqual([readDeliverableId({ deliverable_id: P1, tasklist_id: P2 }).value, readDeliverableId({ deliverable_id: P1, tasklist_id: P2 }).conflict], [P1, true]);
assert.equal(readDeliverableId({ deliverable_id: "" }).value, null);
// The two readers are independent: a phase name never satisfies the deliverable reader and vice versa.
assert.equal(readDeliverableId({ milestone_id: P1, phase_id: P1 }).has, false);
assert.equal(readPhaseId({ tasklist_id: P1, deliverable_id: P1 }).has, false);

// ── Move body: old `byPhase` rule (milestone_id present and tasklist_id absent) must be unchanged for old names, and work for new ones ──
const byPhase = (b: Record<string, unknown>) => readPhaseId(b).has && !readDeliverableId(b).has;
const oldByPhase = (b: Record<string, unknown>) => "milestone_id" in b && !("tasklist_id" in b);
for (const b of [{ milestone_id: P1 }, { milestone_id: null }, { tasklist_id: P1 }, { milestone_id: P1, tasklist_id: P2 }, {}, { milestone_id: "" }]) {
  assert.equal(byPhase(b), oldByPhase(b), `move byPhase unchanged for ${JSON.stringify(b)}`);
}
assert.equal(byPhase({ phase_id: P1 }), true, "phase_id alone moves by phase");
assert.equal(byPhase({ deliverable_id: P1 }), false, "deliverable_id alone moves by list");
assert.equal(byPhase({ phase_id: P1, deliverable_id: P2 }), false, "a deliverable wins over a phase, like tasklist_id did");

// ── Output carries both names ──
const task = { id: "t", title: "x", milestone_id: P1, tasklist_id: P2 };
assert.deepEqual(withTaskAliases(task), { ...task, phase_id: P1, deliverable_id: P2 }, "task row: both names");
assert.deepEqual(withTaskAliases({ ...task, milestone_id: null }), { ...task, milestone_id: null, phase_id: null, deliverable_id: P2 }, "null phase stays null under both names");
assert.deepEqual(withTaskAliases({ id: "t", milestone_id: P1 }), { id: "t", milestone_id: P1, phase_id: P1 }, "partial select stays partial (no invented deliverable_id)");
assert.deepEqual(withTaskAliases({ id: "t", title: "x" }), { id: "t", title: "x" }, "no phase columns: unchanged");
assert.deepEqual(withTaskAliases([task, task]).map((r) => r.phase_id), [P1, P1], "arrays");
assert.deepEqual(withTaskAliases([]), [], "empty array");
// Real columns (after migration 248): the DB value wins, even null, and is never overwritten.
assert.deepEqual(withTaskAliases({ id: "t", milestone_id: P1, phase_id: P2, tasklist_id: P1, deliverable_id: P2 }), { id: "t", milestone_id: P1, phase_id: P2, tasklist_id: P1, deliverable_id: P2 }, "existing phase_id / deliverable_id kept");
assert.equal(withTaskAliases({ milestone_id: P1, phase_id: null }).phase_id, null, "an existing null phase_id is kept too");
assert.equal(withTaskAliases({ milestone_id: P1, phase_id: P2, tasklist_id: P2 }).deliverable_id, P2, "each alias is decided independently");
assert.equal(withDeliverableAliases({ id: "d", milestone_id: P1, phase_id: P2 }).phase_id, P2, "deliverable row keeps its phase_id");
const input = { milestone_id: P1, tasklist_id: P2 };
withTaskAliases(input);
assert.deepEqual(input, { milestone_id: P1, tasklist_id: P2 }, "does not mutate its input");
assert.deepEqual(withDeliverableAliases({ id: "d", milestone_id: P1 }), { id: "d", milestone_id: P1, phase_id: P1 }, "deliverable row: phase_id next to milestone_id");
assert.deepEqual(withDeliverableAliases([{ id: "d", milestone_id: null }]), [{ id: "d", milestone_id: null, phase_id: null }]);
assert.equal(withTaskAliases(null as never), null, "null passes through");

// ── Wiring (source scan) ──
const read = (f: string) => readFileSync(f, "utf8");
const strip = (s: string) => s.replace(/\/\/.*$/gm, "");
const WIRED: [string, string[]][] = [
  ["src/lib/mcp/tools/create-task.ts", ["readPhaseId(args)", "withTaskAliases(data)", "phase_id: z.string().uuid()"]],
  ["src/lib/mcp/tools/update-task.ts", ["readPhaseId(args)", "withTaskAliases(data)", "phase_id: z.string().uuid()"]],
  ["src/lib/ai/ops-chat-tools.ts", ["readPhaseId({ milestone_id, phase_id })", "withTaskAliases(data)", "phase_id: z.string().uuid()"]],
  ["src/app/api/v2/projects/[projectId]/tasks/route.ts", ["readPhaseId(body)", "readDeliverableId(body)", "withTaskAliases(data)", "withTaskAliases(all)"]],
  ["src/app/api/v2/projects/[projectId]/route.ts", ["withTaskAliases("]],
  ["src/app/api/v2/tasks/[taskId]/route.ts", ["readPhaseId(body)", "withTaskAliases("]],
  ["src/app/api/v2/tasks/[taskId]/move/route.ts", ["readPhaseId(body)", "readDeliverableId(body)", "withTaskAliases(", "withDeliverableAliases(createdList)"]],
  ["src/app/api/v2/tasks/[taskId]/subtasks/route.ts", ["readPhaseId(body)", "readDeliverableId(body)", "withTaskAliases(data as"]],
  ["src/app/api/v2/tasklists/[tasklistId]/route.ts", ["readPhaseId(body)", "withDeliverableAliases(data)"]],
  ["src/app/api/v2/projects/[projectId]/tasklists/route.ts", ["withDeliverableAliases(data ?? [])", "withDeliverableAliases(data)"]],
];
for (const [f, needles] of WIRED) {
  const src = strip(read(f));
  for (const n of needles) assert.ok(src.includes(n), `${f} uses ${n}`);
}
// No route still reads the old body names inline (the helper is the only place that knows both).
for (const f of ["src/app/api/v2/projects/[projectId]/tasks/route.ts", "src/app/api/v2/tasks/[taskId]/route.ts", "src/app/api/v2/tasks/[taskId]/move/route.ts", "src/app/api/v2/tasks/[taskId]/subtasks/route.ts", "src/app/api/v2/tasklists/[tasklistId]/route.ts"]) {
  assert.ok(!/body\??\.(milestone_id|tasklist_id)|"(milestone_id|tasklist_id)" in body/.test(strip(read(f))), `${f}: no inline old-name body reads`);
}
// Task 430 C1: DB writes go to the NEW columns only (the 248 mirror fills the old ones) and selects ask for the new names (the helper emits the old ones).
assert.ok(/patch\.phase_id = phase\.value/.test(read("src/lib/mcp/tools/update-task.ts")), "update_task writes tasks.phase_id");
assert.ok(/phase_id: readPhaseId\(args\)\.value/.test(read("src/lib/mcp/tools/create-task.ts")), "create_task inserts tasks.phase_id");
assert.ok(/patch\.phase_id = phase\.value/.test(read("src/lib/ai/ops-chat-tools.ts")) && /phase_id: readPhaseId\(/.test(read("src/lib/ai/ops-chat-tools.ts")), "ops-chat writes tasks.phase_id");
for (const f of ["src/lib/mcp/tools/create-task.ts", "src/lib/mcp/tools/update-task.ts", "src/lib/ai/ops-chat-tools.ts"]) {
  assert.ok(!/\.select\("[^"]*milestone_id/.test(read(f)), `${f}: selects the new column names only`);
}
for (const [f, needle] of [
  ["src/app/api/v2/projects/[projectId]/tasks/route.ts", "phase_id: milestoneId,"],
  ["src/app/api/v2/projects/[projectId]/tasks/route.ts", "deliverable_id: deliverable.value,"],
  ["src/app/api/v2/tasks/[taskId]/subtasks/route.ts", "deliverable_id: deliverable.value || parent.deliverable_id"],
  ["src/app/api/v2/tasks/[taskId]/route.ts", "patch.phase_id = phase.value"],
  ["src/app/api/v2/tasklists/[tasklistId]/route.ts", 'update({ phase_id: milestoneId }).eq("deliverable_id", tasklistId)'],
  ["src/app/api/v2/tasks/[taskId]/move/route.ts", "task.deliverable_id"],
] as const) assert.ok(read(f).includes(needle), `${f}: ${needle}`);
// The programme routes take the phase through the helper as well.
for (const f of ["generic-deliverables", "generic-phase"]) assert.ok(read(`src/app/api/projects/[projectId]/programme/${f}/route.ts`).includes("readPhaseId(body)"), `programme/${f} accepts phase_id`);
const docs = read("_docs/central-hub-mcp-tools.md");
assert.ok(docs.includes("`phase_id`") && docs.includes("`milestone_id`") && docs.includes("task 430"), "MCP doc documents both names");

// C1: rows that only carry the NEW names (code selects only those; also the state after 249) get the old names back.
assert.deepEqual(withTaskAliases({ id: "t", phase_id: P1, deliverable_id: P2 }), { id: "t", phase_id: P1, deliverable_id: P2, milestone_id: P1, tasklist_id: P2 }, "new-only row: old names emitted");
assert.deepEqual(withTaskAliases({ id: "t", phase_id: null }), { id: "t", phase_id: null, milestone_id: null }, "null phase under both names");
assert.deepEqual(withTaskAliases({ id: "t", milestone_id: P1, phase_id: P2 }), { id: "t", milestone_id: P1, phase_id: P2 }, "a row with both keys is left alone");
assert.deepEqual(withTaskAliases([{ phase_id: P1 }, { phase_id: null }]).map((r) => r.milestone_id), [P1, null], "arrays of new-only rows");

console.log("430 alias layer: all checks passed");
