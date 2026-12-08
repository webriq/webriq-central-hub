// Task 509a — no-regression check for the projects permission keys (PR 1: API + page keys; PR 2: RLS keys + ceiling).
// Run: npx tsx _docs/task/509a-projects-permissions.check.ts
// The old hard-coded rules are copied here VERBATIM from the code they replaced; the new can()-based
// helpers must give the same answer for every role (including null and unknown) × creator × key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, validateCell, type PermissionDef } from "@/lib/permissions/catalog";
import { allows, can, defaultPermissions, hasPermission, mergePermissions } from "@/lib/permissions/can";
import { canManageProjectMembers, canSetProjectOwner } from "@/lib/programme/membership-rules";

// ── Old rules, verbatim ──
const OLD_CREATE_ROLES = ["admin", "super_admin", "marketing", "pm"]; // projects/new, projects/import, onboarding/projects(+import), _v2-listing canCreate
const OLD_DELETE_ROLES = ["admin", "pm", "super_admin"]; // v2/projects/[projectId] DELETE + archive, header, listing menus
const OLD_MERGE_ROLES = ["admin", "pm", "super_admin"]; // lib/projects/merge/auth.ts
function oldManageMembers(role: string | null, isCreator: boolean): boolean {
  if (isCreator) return true;
  return role === "super_admin" || role === "admin" || role === "pm";
}
function oldSetOwner(role: string | null, isCreator: boolean): boolean {
  if (isCreator) return true;
  return role === "super_admin" || role === "admin";
}

const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];
const PR1_KEYS = ["projects.create", "projects.delete", "projects.archive", "projects.merge", "projects.manage_members", "projects.set_owner"] as const;
const PR2_KEYS = ["projects.edit", "projects.manage_tags", "projects.manage_milestones", "projects.manage_tasklists"] as const;
const PROJECT_KEYS = [...PR1_KEYS, ...PR2_KEYS] as const;

// ── Catalog: the ten keys exist, nothing else is under projects. ──
assert.deepEqual(PERMISSIONS.filter((p) => p.key.startsWith("projects.")).map((p) => p.key).sort(), [...PROJECT_KEYS].sort());

// ── Equivalence matrix: role × key, default permissions vs the old code ──
let cells = 0;
for (const role of ROLES) {
  const perms = defaultPermissions(role);
  const staff = role === "admin" || role === "super_admin";
  const eq = (name: string, actual: boolean, expected: boolean, extra = "") => {
    assert.equal(actual, expected, `${name}: role=${role} ${extra}`);
    cells++;
  };
  eq("projects.create", hasPermission(perms, "projects.create"), !!role && OLD_CREATE_ROLES.includes(role));
  eq("projects.delete", hasPermission(perms, "projects.delete"), !!role && OLD_DELETE_ROLES.includes(role));
  eq("projects.archive (same set as delete, task 501)", hasPermission(perms, "projects.archive"), !!role && OLD_DELETE_ROLES.includes(role));
  eq("projects.merge", hasPermission(perms, "projects.merge"), !!role && OLD_MERGE_ROLES.includes(role));
  for (const isCreator of [false, true]) {
    // A null / unknown role has no profile, so it can never be a project creator in practice. Old code let
    // `isCreator` through for it; the new code denies it (documented deviation, 509a plan).
    const reachable = role !== null && role !== "intern" || staff;
    if (!reachable) {
      eq("manage_members (no profile → deny)", canManageProjectMembers(perms, isCreator), false, `creator=${isCreator}`);
      eq("set_owner (no profile → deny)", canSetProjectOwner(perms, isCreator), false, `creator=${isCreator}`);
      continue;
    }
    eq("projects.manage_members", canManageProjectMembers(perms, isCreator), oldManageMembers(role, isCreator), `creator=${isCreator}`);
    eq("projects.set_owner", canSetProjectOwner(perms, isCreator), oldSetOwner(role, isCreator), `creator=${isCreator}`);
  }
}

// ── Seeds: migration 200 = the PR1 keys (30 rows); migration 201 = all ten keys (50 rows), so 200 ⊂ 201 ──
const seedRows = (file: string) => {
  const sql = readFileSync(`supabase/migrations/${file}`, "utf8");
  const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
  return [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
};
const seeded = seedRows("200_role_permissions_projects_seed.sql");
const seeded201 = seedRows("201_projects_rls_my_permission.sql");
assert.equal(seeded.length, PR1_KEYS.length * CONFIG_ROLES.length);
assert.equal(seeded201.length, PROJECT_KEYS.length * CONFIG_ROLES.length);
for (const [rows, label] of [[seeded, "200"], [seeded201, "201"]] as const) {
  for (const row of rows) {
    const def = PERMISSIONS.find((p) => p.key === row.action);
    assert.ok(def, `seeded key in catalog: ${row.action}`);
    assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `${label} seed ${row.role} ${row.action}`);
  }
}
for (const row of seeded) assert.ok(seeded201.some((r) => r.role === row.role && r.action === row.action && r.scope === row.scope), `201 repeats 200's row ${row.role} ${row.action}`);

// ── Stored rows: narrowing takes effect; a missing table keeps the defaults ──
const pmNarrow = mergePermissions("pm", [
  { action: "projects.delete", scope: "none", params: null },
  { action: "projects.manage_members", scope: "own", params: null },
]);
assert.equal(hasPermission(pmNarrow, "projects.delete"), false, "pm narrowed: no delete");
assert.equal(hasPermission(pmNarrow, "projects.archive"), true, "archive is independent of delete");
assert.equal(canManageProjectMembers(pmNarrow, false), false, "pm narrowed to own: not on others' projects");
assert.equal(canManageProjectMembers(pmNarrow, true), true, "pm narrowed to own: on projects they created");
const devNone = mergePermissions("developer", [{ action: "projects.manage_members", scope: "none", params: null }]);
assert.equal(canManageProjectMembers(devNone, true), false, "developer none: even the creator loses it");
assert.equal(canManageProjectMembers(mergePermissions("admin", [{ action: "projects.manage_members", scope: "none", params: null }]), false), true, "admin ignores stored rows");
assert.equal(canManageProjectMembers(mergePermissions("marketing", []), true), true, "no stored rows → default (creator)");

// ── Ceiling: widening depends on the key. RLS-gated keys wait for migration 201 (the `rlsConverted` probe). ──
const widenErr = (k: string, r: string, scope: string, rls: boolean) => validateCell(k, r, scope, null, rls);
// Narrow-only keys (no ceiling): merge.
assert.match(widenErr("projects.merge", "developer", "all", true)!, /Can't widen/, "merge never widens, even with 201");
// RLS-gated keys: refused until 201, accepted after, with a message that says why.
for (const k of ["projects.create", "projects.edit", "projects.manage_tags", "projects.delete", "projects.archive"]) {
  assert.match(widenErr(k, "developer", "all", false)!, /until migration 201 is applied/, `${k}: widening waits for 201`);
  assert.equal(widenErr(k, "developer", "all", true), null, `${k}: widening allowed once 201 is applied`);
}
// Keys enforced only in code (adminClient writes): widening is allowed right away; set_owner pm up to `all` (E2).
assert.equal(widenErr("projects.set_owner", "pm", "all", false), null, "E2: pm set_owner may be widened to all");
assert.equal(widenErr("projects.manage_members", "developer", "all", false), null);
assert.equal(defaultPermissions("pm").rows["projects.set_owner"].scope, "own", "E2: the default stays own");
// hr can't read milestones / task lists, so those never widen to hr.
for (const k of ["projects.manage_milestones", "projects.manage_tasklists"]) {
  assert.match(widenErr(k, "hr", "all", true)!, /Can't widen/, `${k}: not for hr`);
  assert.equal(widenErr(k, "marketing", "all", true), null);
}
// E1: tags default to pm + marketing.
assert.equal(hasPermission(defaultPermissions("marketing"), "projects.manage_tags"), true);
assert.equal(hasPermission(defaultPermissions("developer"), "projects.manage_tags"), false);
// Narrowing is always valid; the defaults are always valid, before and after 201.
assert.equal(validateCell("projects.manage_members", "pm", "none", null), null);
assert.equal(validateCell("projects.create", "marketing", "none", null), null);
assert.equal(validateCell("projects.set_owner", "pm", "own", null, false), null, "set_owner own is valid");
for (const rls of [false, true]) for (const r of GRID_ROLES) for (const k of PROJECT_KEYS) {
  const def = PERMISSIONS.find((p) => p.key === k)!;
  assert.equal(validateCell(k, r, def.defaults[r], null, rls), null, `default valid: ${r} ${k} rls=${rls}`);
}
// Every ceiling is at least the default (a ceiling below the default would reject the default).
for (const def of (PERMISSIONS as readonly PermissionDef[]).filter((p) => p.ceiling)) for (const r of CONFIG_ROLES) {
  const rank = { none: 0, own: 1, member: 2, all: 3 } as const;
  assert.ok(rank[def.ceiling![r]] >= rank[def.defaults[r]], `ceiling >= default: ${def.key} ${r}`);
  assert.ok(def.scopes.includes(def.ceiling![r]), `ceiling is a scope of the key: ${def.key} ${r}`);
}
// Keys outside projects.* are untouched: still narrow-only (tasks.* got ceilings in 509d PR 2, tickets.* in 509e; mcp.* and nav.* are still narrow-only).
assert.match(validateCell("mcp.tasks_manage", "developer", "all", null, true)!, /Can't widen/);
assert.equal(allows(can(defaultPermissions("pm"), "projects.set_owner"), { own: false }), false);

console.log(`509a projects permissions: all checks passed (${cells} equivalence cells, ${seeded.length} + ${seeded201.length} seed rows)`);
