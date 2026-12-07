// Task 509d PR 1 — no-regression check for the tasks delete/move/assign keys and timelogs.view_all (API, page and UI keys).
// Run: npx tsx _docs/task/509d-tasks-permissions.check.ts
// The old rules are copied VERBATIM from the code they replaced; the catalog defaults must give the same answer for
// every role (including null and unknown) × creator flag × key.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, validateCell } from "@/lib/permissions/catalog";
import { defaultPermissions, hasPermission, mergePermissions } from "@/lib/permissions/can";
import { getTaskEditPermission } from "@/lib/tasks/permissions";

// ── Old rules, verbatim ──
// Before 509d, delete / move / assign all rode on the edit tier: getTaskEditPermission().canEditDetails =
// tasks.edit (pm all, developer own = creator). The DELETE route had no API check; RLS (pm_write admin/SA/pm,
// tasks_developer_delete = creator, migration 111) was the gate, and the UI used canEditDetails.
const oldEdit = (role: string | null, creator: boolean) => role === "admin" || role === "super_admin" || role === "pm" || (role === "developer" && creator);
const OLD_VIEW_ALL = ["admin", "super_admin", "pm", "hr"]; // v2/time-logs VIEW_ALL_ROLES, _time-logs-content, _time-logs-tab
const OLD_LIST_CREATE = ["admin", "super_admin", "pm"]; // LIST_CREATE_ROLES (task move by phase)
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];
const TASK_KEYS = ["tasks.delete", "tasks.move", "tasks.assign"] as const;
const ALL_KEYS = [...TASK_KEYS, "timelogs.view_all"];

// ── Catalog ──
for (const k of ALL_KEYS) assert.ok(PERMISSIONS.some((p) => p.key === k), `catalog has ${k}`);
for (const k of TASK_KEYS) assert.deepEqual([...PERMISSIONS.find((p) => p.key === k)!.scopes], ["all", "own", "none"]);

// ── Equivalence: role × creator × delete/move/assign (54 cells) ──
let cells = 0;
for (const role of ROLES) for (const creator of [true, false]) {
  const perm = getTaskEditPermission(role, "u1", { created_by: creator ? "u1" : "u2", assignees: ["u1"] }, defaultPermissions(role));
  const old = oldEdit(role, creator);
  assert.equal(perm.canDelete, old, `canDelete role=${role} creator=${creator}`);
  assert.equal(perm.canMove, old, `canMove role=${role} creator=${creator}`);
  assert.equal(perm.canAssign, old, `canAssign role=${role} creator=${creator}`);
  assert.equal(perm.canEditDetails, old, `canEditDetails unchanged role=${role} creator=${creator}`);
  cells += 3;
}
// ── Equivalence: time logs view-all (9 cells) and the phase-list rule (9 cells) ──
for (const role of ROLES) {
  assert.equal(defaultPermissions(role).full || hasPermission(defaultPermissions(role), "timelogs.view_all") && defaultPermissions(role).rows["timelogs.view_all"]?.scope === "all",
    !!role && OLD_VIEW_ALL.includes(role), `timelogs.view_all=all role=${role}`);
  assert.equal(hasPermission(defaultPermissions(role), "projects.manage_tasklists"), !!role && OLD_LIST_CREATE.includes(role), `manage_tasklists vs LIST_CREATE_ROLES role=${role}`);
  cells += 2;
}
assert.equal(defaultPermissions("developer").rows["timelogs.view_all"].scope, "own", "developer default = own (own rows; PR 2 adds assigned-task rows)");

// ── Seed: migration 210 carries 20 rows = catalog defaults ──
const sql = readFileSync("supabase/migrations/210_role_permissions_tasks_seed.sql", "utf8");
const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, ALL_KEYS.length * CONFIG_ROLES.length);
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded key in catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}

// ── Stored rows: narrowing takes effect independently per key; no rows = defaults; admin ignores rows ──
const task = { created_by: "u1", assignees: ["u1"] };
const pmNoDelete = mergePermissions("pm", [{ action: "tasks.delete", scope: "none", params: null }]);
const p1 = getTaskEditPermission("pm", "u1", task, pmNoDelete);
assert.deepEqual([p1.canDelete, p1.canMove, p1.canAssign, p1.canEditDetails], [false, true, true, true], "delete narrowed alone");
const pmNoAssign = getTaskEditPermission("pm", "u1", task, mergePermissions("pm", [{ action: "tasks.assign", scope: "none", params: null }]));
assert.deepEqual([pmNoAssign.canDelete, pmNoAssign.canMove, pmNoAssign.canAssign], [true, true, false], "assign narrowed alone");
const devNoMove = getTaskEditPermission("developer", "u1", task, mergePermissions("developer", [{ action: "tasks.move", scope: "none", params: null }]));
assert.deepEqual([devNoMove.canDelete, devNoMove.canMove, devNoMove.canAssign, devNoMove.canEditDetails], [true, false, true, true], "developer move narrowed alone");
const devOthers = getTaskEditPermission("developer", "u1", { created_by: "u2", assignees: ["u1"] }, defaultPermissions("developer"));
assert.deepEqual([devOthers.canDelete, devOthers.canMove, devOthers.canAssign, devOthers.canChangeStatus], [false, false, false, true], "developer assignee on someone else's task: status only");
assert.equal(getTaskEditPermission("admin", "u1", { created_by: "u2", assignees: null }, mergePermissions("admin", [{ action: "tasks.delete", scope: "none", params: null }])).canDelete, true, "admin ignores stored rows");
assert.equal(hasPermission(mergePermissions("hr", [{ action: "timelogs.view_all", scope: "none", params: null }]), "timelogs.view_all"), false, "hr narrowed to own");
assert.equal(hasPermission(mergePermissions("pm", []), "timelogs.view_all"), true, "no stored rows → default");

// ── Narrow-only in PR 1: no ceilings, no RLS gate ──
for (const k of ALL_KEYS) {
  const def = PERMISSIONS.find((p) => p.key === k) as { ceiling?: unknown; rlsGated?: unknown };
  assert.equal(def.ceiling, undefined, `${k} has no ceiling yet (PR 2)`);
  assert.equal(def.rlsGated, undefined, `${k} not rlsGated yet (PR 2)`);
  for (const r of GRID_ROLES) {
    assert.equal(validateCell(k, r, PERMISSIONS.find((p) => p.key === k)!.defaults[r], null), null, `default valid: ${r} ${k}`);
  }
}
assert.match(validateCell("tasks.delete", "marketing", "all", null)!, /beyond "none"/);
assert.match(validateCell("tasks.delete", "developer", "all", null)!, /beyond "own"/);
assert.match(validateCell("timelogs.view_all", "developer", "all", null)!, /beyond "own"/);
assert.match(validateCell("timelogs.view_all", "marketing", "own", null)!, /beyond "none"/);
assert.equal(validateCell("timelogs.view_all", "hr", "none", null), null);

// ── Wiring ──
const read = (f: string) => readFileSync(f, "utf8");
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
assert.ok(!walk("src").some((f) => /\.(ts|tsx)$/.test(f) && /LIST_CREATE_ROLES/.test(read(f)) && !/\/\/ .*LIST_CREATE_ROLES/.test(read(f).split("\n").filter((l) => /LIST_CREATE_ROLES/.test(l)).join("\n"))), "LIST_CREATE_ROLES is gone (comments aside)");
const move = read("src/app/api/v2/tasks/[taskId]/move/route.ts");
assert.ok(move.includes('"projects.manage_tasklists"') && move.includes("perm.canMove") && !move.includes("perm.canEditDetails"), "move route uses canMove + manage_tasklists");
const task_route = read("src/app/api/v2/tasks/[taskId]/route.ts");
assert.ok(task_route.includes("perm.canDelete") && task_route.includes("perm.canAssign"), "task route names canDelete and canAssign");
const del = task_route.slice(task_route.indexOf("export async function DELETE"));
assert.ok(del.indexOf("perm.canDelete") < del.indexOf(".delete()"), "DELETE checks the key before deleting");
assert.ok(/deleted\.length === 0[\s\S]*status: 403/.test(del), "DELETE answers 403, not {ok:true}, when RLS filtered the row");
assert.ok(del.includes("asTestRole("), "DELETE runs asTestRole (Test Users act as pm on test projects)");
const patch = task_route.slice(task_route.indexOf("export async function PATCH"), task_route.indexOf("export async function DELETE"));
assert.ok(patch.includes('f === "assignees" ? !perm.canAssign'), "PATCH assignees needs canAssign");
assert.ok(!/if \(perm\.canEditDetails\) \{[\s\S]*"assignees" in body[\s\S]*if \("labels" in body\)/.test(patch), "assignees is no longer inside the edit-details block");
const uiNeeds: Record<string, string[]> = {
  "src/app/(hub)/projects/_shared/_list-view.tsx": ["canMove", "canDelete"],
  "src/app/(hub)/projects/_shared/_task-row.tsx": ["perm.canAssign"],
  "src/app/(hub)/projects/_shared/_task-subtasks.tsx": ["canDelete"],
  "src/app/(hub)/projects/[classification]/[projectId]/tasks/[taskId]/_task-detail.tsx": ["perm.canDelete", "perm.canMove"],
  "src/app/(hub)/projects/legacy/[projectId]/tasks/[taskId]/_task-detail.tsx": ["perm.canDelete", "perm.canMove"],
  "src/app/(hub)/projects-old/[projectId]/tasks/[taskId]/_task-detail.tsx": ["perm.canDelete"],
  "src/app/(hub)/projects-old/[projectId]/_list-view.tsx": ["perm.canAssign"],
};
for (const [f, needles] of Object.entries(uiNeeds)) for (const n of needles) assert.ok(read(f).includes(n), `${f} uses ${n}`);
const tl = read("src/app/api/v2/time-logs/route.ts");
assert.ok(tl.includes('"timelogs.view_all"') && !/VIEW_ALL_ROLES/.test(tl), "v2/time-logs GET uses timelogs.view_all");
for (const f of ["src/app/(hub)/dashboard/timelogs/_time-logs-content.tsx", "src/app/(hub)/projects/_shared/_time-logs-tab.tsx"]) {
  assert.ok(read(f).includes('"timelogs.view_all"') && !/VIEW_ALL_ROLES/.test(read(f)), `${f} uses timelogs.view_all`);
}
// Locked / untouched in PR 1: marketing/client stay refused by the time-log API, source visibility stays hard-coded.
assert.ok(/role === "client" \|\| role === "marketing"/.test(tl), "time-log API still refuses marketing/client");
assert.ok(read("src/app/api/v2/tasks/[taskId]/time-logs/route.ts").includes("SOURCE_VISIBLE_ROLES"), "source visibility stays hard-coded (509e)");

console.log(`509d tasks permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows)`);
