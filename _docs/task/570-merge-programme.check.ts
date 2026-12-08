// Task 570 — pure-logic checks for "project merge never moves or folds programme rows". Run: npx tsx _docs/task/570-merge-programme.check.ts
import assert from "node:assert/strict";
import { buildPlan, type ProjectData, type TaskRow } from "../../src/lib/projects/merge/plan";
import { buildProgrammeMaps, type ProgrammeIndex } from "../../src/lib/projects/merge/programme";
import { runContainers, runTasks } from "../../src/lib/projects/merge/execute-tasks";
import type { Ctx } from "../../src/lib/projects/merge/execute-ctx";

const idx = (prefix: string, phases: number[], extra: { del: [number, string][] } = { del: [] }): ProgrammeIndex => ({
  phases: phases.map((n) => ({ id: `${prefix}P${n}`, phase_number: n })),
  deliverables: extra.del.map(([n, key]) => ({ id: `${prefix}D${n}${key}`, phase_id: `${prefix}P${n}`, deliverable_key: key, name: `Deliverable ${key}` })),
});
const empty = { tasks: [], tasklists: [], milestones: [], tickets: [], folders: [], files: [], logs: [], memberIds: [], noteCount: 0, runningTimers: [] };
const t = (id: string, title: string, o: Partial<TaskRow> = {}): TaskRow => ({ id, title, status: "todo", parent_task_id: null, tasklist_id: null, milestone_id: null, kind: "task", checklist_key: null, ...o });

// ── identity maps ──
const sp = idx("s", [1, 2, 3, 6], { del: [[2, "a"], [2, "b"], [3, "a"], [6, "x"]] });
const tp = idx("t", [1, 2, 3], { del: [[2, "a"], [3, "a"], [3, "z"]] });
const maps = buildProgrammeMaps(sp, tp);
assert.equal(maps.phase.get("sP2"), "tP2", "same phase_number → target phase");
assert.equal(maps.phase.get("sP6"), null, "no phase_number 6 on the target → unlinked");
assert.equal(maps.deliverable.get("sD2a"), "tD2a", "same (phase_number, key)");
assert.equal(maps.deliverable.get("sD2b"), null, "key only on the source → unlinked");
assert.equal(maps.deliverable.get("sD6x"), null, "deliverable of a phase the target lacks → unlinked");
assert.equal(maps.deliverable.get("sD3a"), "tD3a");
assert.equal(buildProgrammeMaps(sp, undefined).phase.get("sP2"), null, "target without a programme → everything unlinked");
assert.equal(buildProgrammeMaps(undefined, tp).phase.size, 0);
const sameKeyOtherPhase = buildProgrammeMaps(idx("s", [2], { del: [[2, "a"]] }), idx("t", [2, 3], { del: [[3, "a"]] }));
assert.equal(sameKeyOtherPhase.deliverable.get("sD2a"), null, "same key under a different phase_number never matches");

// ── plan: warnings ──
const proj = (id: string, programme?: ProgrammeIndex): ProjectData => ({ ...empty, id, name: id, customerId: "C", hasProgramme: !!programme?.phases.length, programme });
const both = buildPlan(proj("S", sp), proj("T", tp));
assert.ok(both.headsUp.some((h) => h.tone === "warn" && /Both projects have a programme timeline/.test(h.text) && /Phase 1 checklist/.test(h.text) && /lose that link/.test(h.text)), "both: warning with the task rule");
const srcOnly = buildPlan(proj("S", sp), proj("T"));
assert.ok(srcOnly.headsUp.some((h) => /source has a programme timeline and the target does not/.test(h.text)), "source only: warning");
assert.equal(buildPlan(proj("S"), proj("T", tp)).headsUp.length, 0, "target only: no warning");
assert.equal(buildPlan(proj("S"), proj("T")).headsUp.length, 0, "neither: no warning");
assert.equal(buildPlan(proj("S", sp), proj("T", tp)).blocked, false, "a programme never blocks a merge");

// ── plan: programme deliverable names still key task-duplicate matching (they are not containers any more) ──
const dupS: ProjectData = { ...proj("S", idx("s", [2], { del: [[2, "a"]] })), tasks: [t("s1", "Write copy", { tasklist_id: "sD2a" })] };
const dupT: ProjectData = { ...proj("T", idx("t", [2], { del: [[2, "a"]] })), tasks: [t("t1", "Write copy", { tasklist_id: "tD2a" }), t("t2", "Write copy")] };
const dupPlan = buildPlan(dupS, dupT);
assert.equal(dupPlan.findings.find((f) => f.id === "task:s1")?.matchId, "t1", "matches the task in the same-named programme list, not the unlisted one");
assert.ok(!dupPlan.findings.some((f) => f.entity === "tasklist" || f.entity === "milestone"), "programme rows never appear as tasklist/milestone findings");

// ── executor: the two container steps + task steps through a recording db ──
type Call = { table: string; patch: Record<string, unknown>; col: string; vals: string[] };
async function run(src: ProjectData, tgt: ProjectData, decisions: Record<string, string> = {}) {
  const calls: Call[] = [];
  const db = { from: (table: string) => ({ update: (patch: Record<string, unknown>) => ({
    in: (col: string, vals: string[]) => { calls.push({ table, patch, col, vals }); return Promise.resolve({ error: null }); },
    eq: (col: string, v: string) => { calls.push({ table, patch, col, vals: [v] }); return Promise.resolve({ error: null }); },
  }) }) };
  const plan = buildPlan(src, tgt);
  const ctx = { db, src, tgt, plan, decisions, emit: () => {}, sum: { moved: 0, merged: 0, skipped: 0 }, findings: new Map(plan.findings.map((f) => [f.id, f])), foldTasks: new Map(), tasksLeft: new Set<string>(), programme: buildProgrammeMaps(src.programme, tgt.programme) } as unknown as Ctx;
  const lists = await runContainers(ctx, "tasklists", "tasklists", "tasklist", src.tasklists);
  const ms = await runContainers(ctx, "milestones", "milestones", "milestone", src.milestones);
  await runTasks(ctx, lists, ms);
  return { calls, ctx };
}
async function main() {
const S: ProjectData = { ...proj("S", sp), milestones: [{ id: "sM", name: "Launch", status: "open" }], tasklists: [{ id: "sL", name: "Backlog" }],
  tasks: [
    t("a", "linked ok", { tasklist_id: "sD2a", milestone_id: "sP2" }),
    t("b", "no target deliverable", { tasklist_id: "sD2b", milestone_id: "sP2" }),
    t("c", "phase missing on target", { tasklist_id: "sD6x", milestone_id: "sP6" }),
    t("d", "plain", { tasklist_id: "sL", milestone_id: "sM" }),
    t("e", "checklist, target has key", { kind: "checklist", checklist_key: "k1", milestone_id: "sP1" }),
    t("f", "checklist, target lacks key", { kind: "checklist", checklist_key: "k2", milestone_id: "sP1" }),
  ] };
const T: ProjectData = { ...proj("T", tp), tasks: [t("tc", "chk", { kind: "checklist", checklist_key: "k1" })] };
const { calls, ctx } = await run(S, T);
const programmeIds = new Set([...sp.phases.map((p) => p.id), ...sp.deliverables.map((d) => d.id), ...tp.phases.map((p) => p.id), ...tp.deliverables.map((d) => d.id)]);
assert.ok(calls.every((c) => !c.vals.some((v) => programmeIds.has(v)) || c.table === "tasks"), "no container update ever targets a programme row");
assert.ok(calls.filter((c) => c.table === "milestones" || c.table === "tasklists").every((c) => !c.vals.some((v) => programmeIds.has(v))));
assert.ok(calls.every((c) => !Object.values(c.patch).some((v) => typeof v === "string" && /^s[PD]/.test(v))), "no moved task keeps a source programme container id");
const upd = (id: string) => calls.find((c) => c.table === "tasks" && c.vals.includes(id))?.patch;
assert.deepEqual(upd("a"), { project_id: "T", tasklist_id: "tD2a", milestone_id: "tP2" }, "a: re-pointed at the matching target phase + deliverable");
assert.deepEqual(upd("b"), { project_id: "T", tasklist_id: null, milestone_id: "tP2" }, "b: deliverable unlinked, phase re-pointed");
assert.deepEqual(upd("c"), { project_id: "T", tasklist_id: null, milestone_id: null }, "c: both unlinked");
assert.deepEqual(upd("d"), { project_id: "T", tasklist_id: "sL", milestone_id: "sM" }, "d: ordinary containers move with their task (and are moved themselves)");
assert.equal(upd("e"), undefined, "e: checklist stays on the source (target has the key)");
assert.equal(upd("f"), undefined, "f: checklist stays on the source (target lacks the key) — never a dangling reference");
assert.ok(ctx.tasksLeft.has("e") && ctx.tasksLeft.has("f"));

// ── keep-both can't reach a programme row: a stale/forged decision for a programme id is inert ──
const forged = await run(S, T, { "milestone:sP3": "keep-both", "milestone:sP2": "keep-both", "tasklist:sD2a": "keep-both", "milestone:sP1": "move" });
assert.deepEqual(forged.calls, calls, "forged decisions on programme ids change nothing");
assert.ok(!forged.calls.some((c) => (c.table === "milestones" || c.table === "tasklists") && c.vals.some((v) => programmeIds.has(v))));
}
main().then(() => console.log("570 checks OK"), (e) => { console.error(e); process.exit(1); });
