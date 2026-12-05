// Task 509a — no-regression check for the projects permission keys (PR 1: API + page keys).
// Run: npx tsx _docs/task/509a-projects-permissions.check.ts
// The old hard-coded rules are copied here VERBATIM from the code they replaced; the new can()-based
// helpers must give the same answer for every role (including null and unknown) × creator × key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, validateCell } from "@/lib/permissions/catalog";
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
const PROJECT_KEYS = ["projects.create", "projects.delete", "projects.archive", "projects.merge", "projects.manage_members", "projects.set_owner"] as const;

// ── Catalog: the six keys exist, nothing else is under projects. ──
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

// ── Seeds: migration 200 = catalog defaults for the projects keys (30 rows) ──
const sql = readFileSync("supabase/migrations/200_role_permissions_projects_seed.sql", "utf8");
const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, PROJECT_KEYS.length * CONFIG_ROLES.length);
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded key in catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}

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

// ── Narrow-only: widening is rejected, defaults are valid ──
assert.match(validateCell("projects.delete", "developer", "all", null)!, /Can't widen/);
assert.match(validateCell("projects.create", "hr", "all", null)!, /Can't widen/);
assert.match(validateCell("projects.set_owner", "pm", "all", null)!, /Can't widen/, "pm set_owner default is own");
assert.match(validateCell("projects.manage_members", "developer", "all", null)!, /Can't widen/);
assert.equal(validateCell("projects.manage_members", "pm", "none", null), null);
assert.equal(validateCell("projects.create", "marketing", "none", null), null);
for (const r of GRID_ROLES) for (const k of PROJECT_KEYS) {
  const def = PERMISSIONS.find((p) => p.key === k)!;
  assert.equal(validateCell(k, r, def.defaults[r], null), null, `default valid: ${r} ${k}`);
}
assert.equal(allows(can(defaultPermissions("pm"), "projects.set_owner"), { own: false }), false);

console.log(`509a projects permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows)`);
