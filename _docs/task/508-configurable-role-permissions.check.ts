// Task 508 — pure-logic checks for configurable role permissions. Run: npx tsx _docs/task/508-configurable-role-permissions.check.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { CONFIG_ROLES, GRID_ROLES, PERMISSIONS, validateCell } from "@/lib/permissions/catalog";
import { allows, can, defaultPermissions, mergePermissions, statusesOf } from "@/lib/permissions/can";
import { getTaskEditPermission } from "@/lib/tasks/permissions";
import { getTicketEditPermission } from "@/lib/tickets/permissions";
import { allowedScopesForRole, MCP_SCOPES } from "@/lib/mcp/scopes";

const ALL_ROLES = ["admin", "super_admin", ...CONFIG_ROLES] as const;

// ── Catalog shape ──
const keys = PERMISSIONS.map((p) => p.key);
assert.equal(new Set(keys).size, keys.length, "keys are unique");
for (const p of PERMISSIONS) {
  assert.match(p.key, /^[a-z]+\.[a-z_]+$/, `key format: ${p.key}`);
  for (const r of CONFIG_ROLES) assert.ok((p.scopes as readonly string[]).includes(p.defaults[r]), `${p.key}: default for ${r} is one of its scopes`);
}
// A13 — no catalog key for a locked rule.
for (const k of keys) assert.ok(!/^(users|roles|admin|test_data|credentials|zoho|cron)\./.test(k), `locked area in catalog: ${k}`);
// Every MCP scope has a catalog key.
for (const s of MCP_SCOPES) assert.ok(keys.includes(`mcp.${s.replace(/[:-]/g, "_")}` as never), `catalog key for ${s}`);

// ── Seeds = catalog defaults. Every migration from 196 on that inserts into role_permissions is read (196 = the
// base seed; the 509 areas add 200, 201, 202, ...). A later migration may repeat earlier rows (201 carries 200's,
// so apply order can't matter): repeats must agree, and the union must be exactly one row per (role, action). ──
const seedFiles = readdirSync("supabase/migrations").filter((f) => /^\d+_/.test(f) && Number.parseInt(f, 10) >= 196).sort()
  .filter((f) => readFileSync(`supabase/migrations/${f}`, "utf8").includes("insert into public.role_permissions"));
assert.ok(seedFiles.length >= 1 && seedFiles[0].startsWith("196_"), "base seed migration found");
const byCell = new Map<string, { role: string; action: string; scope: string; params: unknown }>();
for (const f of seedFiles) {
  const sql = readFileSync(`supabase/migrations/${f}`, "utf8");
  const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
  for (const m of block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', (null|'(.*?)'::jsonb)\)/g)) {
    const row = { role: m[1], action: m[2], scope: m[3], params: m[5] ? JSON.parse(m[5]) : null };
    const prev = byCell.get(`${row.role}:${row.action}`);
    if (prev) assert.deepEqual(prev, row, `${f} repeats ${row.role} ${row.action} with a different value`);
    byCell.set(`${row.role}:${row.action}`, row);
  }
}
const seeded = [...byCell.values()];
assert.equal(seeded.length, PERMISSIONS.length * CONFIG_ROLES.length, "one seed row per (role, action)");
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded action is in the catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed scope ${row.role} ${row.action}`);
  const def2 = def as { params?: { statuses: readonly string[] } };
  assert.deepEqual(row.params, def2.params ? { statuses: [...def2.params.statuses] } : null, `seed params ${row.role} ${row.action}`);
}

// ── allows() truth table ──
for (const own of [true, false]) for (const member of [true, false]) {
  assert.equal(allows("all", { own, member }), true);
  assert.equal(allows("none", { own, member }), false);
  assert.equal(allows("own", { own, member }), own);
  assert.equal(allows("member", { own, member }), member);
}

// ── A6/A7/A8 no regression: defaults == the hard-coded logic this task replaced ──
// Verbatim copies of the pre-508 rules.
function oldTask(role: string, isCreator: boolean, isAssignee: boolean) {
  if (role === "admin" || role === "pm" || role === "super_admin") return { e: true, c: true, v: "all", t: false, s: true };
  if (role !== "developer") return { e: false, c: false, v: [], t: false, s: false };
  if (isCreator) return { e: true, c: true, v: "all", t: isAssignee, s: true };
  if (isAssignee) return { e: false, c: true, v: ["in_progress", "ready_for_qa"], t: true, s: true };
  return { e: false, c: false, v: [], t: false, s: false };
}
const ME = "u1";
for (const role of ALL_ROLES) for (const isCreator of [true, false]) for (const isAssignee of [true, false]) {
  const row = { created_by: isCreator ? ME : "other", assignees: isAssignee ? [ME] : [] };
  const t = getTaskEditPermission(role, ME, row, defaultPermissions(role));
  const o = oldTask(role, isCreator, isAssignee);
  assert.deepEqual(
    { e: t.canEditDetails, c: t.canChangeStatus, v: t.allowedStatusValues, t: t.canStartTimer, s: t.canAddSubtask }, o,
    `task perm ${role} creator=${isCreator} assignee=${isAssignee}`
  );
  const k = getTicketEditPermission(role, ME, row, defaultPermissions(role));
  assert.deepEqual(
    { e: k.canEditDetails, c: k.canChangeStatus, v: k.allowedStatusValues, t: k.canStartTimer }, { e: o.e, c: o.c, v: o.v, t: o.t },
    `ticket perm ${role} creator=${isCreator} assignee=${isAssignee}`
  );
  // Omitting perms = defaults.
  assert.deepEqual(getTaskEditPermission(role, ME, row), t);
}

const OLD_MCP: Record<string, string[]> = {
  admin: [...MCP_SCOPES], super_admin: [...MCP_SCOPES], pm: [...MCP_SCOPES],
  developer: ["projects:read", "tasks:read"], hr: [], marketing: [], client: [],
};
for (const role of ALL_ROLES) assert.deepEqual(allowedScopesForRole(role), OLD_MCP[role], `MCP grants ${role}`);

// Sidebar: old conditions per nav key (role null was "not dev / not client" → shown; now none).
const oldNav = (role: string): Record<string, boolean> => {
  const isAdmin = role === "admin" || role === "super_admin";
  return {
    "nav.customers": role !== "developer", "nav.desk": role !== "developer",
    "nav.orders": isAdmin || role === "pm", "nav.orchestration": isAdmin || role === "pm",
    "nav.quick_links": isAdmin || role === "pm",
    "nav.time_logs": role !== "client" && role !== "marketing",
    "nav.hr": role !== "client", "nav.drive": role !== "client",
  };
};
for (const role of ALL_ROLES) for (const [key, shown] of Object.entries(oldNav(role))) {
  assert.equal(can(defaultPermissions(role), key as never) !== "none", shown, `nav ${key} for ${role}`);
}

// ── Stored rows override defaults; unknown/missing rows behave ──
const narrowed = mergePermissions("developer", [
  { action: "tasks.edit", scope: "none", params: null },
  { action: "tasks.assignee_status", scope: "own", params: { statuses: ["in_progress"] } },
  { action: "retired.key", scope: "all", params: null },
]);
assert.equal(can(narrowed, "tasks.edit"), "none");
assert.deepEqual(statusesOf(narrowed, "tasks.assignee_status"), ["in_progress"]);
assert.equal(narrowed.rows["retired.key"], undefined, "rows for keys not in the catalog are dropped");
assert.equal(can(narrowed, "tickets.edit"), "own", "no stored row → catalog default");
const creatorAfter = getTaskEditPermission("developer", ME, { created_by: ME, assignees: [ME] }, narrowed);
assert.deepEqual([creatorAfter.canEditDetails, creatorAfter.allowedStatusValues], [false, ["in_progress"]], "narrowed: creator+assignee drops to assignee tier");
assert.equal(mergePermissions("admin", [{ action: "tasks.edit", scope: "none", params: null }]).full, true, "admin ignores stored rows");
assert.equal(can(defaultPermissions(null), "nav.hr"), "none", "no role → none");
assert.equal(can(defaultPermissions("intern"), "nav.hr"), "none", "unknown role → none");
assert.deepEqual(statusesOf(defaultPermissions("admin"), "tasks.assignee_status"), ["in_progress", "ready_for_qa"]);

// ── A10 validateCell: narrow-only, catalog-bound ──
assert.equal(validateCell("tasks.edit", "developer", "none", null), null);
assert.equal(validateCell("tasks.edit", "pm", "own", null), null);
assert.match(validateCell("nope.key", "pm", "all", null)!, /Unknown permission/);
assert.match(validateCell("tasks.edit", "admin", "all", null)!, /not configurable/);
assert.match(validateCell("tasks.edit", "client", "none", null)!, /not configurable/);
assert.match(validateCell("tasks.edit", "pm", "member", null)!, /not allowed/);
assert.match(validateCell("tasks.edit", "developer", "all", null)!, /Can't widen/);
assert.match(validateCell("nav.orders", "hr", "all", null)!, /Can't widen/);
assert.equal(validateCell("tasks.assignee_status", "developer", "own", { statuses: ["in_progress"] }), null);
assert.equal(validateCell("tasks.assignee_status", "developer", "own", { statuses: [] }), null);
assert.match(validateCell("tasks.assignee_status", "developer", "own", { statuses: ["done"] })!, /must be chosen/);
assert.match(validateCell("tasks.assignee_status", "developer", "own", "x")!, /must be chosen/);
assert.match(validateCell("tasks.edit", "developer", "own", { statuses: [] })!, /no options/);
for (const r of GRID_ROLES) for (const p of PERMISSIONS) assert.equal(validateCell(p.key, r, p.defaults[r], null), null, `default is valid: ${r} ${p.key}`);

console.log(`508 configurable role permissions: all checks passed (${PERMISSIONS.length} actions, ${seeded.length} seed rows)`);
