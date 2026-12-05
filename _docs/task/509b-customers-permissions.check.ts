// Task 509b PR 1 — no-regression check for the customers permission keys (API, page and UI keys).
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

// ── Seed: migration 202 = catalog defaults, 35 rows ──
const sql = readFileSync("supabase/migrations/202_role_permissions_customers_seed.sql", "utf8");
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

// ── Narrow-only until the RLS migration (509b PR 2): widening is rejected, defaults and narrowing are valid ──
assert.match(validateCell("customers.create", "developer", "all", null)!, /Can't widen/);
assert.match(validateCell("customers.manage_assets", "hr", "all", null)!, /Can't widen/);
assert.equal(validateCell("customers.edit", "pm", "none", null), null);
for (const r of GRID_ROLES) for (const k of KEYS) {
  assert.equal(validateCell(k, r, PERMISSIONS.find((p) => p.key === k)!.defaults[r], null), null, `default valid: ${r} ${k}`);
}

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
  "src/app/(hub)/customers/onboard/page.tsx": "customers.create",
  "src/app/api/onboarding/projects/route.ts": "customers.create",
};
for (const [f, key] of Object.entries(needs)) assert.ok(readFileSync(f, "utf8").includes(`"${key}"`), `${f} enforces ${key}`);
assert.ok(readFileSync("src/app/api/customers/[customerId]/route.ts", "utf8").includes('"customers.manage_contacts"'), "customer PATCH checks the contact key too");
// The two routes that had no API role check now run asTestRole (task 476) before the key.
for (const f of ["src/app/api/customers/[customerId]/products/route.ts", "src/app/api/customers/[customerId]/products/[productName]/route.ts", "src/app/api/customers/[customerId]/projects/route.ts"]) {
  assert.ok(readFileSync(f, "utf8").includes("asTestRole("), `${f} uses asTestRole`);
}

console.log(`509b customers permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows, ${routeFiles.length} routes scanned)`);
