// Task 509e PR 2a — no-regression check for the five programme write keys (migration 247): the old hard-coded lists, copied VERBATIM
// from the code they replaced, must give the same answer as can(defaultPermissions(role), key) for every role (incl. null and unknown).
// Run: npx tsx _docs/task/509e-programme-permissions.check.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, validateCell, type PermissionDef } from "@/lib/permissions/catalog";
import { defaultPermissions, can, mergePermissions } from "@/lib/permissions/can";

// ── Old rules, verbatim ──
const OLD_MARKETING_LIST = ["admin", "super_admin", "marketing"]; // complete-phase, deliverables/[key], .../schedule, internal-deliverables, wizard-data, wizard-v2 WRITE_ROLES
const OLD_ADD_LIST = ["admin", "super_admin", "marketing", "pm"]; // deliverables POST, generic-deliverables POST
const old = (list: string[], role: string | null) => !!role && list.includes(role);
// UI: _onboarding-detail canEditSchedule / canAddDeliverable; wizard-v2 isWriteRole, canEditFiles = (isWriteRole || isPM); legacy wizard isPM tests.
const oldCanEditFiles = (role: string | null) => old(OLD_MARKETING_LIST, role) || role === "pm";
const oldLegacyPmReadOnly = (role: string | null) => role === "pm"; // isPM
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];
const KEYS: Record<string, (r: string | null) => boolean> = {
  "programme.add_deliverables": (r) => old(OLD_ADD_LIST, r),
  "programme.update_deliverables": (r) => old(OLD_MARKETING_LIST, r),
  "programme.reschedule": (r) => old(OLD_MARKETING_LIST, r),
  "programme.complete_phase": (r) => old(OLD_MARKETING_LIST, r),
  "programme.edit_wizard_data": (r) => old(OLD_MARKETING_LIST, r),
};

// ── Catalog shape ──
for (const k of Object.keys(KEYS)) {
  const def = PERMISSIONS.find((p) => p.key === k) as PermissionDef | undefined;
  assert.ok(def, `catalog has ${k}`);
  assert.equal(def.area, "Programme");
  assert.deepEqual([...def.scopes], ["all", "none"], `${k} scopes`);
  assert.equal(def.ceiling, undefined, `${k} has no ceiling (narrow-only)`);
  // Task 509e PR 2b: add_deliverables stays app-only; the other four are RLS-gated on migration 251 and say so.
  if (k === "programme.add_deliverables") {
    assert.equal(def.rlsGated, undefined, `${k} is not RLS-gated`);
    assert.ok(def.label.includes("Hub pages and API only"), `${k} label says Hub pages and API only`);
  } else {
    assert.equal(def.rlsGated, "programme", `${k} is RLS-gated on the programme area`);
    assert.ok(def.label.includes("database enforced once migration 251 is applied"), `${k} label says the database follows once 251 is applied`);
  }
  assert.equal(validateCell(k, "pm", "all", null, true) === null, def.defaults.pm === "all", `${k}: pm cannot be widened`);
  assert.ok(validateCell(k, "hr", "all", null, true), `${k}: hr cannot be widened`);
  assert.ok(validateCell(k, "developer", "all", null, true), `${k}: developer cannot be widened`);
}

// ── Equivalence: 5 keys x 9 roles ──
let cells = 0;
for (const role of ROLES) {
  const perms = defaultPermissions(role);
  for (const [k, rule] of Object.entries(KEYS)) {
    assert.equal(can(perms, k as never) === "all", rule(role), `${k} role=${role}`);
    cells++;
  }
  // wizard-v2 canEditFiles: customers.manage_assets must equal the old (isWriteRole || isPM) for every role the wizard admits.
  assert.equal(can(perms, "customers.manage_assets") === "all", oldCanEditFiles(role), `canEditFiles role=${role}`);
  // legacy wizard: old isPM read-only == !edit_wizard_data / !update_deliverables / !complete_phase for the roles it admits (pm, marketing, admin, super_admin).
  if (["admin", "super_admin", "pm", "marketing"].includes(role ?? "")) {
    for (const k of ["programme.edit_wizard_data", "programme.update_deliverables", "programme.complete_phase"]) {
      assert.equal(can(perms, k as never) !== "all", oldLegacyPmReadOnly(role), `legacy isPM == !${k} role=${role}`);
    }
  }
  cells += 2;
}
// A stored `none` narrows; a missing row keeps the default (new key before migration 247 is applied).
assert.equal(can(mergePermissions("marketing", [{ action: "programme.reschedule", scope: "none", params: null }]), "programme.reschedule"), "none");
assert.equal(can(mergePermissions("marketing", []), "programme.reschedule"), "all");

// ── Seed 247 ──
const sql = readFileSync("supabase/migrations/247_role_permissions_programme_writes_seed.sql", "utf8");
const from = sql.indexOf("insert into public.role_permissions", sql.indexOf("\nbegin;"));
const block = sql.slice(from, sql.indexOf("on conflict (role, action) do nothing", from));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, Object.keys(KEYS).length * CONFIG_ROLES.length, "seed size (25)");
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def && row.action in KEYS, `seeded key: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}
assert.ok(/WRITTEN, NOT APPLIED/.test(sql) && /Rollback \(verbatim\)/.test(sql) && sql.includes("on conflict (role, action) do nothing"), "247 header, rollback, idempotency");
for (const k of Object.keys(KEYS)) assert.ok(sql.split("delete from public.role_permissions")[1].includes(`'${k}'`), `rollback deletes ${k}`);

// ── Wiring (source scan) ──
const read = (f: string) => readFileSync(f, "utf8");
const API = "src/app/api/projects/[projectId]/programme";
const ROUTES: [string, string, string][] = [
  ["complete-phase/route.ts", "programme.complete_phase", "Not permitted to complete a programme phase"],
  ["deliverables/[deliverableKey]/route.ts", "programme.update_deliverables", "Not permitted to update programme deliverables"],
  ["deliverables/[deliverableKey]/schedule/route.ts", "programme.reschedule", "Not permitted to update programme deliverables"],
  ["internal-deliverables/[deliverableKey]/route.ts", "programme.update_deliverables", "Not permitted to update internal deliverables"],
  ["wizard-data/route.ts", "programme.edit_wizard_data", "Not permitted to update wizard data"],
  ["deliverables/route.ts", "programme.add_deliverables", "Not permitted to add programme deliverables"],
  ["generic-deliverables/route.ts", "programme.add_deliverables", "Not permitted to add deliverables"],
];
for (const [f, key, msg] of ROUTES) {
  const src = read(join(API, f));
  assert.ok(src.includes(`can(await loadPermissions(profile.role), "${key}") !== "all"`), `${f} gates on ${key}`);
  assert.ok(src.includes(msg) && src.includes("status: 403"), `${f} keeps its 403 text`);
  assert.ok(src.includes("asTestRole("), `${f} still maps the Test User role`);
  assert.ok(!/const WRITE_ROLES/.test(src), `${f} has no WRITE_ROLES`);
}
for (const f of ["deliverables/route.ts", "generic-deliverables/route.ts"]) assert.ok(read(join(API, f)).includes("adminClient"), `${f} still inserts with adminClient`);
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const leftovers = walk(API).filter((f) => /\bWRITE_ROLES\b/.test(read(f).replace(/\/\/.*$/gm, "")));
assert.deepEqual(leftovers, [], "no WRITE_ROLES list left under programme/");
const UI = "src/app/(hub)/projects/[classification]/[projectId]";
const detail = read(`${UI}/_onboarding-detail.tsx`);
assert.ok(detail.includes('can(perms, "programme.reschedule") === "all"') && detail.includes('can(perms, "programme.add_deliverables") === "all"'), "detail page uses the keys");
assert.ok(!/canEditSchedule = role ===/.test(detail), "detail page: no role list left");
const v2 = read(`${UI}/onboarding-workspace/_onboarding-wizard-v2.tsx`);
for (const k of ["programme.edit_wizard_data", "programme.update_deliverables", "programme.complete_phase", "customers.manage_assets"]) assert.ok(v2.includes(`"${k}"`), `wizard-v2 uses ${k}`);
assert.ok(!/WRITE_ROLES|isWriteRole/.test(v2.replace(/\/\/.*$/gm, "")) && v2.includes("WIZARD_ROLES"), "wizard-v2: WRITE_ROLES gone, WIZARD_ROLES access screen kept");
const legacy = read(`${UI}/_onboarding-wizard.tsx`);
assert.ok(!/\bisPM\b/.test(legacy) && legacy.includes('"programme.complete_phase"'), "legacy wizard: isPM replaced by keys");
const page = read("src/app/(hub)/settings/_role-permissions.tsx");
assert.ok(page.includes("Adding deliverables applies to Hub pages and the API only") && page.includes("enforced in the database once migration 251 is applied"), "Settings note");
assert.ok(read("src/lib/programme/note-rules.ts").includes("KICKOFF_WRITE_ROLES"), "kickoff / delay-note lists stay hard-coded (out of scope)");

console.log(`509e programme permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows, ${ROUTES.length} routes scanned)`);
