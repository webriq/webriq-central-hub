// Task 509e PR 1 — no-regression check for the tickets delete/assign keys, the tickets.edit/assignee_status ceilings, timelogs.view_source,
// the ticket hours RPC wiring and the companion-column fix in tasks_guard_update (migration 216).
// Run: npx tsx _docs/task/509e-tickets-permissions.check.ts
// The old rules are copied VERBATIM from the code they replaced: before 509e, delete and assign both rode on the edit tier
// (getTicketEditPermission().canEditDetails = tickets.edit: pm all, developer own = creator) and the source view was the
// SOURCE_VISIBLE_ROLES list. The catalog defaults must give the same answer for every role (incl. null and unknown) x creator flag x key.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, RLS_MIGRATION, validateCell } from "@/lib/permissions/catalog";
import { defaultPermissions, hasPermission, mergePermissions, can } from "@/lib/permissions/can";
import { getTicketEditPermission } from "@/lib/tickets/permissions";

// ── Old rules, verbatim ──
const oldEdit = (role: string | null, creator: boolean) => role === "admin" || role === "super_admin" || role === "pm" || (role === "developer" && creator);
const OLD_SOURCE_VISIBLE = ["admin", "super_admin", "pm", "hr"];
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];
const NEW_KEYS = ["tickets.delete", "tickets.assign", "timelogs.view_source"];
const TICKET_KEYS = ["tickets.edit", "tickets.assignee_status", "tickets.delete", "tickets.assign"];

for (const k of NEW_KEYS) assert.ok(PERMISSIONS.some((p) => p.key === k), `catalog has ${k}`);
for (const k of ["tickets.delete", "tickets.assign"]) assert.deepEqual([...PERMISSIONS.find((p) => p.key === k)!.scopes], ["all", "own", "none"]);
assert.deepEqual([...PERMISSIONS.find((p) => p.key === "timelogs.view_source")!.scopes], ["all", "none"]);

// ── Equivalence: role x creator x edit/delete/assign (54 cells) ──
let cells = 0;
for (const role of ROLES) for (const creator of [true, false]) {
  const perm = getTicketEditPermission(role, "u1", { created_by: creator ? "u1" : "u2", assignees: ["u1"] }, defaultPermissions(role));
  const old = oldEdit(role, creator);
  assert.equal(perm.canDelete, old, `canDelete role=${role} creator=${creator}`);
  assert.equal(perm.canAssign, old, `canAssign role=${role} creator=${creator}`);
  assert.equal(perm.canEditDetails, old, `canEditDetails unchanged role=${role} creator=${creator}`);
  cells += 3;
}
// ── Equivalence: source view (9 cells) ──
for (const role of ROLES) {
  const perms = defaultPermissions(role);
  assert.equal(can(perms, "timelogs.view_source") === "all", !!role && OLD_SOURCE_VISIBLE.includes(role), `timelogs.view_source=all role=${role}`);
  cells += 1;
}

// ── Seed: migration 216 carries 15 rows = catalog defaults, plus a bare-assignee check on the tickets.edit/assignee_status rows of 196 ──
const sql = readFileSync("supabase/migrations/216_tickets_rls_my_permission.sql", "utf8");
const body = sql.slice(sql.indexOf("\nbegin;"));
const block = body.slice(body.indexOf("insert into public.role_permissions"), body.indexOf("on conflict (role, action) do nothing"));
const seeded = [...block.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(seeded.length, NEW_KEYS.length * CONFIG_ROLES.length);
for (const row of seeded) {
  const def = PERMISSIONS.find((p) => p.key === row.action);
  assert.ok(def, `seeded key in catalog: ${row.action}`);
  assert.equal(row.scope, def.defaults[row.role as (typeof CONFIG_ROLES)[number]], `seed ${row.role} ${row.action}`);
}

// ── Stored rows: narrowing takes effect independently per key ──
const t = { created_by: "u1", assignees: ["u1"] };
const pmNoDelete = getTicketEditPermission("pm", "u1", t, mergePermissions("pm", [{ action: "tickets.delete", scope: "none", params: null }]));
assert.deepEqual([pmNoDelete.canDelete, pmNoDelete.canAssign, pmNoDelete.canEditDetails], [false, true, true], "delete narrowed alone");
const pmNoAssign = getTicketEditPermission("pm", "u1", t, mergePermissions("pm", [{ action: "tickets.assign", scope: "none", params: null }]));
assert.deepEqual([pmNoAssign.canDelete, pmNoAssign.canAssign, pmNoAssign.canEditDetails], [true, false, true], "assign narrowed alone");
const devOthers = getTicketEditPermission("developer", "u1", { created_by: "u2", assignees: ["u1"] }, defaultPermissions("developer"));
assert.deepEqual([devOthers.canDelete, devOthers.canAssign, devOthers.canEditDetails, devOthers.canChangeStatus], [false, false, false, true], "developer assignee on someone else's ticket: status only");
assert.equal(getTicketEditPermission("admin", "u1", { created_by: "u2", assignees: null }, mergePermissions("admin", [{ action: "tickets.delete", scope: "none", params: null }])).canDelete, true, "admin ignores stored rows");
assert.equal(hasPermission(mergePermissions("hr", [{ action: "timelogs.view_source", scope: "none", params: null }]), "timelogs.view_source"), false, "hr narrowed");
assert.equal(can(mergePermissions("pm", []), "timelogs.view_source"), "all", "no stored rows -> default");

// ── Ceilings + RLS gate ──
assert.equal(RLS_MIGRATION.tickets, 216, "RLS_MIGRATION.tickets = 216");
for (const k of TICKET_KEYS) {
  const def = PERMISSIONS.find((p) => p.key === k) as { ceiling?: Record<string, string>; rlsGated?: string };
  assert.equal(def.rlsGated, "tickets", `${k} is rlsGated tickets`);
  assert.ok(def.ceiling, `${k} has a ceiling`);
  for (const r of GRID_ROLES) assert.equal(validateCell(k, r, PERMISSIONS.find((p) => p.key === k)!.defaults[r], null, { tickets: false }), null, `default valid: ${r} ${k}`);
}
for (const k of ["tickets.edit", "tickets.delete", "tickets.assign"]) {
  assert.match(validateCell(k, "developer", "all", null)!, /until migration 216 is applied/, `${k}: widening waits for 216`);
  assert.match(validateCell(k, "developer", "all", null, { projects: true, customers: true, desk: true, tasks: true, tickets: false })!, /until migration 216/, `${k}: other probes don't unlock tickets`);
  assert.equal(validateCell(k, "developer", "all", null, { tickets: true }), null, `${k}: developer widening allowed once 216 is applied`);
  assert.match(validateCell(k, "marketing", "own", null, { tickets: true })!, /beyond "none"/, `${k}: marketing never widens (tickets_staff_read excludes it)`);
  assert.match(validateCell(k, "hr", "all", null, { tickets: true })!, /beyond "none"/, `${k}: hr never widens`);
}
assert.equal(validateCell("tickets.assignee_status", "pm", "own", null, { tickets: true }), null, "pm may be granted assignee status once 216 is applied");
assert.match(validateCell("tickets.assignee_status", "pm", "own", null)!, /until migration 216/);
assert.match(validateCell("tickets.assignee_status", "developer", "all", null, { tickets: true })!, /(not an allowed|Can't|scope)/i, "assignee_status has no all scope");
assert.equal(validateCell("timelogs.view_source", "developer", "all", null), null, "view_source widens without an RLS probe (app-only)");
assert.match(validateCell("timelogs.view_source", "marketing", "all", null)!, /beyond "none"/);

// ── Migration 216 text ──
const code = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n");
for (const fn of ["ticket_key_scope_ok(text, uuid, uuid[])", "my_ticket_assignee_statuses()", "tickets_guard_update()", "ticket_hours_totals(uuid[])", "tickets_rls_converted()", "tasks_guard_update()"]) {
  const esc = fn.replace(/[()[\]]/g, "\\$&");
  assert.ok(new RegExp(`revoke all on function public\\.${esc} from public, anon;`).test(code) && new RegExp(`grant execute on function public\\.${esc} to authenticated, service_role;`).test(code), `216 revoke/grant (564) on ${fn}`);
}
assert.ok(code.includes("needs migration 196") && code.includes("needs migration 181") && code.includes("needs migration 214"), "216 raises without 196 / 181 / 214");
assert.ok(/-- ─── Rollback \(verbatim\)/.test(sql), "216 carries its rollback block");
assert.ok(!/(create|drop) policy[^;]*(tickets_staff_read|tickets_test_hidden|tickets_test_user_all|inbox)/i.test(code), "216 does not touch the read, test-data or inbox policies");
assert.ok(sql.includes("current_user not in ('authenticated', 'anon')"), "guard bypass for non-end-user sessions");
assert.ok(code.includes("new.status = any (my_assignee_statuses())"), "tasks guard: companion columns follow the status list (finding B)");

// ── Wiring ──
const read = (f: string) => readFileSync(f, "utf8");
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const route = read("src/app/api/v2/tickets/[ticketId]/route.ts");
const del = route.slice(route.indexOf("export async function DELETE"));
assert.ok(del.includes("perm.canDelete") && del.indexOf("perm.canDelete") < del.indexOf(".delete()"), "DELETE checks tickets.delete before deleting");
assert.ok(/deleted\.length === 0[\s\S]*status: 403/.test(del) && del.includes("asTestRole("), "DELETE answers 403 when RLS filtered the row and runs asTestRole");
assert.ok(route.includes("perm.canAssign") && route.includes('"assignees", "assignee_id", "assignee_name", "assignee_email"'), "PATCH assignment fields need canAssign");
const patchSrc = route.slice(0, route.indexOf("export async function DELETE"));
const editBlock = patchSrc.slice(patchSrc.indexOf("if (perm.canEditDetails) {"), patchSrc.indexOf("if (perm.canAssign) {"));
assert.ok(editBlock.length > 0 && !editBlock.includes('"assignees" in body') && !editBlock.includes("assignee_name"), "assignment fields are no longer inside the edit-details block");
const uiNeeds: Record<string, string[]> = {
  "src/app/(hub)/projects/_shared/_ticket-list-view.tsx": ["perm.canAssign", ").canDelete"],
  "src/app/(hub)/projects/[classification]/[projectId]/tickets/[ticketId]/_ticket-detail.tsx": ["perm.canDelete", "perm.canAssign"],
  "src/app/(hub)/projects/legacy/[projectId]/tickets/[ticketId]/_ticket-detail.tsx": ["perm.canDelete", "perm.canAssign"],
};
for (const [f, needles] of Object.entries(uiNeeds)) for (const n of needles) assert.ok(read(f).includes(n), `${f} uses ${n}`);
for (const f of ["src/app/api/v2/tasks/[taskId]/time-logs/route.ts", "src/app/api/v2/tickets/[ticketId]/time-logs/route.ts"]) {
  assert.ok(read(f).includes('"timelogs.view_source"') && !/SOURCE_VISIBLE_ROLES\s*=/.test(read(f)), `${f} uses timelogs.view_source`);
}
assert.ok(!walk("src").some((f) => /\.(ts|tsx)$/.test(f) && /SOURCE_VISIBLE_ROLES\s*=/.test(read(f))), "SOURCE_VISIBLE_ROLES is gone");
const hours = read("src/lib/tickets/hours-totals.ts");
assert.ok(hours.includes("ticket_hours_totals") && hours.includes("42883") && hours.includes("PGRST202") && hours.includes("CHUNK"), "loadTicketHours: RPC, chunked, falls back before 216");
const page = read("src/app/(hub)/desk/tickets/page.tsx");
assert.ok(page.includes("loadTicketHours(") && !/from\("time_logs"\)/.test(page), "desk/tickets page totals go through loadTicketHours");
const load = read("src/lib/permissions/load.ts");
assert.ok(load.includes('rlsConverted("tickets"') && load.includes("tickets: 0"), "load.ts probes tickets");
// Task 616 moved the Settings probe: page.tsx no longer holds a `tickets: false` default, the role-permissions section calls rlsConvertedAreas() (which includes tickets, asserted on load.ts).
assert.ok(read("src/app/(hub)/settings/page.tsx").includes("rlsConvertedAreas()"), "Settings role-permissions section probes the RLS areas via rlsConvertedAreas()");
assert.ok(read("src/lib/permissions/catalog.ts").includes('"projects" | "customers" | "desk" | "tasks" | "tickets"'), "RlsArea includes tickets");

console.log(`509e tickets permissions: all checks passed (${cells} equivalence cells, ${seeded.length} seed rows)`);
