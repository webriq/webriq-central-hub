// Task 430 PR D — code side of migration 249 (the old tasks.milestone_id / tasks.tasklist_id columns go). Run: node_modules/.bin/tsx _docs/task/430d-contract.check.ts
// Proves, statically: (1) no src file touches the old TASKS columns: every file that still names milestone_id / tasklist_id is on a pinned list and
// is a view-row shape (lists: project_deliverables.phase_id as milestone_id), an input alias, a response alias or a comment; (2) the `tasks` types
// have neither old key nor old FK; (3) every route that returns raw task rows to a client puts both name pairs on them (so clients keep seeing the
// old names after 249); (4) the alias helper gives both pairs from a row that only has the new names. The DB side is the harness
// _docs/task/430-249-contract.sql-check.sh.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { withTaskAliases } from "../../src/lib/tasks/work-breakdown-names";

const ROOT = join(__dirname, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(e)) out.push(p); }
  return out;
}
let n = 0;
const t = (name: string, f: () => void) => { try { f(); n++; console.log(`ok   ${name}`); } catch (e) { console.log(`FAIL ${name}`); throw e; } };

// The 26 files that may still name the old words, each with its kind. A new file (or a file that stops being one of these) must be looked at.
const VIEW_ROW = [ // list rows in the tasklists-view shape (milestone_id = the list's phase), or the code that builds / converts them
  "src/app/(hub)/projects/_shared/_milestone-swimlane.tsx", "src/app/(hub)/projects-old/[projectId]/_milestone-swimlane.tsx",
  "src/app/(hub)/projects/[classification]/[projectId]/_generic-swimlane.tsx", "src/app/(hub)/projects/[classification]/[projectId]/_use-generic-realtime.ts",
  "src/app/(hub)/projects/_shared/_tasks/_task-tree.ts", "src/app/(hub)/projects/_shared/_tasks/_use-task-moves.ts", "src/app/(hub)/projects/_shared/_project-detail.tsx",
  "src/app/(hub)/projects/legacy/[projectId]/tasks/[taskId]/page.tsx", "src/app/(hub)/projects/[classification]/[projectId]/tasks/[taskId]/page.tsx",
  "src/lib/projects/work-breakdown-visibility.ts", "src/app/api/projects/[projectId]/programme/generic-deliverables/route.ts",
  "src/app/api/admin/zoho-sync/tasklists/route.ts", "src/app/api/admin/zoho-import/tasklists/route.ts",
];
const ALIAS = [ // input names accepted next to the new ones / both names written on responses
  "src/lib/tasks/work-breakdown-names.ts", "src/app/api/v2/tasks/[taskId]/route.ts", "src/app/api/v2/tasks/[taskId]/move/route.ts", "src/app/api/v2/tasks/[taskId]/subtasks/route.ts",
  "src/app/api/v2/projects/[projectId]/tasks/route.ts", "src/app/api/v2/tasklists/[tasklistId]/route.ts", "src/app/api/projects/[projectId]/programme/generic-phase/route.ts",
  "src/lib/mcp/tools/create-task.ts", "src/lib/mcp/tools/update-task.ts", "src/lib/ai/ops-chat-tools.ts",
];
const COMMENT_ONLY = ["src/lib/tasks/phase-tasklist.ts", "src/lib/projects/merge/load.ts"]; // a comment, or a `milestone_id:phase_id` select ALIAS on project_deliverables
const TYPES = "src/types/database.ts"; // the tasklists VIEW type (until 431); the tasks type must not name them

t("only the pinned 26 files name milestone_id / tasklist_id", () => {
  const found = walk(join(ROOT, "src")).filter((f) => /milestone_id|tasklist_id/.test(readFileSync(f, "utf8"))).map((f) => f.slice(ROOT.length + 1)).sort();
  const pinned = [...VIEW_ROW, ...ALIAS, ...COMMENT_ONLY, TYPES].sort();
  assert.deepEqual(found, pinned);
  assert.equal(pinned.length, 26);
});
t("no file reads or writes the old names on a tasks query: no .from(\"tasks\") statement mentions them", () => {
  // The alias files read the old names as INPUT parameters next to a tasks query, so they are skipped here; for them tsc is the proof (the tasks
  // types no longer have the keys, so a write or select of an old column does not compile).
  const skip = new Set(ALIAS.map((p) => join(ROOT, p)));
  for (const f of walk(join(ROOT, "src"))) {
    if (skip.has(f)) continue;
    const src = readFileSync(f, "utf8");
    // a statement = from("tasks") up to the next ";" (or the end of the chain); the old names must not appear inside it
    for (const m of src.matchAll(/from\("tasks"\)([\s\S]{0,600}?);/g)) assert.ok(!/(?<![a-z_])(milestone_id|tasklist_id)(?![a-z_])/.test(m[1]), `${f.slice(ROOT.length + 1)}: ${m[1].slice(0, 120)}`);
  }
});
t("the tasks table type has neither old column nor old FK (the tasklists view type keeps milestone_id until 431)", () => {
  const src = read(TYPES);
  const start = src.indexOf("      tasks: {\n        Row: {");
  const end = src.indexOf("\n      task_", start) > 0 ? Math.min(...["\n      task_", "\n      tasklists:"].map((m) => src.indexOf(m, start)).filter((i) => i > 0)) : src.length;
  const block = src.slice(start, end);
  assert.ok(block.includes("phase_id: string | null;") && block.includes("deliverable_id: string | null;") && block.includes('foreignKeyName: "tasks_phase_id_fkey"') && block.includes('foreignKeyName: "tasks_deliverable_id_fkey"'));
  assert.ok(!/milestone_id|tasklist_id/.test(block), "the tasks type must not name the old columns");
  assert.ok(/tasklists: \{\s*Row: \{[\s\S]{0,400}milestone_id: string \| null;/.test(src), "the tasklists view type is left for 431");
});
t("every route that returns raw task rows puts both name pairs on them", () => {
  const sub = read("src/app/api/v2/tasks/[taskId]/subtasks/route.ts");
  const get = sub.slice(sub.indexOf("export async function GET"), sub.indexOf("export async function POST"));
  assert.ok(get.includes("withTaskAliases(all.map(") && get.includes("withTaskAliases(data ?? [])"), "both returns of the subtasks GET are aliased");
  assert.ok(!/NextResponse\.json\((all|data)\b/.test(get.replace(/withTaskAliases\([^)]*\)/g, "")), "no raw task rows left in the subtasks GET");
  assert.ok(sub.includes("withTaskAliases(data as NonNullable<typeof data>)"), "subtasks POST");
  assert.ok(read("src/app/api/v2/projects/[projectId]/tasks/route.ts").includes("withTaskAliases(all)") && read("src/app/api/v2/projects/[projectId]/tasks/route.ts").includes("withTaskAliases(data)"));
  assert.ok(read("src/app/api/v2/projects/[projectId]/route.ts").includes("tasks: withTaskAliases(tasksRes.data ?? [])"));
  assert.ok(read("src/app/api/v2/tasks/[taskId]/route.ts").includes("withTaskAliases("));
  const mv = read("src/app/api/v2/tasks/[taskId]/move/route.ts"); assert.ok(mv.includes("withTaskAliases(data ?? [])") && mv.includes("withTaskAliases("));
});
t("the helper gives both name pairs from a row that only has the new ones (what a post-249 select * returns)", () => {
  const row = { id: "t", phase_id: "p", deliverable_id: "d", title: "x" };
  assert.deepEqual(withTaskAliases(row), { ...row, milestone_id: "p", tasklist_id: "d" });
  assert.deepEqual(withTaskAliases([row, { ...row, phase_id: null }]).map((r) => [r.milestone_id, r.tasklist_id]), [["p", "d"], [null, "d"]]);
  assert.deepEqual(withTaskAliases({ id: "t", title: "partial select" }), { id: "t", title: "partial select" }, "a row without the keys stays as it is");
});
console.log(`430 PR D contract (code side): all checks passed (${n} checks)`);
