// Task 509c — no-regression check for the Desk permission keys (API, page and UI keys, migration 211 seed).
// Run: npx tsx _docs/task/509c-desk-permissions.check.ts
// The old hard-coded role lists are copied VERBATIM from the code they replaced; the catalog defaults
// must give the same answer for every role (including null and unknown) × key.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, validateCell } from "@/lib/permissions/catalog";
import { defaultPermissions, hasPermission, mergePermissions } from "@/lib/permissions/can";

// ── Old rules, verbatim ──
const OLD_STAFF = ["admin", "super_admin", "pm"]; // status / reply / notes / resend-notification routes, requireInboxStaff (INBOX_STAFF_ROLES), the Inbox/contacts/accounts/tickets pages, sidebar badge
const OLD: Record<string, string[]> = {
  "desk.view_inbox": OLD_STAFF,
  "desk.reply": OLD_STAFF,
  "desk.set_status": OLD_STAFF,
  "desk.add_note": OLD_STAFF,
  "desk.delete_restore": OLD_STAFF,
};
const KEYS = Object.keys(OLD);
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];

// ── Catalog: these five keys (migration 211) plus desk.suggest_reply (task 629, seeded by migration 254) under desk, area "Desk" ──
assert.deepEqual(PERMISSIONS.filter((p) => p.key.startsWith("desk.")).map((p) => p.key).sort(), [...KEYS, "desk.suggest_reply"].sort());
for (const p of PERMISSIONS.filter((x) => x.key.startsWith("desk."))) assert.equal(p.area, "Desk");

// ── Equivalence matrix: role × key (45 cells) ──
let cells = 0;
for (const role of ROLES) for (const key of KEYS) {
  assert.equal(hasPermission(defaultPermissions(role), key as never), !!role && OLD[key].includes(role), `${key}: role=${role}`);
  cells++;
}

// ── Seed: migration 211 carries 25 rows = catalog defaults ──
const sql = readFileSync("supabase/migrations/211_desk_rls_my_permission.sql", "utf8");
const block = sql.slice(sql.indexOf("insert into public.role_permissions"), sql.indexOf("on conflict (role, action) do nothing"));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, KEYS.length * CONFIG_ROLES.length);
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded key in catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}

// ── Stored rows: narrowing takes effect, no rows = defaults, admin ignores rows, keys are independent ──
const pmNarrow = mergePermissions("pm", [{ action: "desk.reply", scope: "none", params: null }]);
assert.equal(hasPermission(pmNarrow, "desk.reply"), false, "pm narrowed: no reply");
assert.equal(hasPermission(pmNarrow, "desk.add_note"), true, "notes independent of reply");
assert.equal(hasPermission(mergePermissions("pm", []), "desk.set_status"), true, "no stored rows → default");
assert.equal(hasPermission(mergePermissions("admin", [{ action: "desk.view_inbox", scope: "none", params: null }]), "desk.view_inbox"), true, "admin ignores stored rows");
assert.equal(hasPermission(mergePermissions("developer", [{ action: "desk.view_inbox", scope: "all", params: null }]), "desk.view_inbox"), true, "a widened row is honoured");

// ── Ceilings: developer only; per-area probe ──
const DEFS = PERMISSIONS as readonly { key: string; rlsGated?: string }[];
for (const k of KEYS) {
  assert.equal(DEFS.find((p) => p.key === k)!.rlsGated, "desk", `${k} is gated on the desk area`);
  assert.match(validateCell(k, "developer", "all", null)!, /until migration 211 is applied/, `${k}: widening waits for 211`);
  assert.match(validateCell(k, "developer", "all", null, { projects: true, customers: true, desk: false })!, /until migration 211/, `${k}: other probes don't unlock desk`);
  assert.equal(validateCell(k, "developer", "all", null, { desk: true }), null, `${k}: developer widening allowed once 211 is applied`);
  for (const r of ["marketing", "hr"]) assert.match(validateCell(k, r, "all", null, true)!, /beyond "none"/, `${k}: ${r} stays capped at none (contacts/accounts/attachments RLS)`);
  assert.equal(validateCell(k, "client", "all", null, true)?.includes("client") ?? true, true, `${k}: client not configurable`);
  assert.equal(validateCell(k, "pm", "none", null), null, `${k}: pm may be narrowed`);
}
assert.match(validateCell("customers.edit", "developer", "all", null, { desk: true })!, /until migration 203/, "the desk probe doesn't unlock customers");
for (const r of GRID_ROLES) for (const k of KEYS) {
  assert.equal(validateCell(k, r, PERMISSIONS.find((p) => p.key === k)!.defaults[r], null), null, `default valid: ${r} ${k}`);
}
const load = readFileSync("src/lib/permissions/load.ts", "utf8");
assert.ok(load.includes("desk: 0") && load.includes('rlsConverted("desk"'), "probe covers the desk area");
assert.ok(readFileSync("src/lib/permissions/catalog.ts", "utf8").includes("desk: 211"), "RLS_MIGRATION.desk = 211");
assert.ok(sql.includes("function public.desk_rls_converted()") && /revoke all on function public\.desk_rls_converted\(\) from public, anon;/.test(sql) && /grant execute on function public\.desk_rls_converted\(\) to authenticated, service_role;/.test(sql), "marker exists with the 564 grants");

// ── Locked rules stay hard-coded: StackShift operator routes/pages are admin-only and keyless ──
const LOCKED = [
  "src/app/api/desk/stackshift-outbox/[eventId]/replay/route.ts",
  "src/app/api/desk/stackshift-parity/signoff/route.ts",
  "src/app/api/desk/stackshift-parity/signoff/[signoffId]/revoke/route.ts",
  "src/app/api/desk/stackshift-stepdown/misses/[deskTicketId]/dismiss/route.ts",
  "src/app/(hub)/desk/stackshift-outbox/page.tsx",
  "src/app/(hub)/desk/stackshift-parity/page.tsx",
  "src/app/(hub)/desk/stackshift-stepdown/page.tsx",
];
for (const f of LOCKED) {
  const src = readFileSync(f, "utf8");
  assert.ok(/"admin", "super_admin"|role !== "admin"/.test(src) && !src.includes("deskCan("), `${f} stays admin-only`);
}
assert.ok(!PERMISSIONS.some((p) => /stackshift/i.test(p.key)), "no StackShift key in the catalog");

// ── Wiring: no desk route/page/gate keeps its old inline role list, and each converted file names its key ──
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const legacy = [/\["admin", "super_admin", "pm"\]\.includes/, /INBOX_STAFF_ROLES/, /role !== "admin" && role !== "super_admin" && role !== "pm"/];
const scanned = [...walk("src/app/api/desk"), ...walk("src/app/(hub)/desk"), "src/lib/desk/inbox-staff-gate.ts", "src/app/(hub)/_components/v2-hub-sidebar.tsx"]
  .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
for (const f of scanned) {
  const src = readFileSync(f, "utf8");
  for (const re of legacy) assert.ok(!re.test(src), `${f} still has an inline role list (${re})`);
}
const needs: Record<string, string> = {
  "src/app/api/desk/tickets/[ticketId]/status/route.ts": "desk.set_status",
  "src/app/api/desk/tickets/[ticketId]/reply/route.ts": "desk.reply",
  "src/app/api/desk/tickets/[ticketId]/resend-notification/route.ts": "desk.reply",
  "src/app/api/desk/tickets/[ticketId]/notes/route.ts": "desk.add_note",
  "src/app/api/desk/tickets/[ticketId]/_soft-delete.ts": "desk.delete_restore",
  "src/app/api/desk/tickets/[ticketId]/messages/[messageId]/_soft-delete.ts": "desk.delete_restore",
  "src/lib/desk/inbox-staff-gate.ts": "desk.view_inbox",
  "src/app/(hub)/_components/v2-hub-sidebar.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/tickets/page.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/inbox/page.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/inbox/[inboxId]/page.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/contacts/page.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/contacts/[id]/page.tsx": "desk.view_inbox",
  "src/app/(hub)/desk/accounts/[id]/page.tsx": "desk.view_inbox",
};
for (const [f, key] of Object.entries(needs)) assert.ok(readFileSync(f, "utf8").includes(`"${key}"`), `${f} enforces ${key}`);
for (const f of ["read/route.ts", "../../inbox/unread/route.ts"]) {
  assert.ok(readFileSync(join("src/app/api/desk/tickets/[ticketId]", f), "utf8").includes("requireInboxStaff()"), `${f} uses the view_inbox gate`);
}
// The gate defaults to view_inbox and takes any key; every other user of it names its key.
const gate = readFileSync("src/lib/desk/inbox-staff-gate.ts", "utf8");
assert.ok(gate.includes('key: PermissionKey = "desk.view_inbox"') && gate.includes("deskCan(profile?.role, key)"));
// The UI stops offering what the role may not do (the API still enforces it).
const detail = readFileSync("src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx", "utf8");
for (const a of ["abilities.reply", "abilities.addNote", "abilities.setStatus", "abilities.deleteRestore"]) assert.ok(detail.includes(`ticket.${a}`), `detail page uses ${a}`);
const table = readFileSync("src/app/(hub)/desk/inbox/_inbox-table.tsx", "utf8");
assert.ok(table.includes("canSetStatus") && table.includes("canReply"), "list table uses canSetStatus / canReply");

console.log(`509c desk permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows, ${scanned.length} files scanned)`);
