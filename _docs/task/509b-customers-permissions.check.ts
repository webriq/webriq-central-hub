// Task 509b PR 1 + PR 2 — no-regression check for the customers permission keys (API, page and UI keys).
// Run: npx tsx _docs/task/509b-customers-permissions.check.ts
// The old hard-coded role lists are copied VERBATIM from the code they replaced; the catalog defaults
// must give the same answer for every role (including null and unknown) × key.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, validateCell } from "@/lib/permissions/catalog";
import { can, defaultPermissions, hasPermission, mergePermissions } from "@/lib/permissions/can";

// ── Old rules, verbatim ──
const OLD_PM = ["pm", "admin", "super_admin"]; // customers POST, [id] PATCH, products, reopen-onboarding, [id]/projects POST + PATCH
const OLD_ASSETS = ["admin", "super_admin", "pm", "marketing"]; // assets POST, upload, upload/sign, content, generate-md
const OLD: Record<string, string[]> = {
  "customers.create": OLD_PM,
  "customers.edit": OLD_PM,
  "customers.manage_contacts": OLD_PM, // the contact upsert inside customer PATCH was behind the same pm gate
  "customers.manage_products": OLD_PM,
  "customers.manage_projects": OLD_PM,
  "customers.reopen_onboarding": OLD_PM,
  "customers.manage_assets": OLD_ASSETS,
};
const KEYS = Object.keys(OLD);
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];

// ── Catalog: exactly these seven keys under customers ──
assert.deepEqual(PERMISSIONS.filter((p) => p.key.startsWith("customers.")).map((p) => p.key).sort(), [...KEYS].sort());

// ── Equivalence matrix: role × key (63 cells) ──
let cells = 0;
for (const role of ROLES) for (const key of KEYS) {
  const actual = hasPermission(defaultPermissions(role), key as never);
  assert.equal(actual, !!role && OLD[key].includes(role), `${key}: role=${role}`);
  cells++;
}

// ── Seed: migrations 202 and 203 each carry the same 35 rows = catalog defaults (203 repeats 202 so apply order can't matter) ──
const sql = readFileSync("supabase/migrations/202_role_permissions_customers_seed.sql", "utf8");
const sql203 = readFileSync("supabase/migrations/203_customers_rls_my_permission.sql", "utf8");
const rows = (t: string) => t.slice(t.indexOf("insert into public.role_permissions"), t.indexOf("on conflict (role, action) do nothing"));
assert.equal(rows(sql203), rows(sql), "203 seeds exactly 202's rows");
const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, KEYS.length * CONFIG_ROLES.length);
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded key in catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}

// ── Stored rows: narrowing takes effect, no rows = defaults, admin ignores rows ──
const pmNarrow = mergePermissions("pm", [{ action: "customers.edit", scope: "none", params: null }]);
assert.equal(hasPermission(pmNarrow, "customers.edit"), false, "pm narrowed: no edit");
assert.equal(hasPermission(pmNarrow, "customers.manage_contacts"), true, "contacts is independent of edit");
assert.equal(hasPermission(mergePermissions("marketing", [{ action: "customers.manage_assets", scope: "none", params: null }]), "customers.manage_assets"), false);
assert.equal(hasPermission(mergePermissions("marketing", []), "customers.manage_assets"), true, "no stored rows → default");
assert.equal(hasPermission(mergePermissions("admin", [{ action: "customers.create", scope: "none", params: null }]), "customers.create"), true, "admin ignores stored rows");
assert.equal(can(defaultPermissions("pm"), "customers.create"), "all");

// ── Ceilings and the per-area RLS probe (509b PR 2) ──
const GATED = ["customers.create", "customers.edit", "customers.manage_contacts", "customers.manage_products", "customers.manage_assets"];
const UNGATED = ["customers.manage_projects", "customers.reopen_onboarding"]; // adminClient writes after the API check: no RLS to wait for
for (const k of GATED) {
  assert.equal((PERMISSIONS as readonly { key: string; rlsGated?: string }[]).find((p) => p.key === k)!.rlsGated, "customers", `${k} is gated on the customers area`);
  assert.match(validateCell(k, "developer", "all", null)!, /until migration 203 is applied/, `${k}: widening waits for 203`);
  assert.match(validateCell(k, "developer", "all", null, { projects: true, customers: false })!, /until migration 203/, `${k}: the projects probe doesn't unlock customers`);
  assert.equal(validateCell(k, "developer", "all", null, { customers: true }), null, `${k}: widening allowed once 203 is applied`);
  assert.equal(validateCell(k, "hr", "all", null, true), null, `${k}: boolean true = every area`);
}
for (const k of UNGATED) {
  assert.equal((PERMISSIONS as readonly { key: string; rlsGated?: string }[]).find((p) => p.key === k)!.rlsGated, undefined, `${k} has no RLS gate`);
  assert.equal(validateCell(k, "marketing", "all", null), null, `${k}: widenable without a migration (adminClient write)`);
}
assert.match(validateCell("projects.create", "developer", "all", null, { customers: true })!, /until migration 201/, "the customers probe doesn't unlock projects");
assert.equal(validateCell("projects.create", "developer", "all", null, { projects: true }), null);
assert.equal(validateCell("customers.edit", "pm", "none", null), null);
for (const r of GRID_ROLES) for (const k of KEYS) {
  assert.equal(validateCell(k, r, PERMISSIONS.find((p) => p.key === k)!.defaults[r], null), null, `default valid: ${r} ${k}`);
}
const load = readFileSync("src/lib/permissions/load.ts", "utf8");
assert.ok(load.includes("`${area}_rls_converted`") && load.includes("rlsConvertedUntil[area]"), "probe is per area, with a per-area cache");
for (const k of ["projects", "customers"]) assert.ok(readFileSync("supabase/migrations/" + (k === "projects" ? "201_projects_rls_my_permission" : "203_customers_rls_my_permission") + ".sql", "utf8").includes(`function public.${k}_rls_converted()`), `${k} marker function exists`);

// ── Wiring: no customer route keeps its old inline role list, and each converted file names its key ──
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const routeFiles = walk("src/app/api/customers").filter((f) => f.endsWith("route.ts"));
const legacy = [/\["pm", "admin", "super_admin"\]\.includes/, /STAFF_WRITE_ROLES/, /myRole !== "admin" && myRole !== "super_admin"/, /\["admin", "super_admin", "pm", "marketing"\]\.includes/];
for (const f of routeFiles) {
  const src = readFileSync(f, "utf8");
  for (const re of legacy) assert.ok(!re.test(src), `${f} still has an inline role list (${re})`);
}
const needs: Record<string, string> = {
  "src/app/api/customers/route.ts": "customers.create",
  "src/app/api/customers/[customerId]/route.ts": "customers.edit",
  "src/app/api/customers/[customerId]/products/route.ts": "customers.manage_products",
  "src/app/api/customers/[customerId]/products/[productName]/route.ts": "customers.manage_products",
  "src/app/api/customers/[customerId]/reopen-onboarding/route.ts": "customers.reopen_onboarding",
  "src/app/api/customers/[customerId]/projects/route.ts": "customers.manage_projects",
  "src/app/api/customers/[customerId]/projects/[projectId]/route.ts": "customers.manage_projects",
  "src/app/api/customers/[customerId]/assets/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/upload/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/upload/sign/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/[assetId]/content/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/[assetId]/generate-md/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/[assetId]/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/folders/route.ts": "customers.manage_assets",
  "src/app/api/customers/[customerId]/assets/folders/[folderId]/route.ts": "customers.manage_assets",
  "src/app/(hub)/customers/onboard/page.tsx": "customers.create",
  "src/app/api/onboarding/projects/route.ts": "customers.create",
};
for (const [f, key] of Object.entries(needs)) {
  const src = readFileSync(f, "utf8");
  assert.ok(src.includes(`"${key}"`) || (key === "customers.manage_assets" && src.includes("canManageAssets(")), `${f} enforces ${key}`);
}
assert.ok(readFileSync("src/app/api/customers/[customerId]/route.ts", "utf8").includes('"customers.manage_contacts"'), "customer PATCH checks the contact key too");
// The two routes that had no API role check now run asTestRole (task 476) before the key.
for (const f of ["src/app/api/customers/[customerId]/products/route.ts", "src/app/api/customers/[customerId]/products/[productName]/route.ts", "src/app/api/customers/[customerId]/projects/route.ts"]) {
  assert.ok(readFileSync(f, "utf8").includes("asTestRole("), `${f} uses asTestRole`);
}

// Asset/folder writes: every mutating handler gates on the key; folder provisioning uses adminClient behind a staff + visibility check.
// Task 562: the write gates go through canManageAssets() (asTestRole, then the key); roleCan stays for the other keys.
const countKey = (f: string) => (readFileSync(f, "utf8").match(/canManageAssets\(/g) ?? []).length;
assert.equal(countKey("src/app/api/customers/[customerId]/assets/route.ts"), 2, "asset POST and DELETE");
assert.equal(countKey("src/app/api/customers/[customerId]/assets/[assetId]/route.ts"), 1, "asset PATCH");
assert.equal(countKey("src/app/api/customers/[customerId]/assets/folders/[folderId]/route.ts"), 2, "folder PATCH and DELETE");
assert.equal(countKey("src/app/api/customers/[customerId]/assets/folders/route.ts"), 1, "folder POST");
const folders = readFileSync("src/app/api/customers/[customerId]/assets/folders/route.ts", "utf8");
assert.ok(folders.includes("provisionAndBackfill(adminClient"), "system tree is provisioned with adminClient");
assert.ok(folders.indexOf('.from("customers")') < folders.indexOf("provisionAndBackfill(adminClient"), "customer visibility is checked before provisioning");
assert.ok(!/canWriteFolders|FOLDER_WRITE_ROLES/.test(folders), "no leftover inline folder role list");
assert.ok(!/export async function DELETE/.test(readFileSync("src/app/api/customers/[customerId]/route.ts", "utf8")), "no customer hard-delete API route exists (RLS delete is admin-only)");

assert.ok(/asTestRole\(\{ role \}, userId, \{ customerId \}\)/.test(readFileSync("src/lib/customers/permissions.ts", "utf8")) && readFileSync("src/lib/customers/permissions.ts", "utf8").includes('"customers.manage_assets"'), "canManageAssets = asTestRole + the key");
for (const f of ["upload/route.ts", "upload/sign/route.ts", "[assetId]/content/route.ts", "[assetId]/generate-md/route.ts"]) {
  assert.equal(countKey("src/app/api/customers/[customerId]/assets/" + f), 1, `${f} gates on canManageAssets`);
}
for (const f of walk("src/app/api/customers/[customerId]/assets").filter((x) => x.endsWith("route.ts"))) {
  assert.ok(!/roleCan\([^\n]*"customers\.manage_assets"/.test(readFileSync(f, "utf8")), `${f}: no raw-role manage_assets gate left`);
}

console.log(`509b customers permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows, ${routeFiles.length} routes scanned)`);
