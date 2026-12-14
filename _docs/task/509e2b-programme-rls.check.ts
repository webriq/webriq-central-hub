// Task 509e PR 2b — no-regression check for migration 251 (programme write RLS on my_permission()). Run: node_modules/.bin/tsx _docs/task/509e2b-programme-rls.check.ts
// 1. The old role lists, copied VERBATIM from migrations 160 / 070 / 221 / 246, must equal the new predicates evaluated at the catalog defaults
//    for every role (incl. null and an unknown role). 2. The catalog / marker / copy. 3. The migration text (seed, guards, policies, ACLs, 246 guard).
// 4. The writer pin: exactly which routes write the programme tables with the session client (RLS applies) and with adminClient (it doesn't).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS, CONFIG_ROLES, GRID_ROLES, RLS_MIGRATION, validateCell, type PermissionDef } from "@/lib/permissions/catalog";
import { defaultPermissions, can } from "@/lib/permissions/can";

const read = (f: string) => readFileSync(f, "utf8");
const ROLES: (string | null)[] = ["admin", "super_admin", "pm", "developer", "marketing", "hr", "client", null, "intern"];
const inList = (list: string[], role: string | null) => !!role && list.includes(role); // SQL `role in (...)`: NULL is not in anything

// ── Old predicates, verbatim ──
const OLD_PROGRAMME = ["admin", "super_admin", "marketing"]; // 160 / 201: source = 'programme' branch; 070 onboarding policies; 160 phase_programme_state_write
// 221 / 246: apply_programme_dates: coalesce(programme_effective_role(p) in (...), false); effective role = real role except a Test User on a test project (-> 'pm').
const oldApplyDates = (role: string | null, testUserOnTestProject: boolean) => {
  const eff = role && ["admin", "super_admin", "pm"].includes(role) ? role : testUserOnTestProject ? "pm" : role;
  return inList(OLD_PROGRAMME, eff);
};

// ── New predicates, evaluated at the defaults (SQL my_permission(): admin / super_admin = all; missing row or NULL role = none) ──
const perm = (role: string | null, key: string) => (role === "admin" || role === "super_admin" ? "all" : role ? can(defaultPermissions(role), key as never) : "none");
const newReach = (role: string | null, key: string) => perm(role, key) !== "none";
const newApplyDates = (role: string | null, testUserOnTestProject: boolean) => {
  const eff = role && ["admin", "super_admin", "pm"].includes(role) ? role : testUserOnTestProject ? "pm" : role;
  return !!eff && (["admin", "super_admin"].includes(eff) || (eff === role && newReach(role, "programme.reschedule")));
};
// Column guard for a caller whose reach passed: key columns need the key, every other column needs the old role.
const guardOther = (role: string | null) => inList(OLD_PROGRAMME, role);

let cells = 0;
for (const role of ROLES) {
  const old = inList(OLD_PROGRAMME, role);
  assert.equal(newReach(role, "programme.complete_phase"), old, `project_phases UPDATE role=${role}`);
  assert.equal(newReach(role, "programme.update_deliverables") || newReach(role, "programme.reschedule"), old, `project_deliverables UPDATE reach role=${role}`);
  assert.equal(newReach(role, "programme.update_deliverables"), old, `project_deliverables status columns role=${role}`);
  assert.equal(newReach(role, "programme.reschedule"), old, `project_deliverables date columns role=${role}`);
  assert.equal(guardOther(role), old, `project_* other columns role=${role}`);
  assert.equal(newReach(role, "programme.edit_wizard_data"), old, `phase_programme_state INSERT/UPDATE role=${role}`);
  assert.equal(newReach(role, "programme.update_deliverables"), old, `onboarding_internal_deliverables INSERT/UPDATE role=${role} (admin/super_admin are 'all')`);
  for (const t of [false, true]) assert.equal(newApplyDates(role, t), oldApplyDates(role, t), `apply_programme_dates role=${role} testUser=${t}`);
  cells += 8;
}
// add_deliverables is NOT in any policy: pm holds it by default, so a policy on it would widen the database for pm.
assert.equal(perm("pm", "programme.add_deliverables"), "all");

// ── Catalog ──
const FOUR = ["programme.update_deliverables", "programme.reschedule", "programme.complete_phase", "programme.edit_wizard_data"];
assert.equal(RLS_MIGRATION.programme, 251, "RLS_MIGRATION.programme = 251");
for (const k of [...FOUR, "programme.add_deliverables"]) {
  const def = PERMISSIONS.find((p) => p.key === k) as PermissionDef;
  assert.equal(def.ceiling, undefined, `${k} has no ceiling`);
  assert.deepEqual([...def.scopes], ["all", "none"]);
  if (k === "programme.add_deliverables") assert.equal(def.rlsGated, undefined, "add_deliverables stays app-only");
  else assert.equal(def.rlsGated, "programme", `${k} gated on the programme area`);
  for (const r of GRID_ROLES) {
    assert.equal(validateCell(k, r, def.defaults[r as (typeof CONFIG_ROLES)[number]], null, { programme: false }), null, `default valid (marker off): ${r} ${k}`);
    assert.equal(validateCell(k, r, def.defaults[r], null, { programme: true }), null, `default valid (marker on): ${r} ${k}`);
  }
  assert.equal(validateCell(k, "marketing", "none", null, { programme: false }), null, `${k}: marketing can be narrowed`);
  assert.ok(validateCell(k, "hr", "all", null, { programme: true }), `${k}: hr cannot be widened (no ceiling)`);
}
const load = read("src/lib/permissions/load.ts");
assert.ok(load.includes("programme: 0") && load.includes('rlsConverted("programme", client)') && load.includes("return { projects, customers, desk, tasks, tickets, programme }"), "load.ts probes programme_rls_converted");
assert.ok(read("src/lib/permissions/catalog.ts").includes('"projects" | "customers" | "desk" | "tasks" | "tickets" | "programme"'), "RlsArea includes programme");
const settings = read("src/app/(hub)/settings/_role-permissions.tsx");
assert.ok(!settings.includes("the database still allows the old roles.") || settings.includes("until then the database still allows the old roles"), "Settings copy conditional on 251");
assert.ok(!read("src/lib/permissions/catalog.ts").includes("(Hub pages and API only; the database"), "old catalog copy gone");

// ── Migration text ──
const sql = read("supabase/migrations/251_programme_rls_my_permission.sql");
const down = read("supabase/rollbacks/251_down.sql");
const strip = (s: string) => s.replace(/--.*$/gm, "");
const code = strip(sql);
assert.ok(/WRITTEN, NOT APPLIED/.test(sql) && /^begin;/m.test(code) && /^commit;/m.test(code), "251 header + one transaction");
const seed = code.slice(code.indexOf("insert into public.role_permissions"), code.indexOf("on conflict (role, action) do nothing"));
const rows = [...seed.matchAll(/\('(\w+)', '([a-z._]+)', '(\w+)', null\)/g)].map((m) => ({ role: m[1], action: m[2], scope: m[3] }));
assert.equal(rows.length, 25, "seed 25 rows");
for (const r of rows) assert.equal(r.scope, (PERMISSIONS.find((p) => p.key === r.action) as PermissionDef).defaults[r.role as (typeof CONFIG_ROLES)[number]], `seed ${r.role} ${r.action}`);
assert.ok(code.includes("disable trigger role_permissions_log") && code.includes("enable trigger role_permissions_log") && code.includes("raise exception 'Migration 251: seed rows missing'"), "history trigger off/on + count guard");
assert.ok(sql.indexOf("Seed (same 25 rows") < sql.indexOf("create policy project_phases_update"), "seed precedes the policies");
// requires 246 and fails loudly before any change
assert.ok(code.includes("not like '%coalesce(public.programme_effective_role%'") && code.includes("needs migration 246"), "251 refuses without 246");
assert.ok(code.indexOf("needs migration 246") < code.indexOf("disable trigger role_permissions_log"), "246 guard runs before the first write");
// policies
for (const p of ["project_phases", "project_deliverables"]) {
  assert.ok(code.includes(`drop policy if exists ${p}_write on public.${p};`), `${p}_write dropped`);
  for (const c of ["insert", "update", "delete"]) assert.ok(code.includes(`create policy ${p}_${c} on public.${p} for ${c} to authenticated`), `${p}_${c} created`);
}
assert.ok(!/for all to authenticated/.test(code), "no FOR ALL policy left in 251");
const policyOf = (name: string) => { const i = code.indexOf(`create policy ${name} `); return code.slice(i, code.indexOf(";", i)); };
for (const n of ["project_phases_insert", "project_phases_delete", "project_deliverables_insert", "project_deliverables_delete", "phase_programme_state_delete"]) {
  assert.ok(!policyOf(n).includes("programme.") && policyOf(n).includes("'admin', 'super_admin', 'marketing'"), `${n} keeps the old role list`);
}
for (const n of ["project_phases_insert", "project_phases_delete"]) assert.ok(policyOf(n).includes("my_permission('projects.manage_milestones')"), `${n}: non-programme branch = 201 text`);
for (const n of ["project_deliverables_insert", "project_deliverables_delete"]) assert.ok(policyOf(n).includes("my_permission('projects.manage_tasklists')"), `${n}: non-programme branch = 201 text`);
assert.ok(policyOf("project_phases_update").includes("programme.complete_phase") && policyOf("project_phases_update").includes("source <> 'programme' and (select my_permission('projects.manage_milestones'))"), "phases UPDATE");
assert.ok(policyOf("project_deliverables_update").includes("programme.update_deliverables") && policyOf("project_deliverables_update").includes("programme.reschedule"), "deliverables UPDATE");
assert.ok(policyOf("phase_programme_state_update").includes("programme.edit_wizard_data") && policyOf("phase_programme_state_insert").includes("programme.edit_wizard_data"), "wizard state INSERT/UPDATE");
assert.ok(policyOf("onboarding_internal_deliverables_programme_update").includes("programme.update_deliverables") && policyOf("onboarding_internal_deliverables_programme_insert").includes("programme.update_deliverables"), "internal deliverables");
assert.ok(!code.slice(code.indexOf("create or replace function public.project_phases_guard_update")).includes("add_deliverables"), "add_deliverables is in no guard / policy / RPC (seed rows only)");
// guards: bypass on current_user, programme rows only, fire before the existing triggers (alphabetical), ACL pair
for (const f of ["project_phases_guard_update", "project_deliverables_guard_update", "phase_programme_state_guard_write", "onboarding_internal_deliverables_guard_write"]) {
  const i = code.indexOf(`create or replace function public.${f}()`);
  assert.ok(i > 0 && code.slice(i, i + 700).includes("current_user not in ('authenticated', 'anon')"), `${f}: current_user bypass`);
  assert.ok(code.includes(`revoke all on function public.${f}() from public, anon;`) && code.includes(`grant execute on function public.${f}() to authenticated, service_role;`), `${f}: 564 pair`);
}
assert.ok(code.includes("old.source is distinct from 'programme' and new.source is distinct from 'programme' then return new"), "guards skip non-programme rows");
assert.equal(code.split("get_my_is_test_user() and is_test_project(old.project_id) and is_test_project(new.project_id) then return new").length - 1, 2, "phases + deliverables guards skip a Test User only when BOTH old and new project are test projects (181)");
assert.ok(!code.includes("get_my_is_test_user() and is_test_project(new.project_id) then"), "no new-project-only Test User skip");
assert.ok(code.includes("n.key not in ('updated_at', 'status') and n.value is distinct from (to_jsonb(old) -> n.key)"), "internal deliverables guard: only status changes for key holders");
assert.ok(code.split("new.created_at is distinct from now()").length - 1 === 2, "created_at cannot be back-dated on INSERT (wizard state + internal deliverables)");
assert.ok(code.includes("before insert or update on public.onboarding_internal_deliverables"), "onboarding guard trigger");
const EXISTING_BEFORE = { project_phases: ["project_phases_set_baseline_due_date"], project_deliverables: ["project_deliverables_protect_general", "project_deliverables_set_baseline_due_date"] };
for (const [t, names] of Object.entries(EXISTING_BEFORE)) for (const n of names) assert.ok(`${t}_guard_update` < n, `${t}_guard_update fires before ${n}`);
assert.ok(code.includes("revoke all on function public.programme_rls_converted() from public, anon;") && code.includes("grant execute on function public.programme_rls_converted() to authenticated, service_role;"), "marker 564 pair");
assert.ok(code.includes("revoke all on function public.apply_programme_dates(uuid, jsonb, text, text, boolean) from public, anon;"), "apply_programme_dates pair restated");
const apply = code.slice(code.indexOf("create or replace function public.apply_programme_dates"));
assert.ok(apply.includes("if not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin')") && apply.includes("my_permission('programme.reschedule') <> 'none'), false) then"), "apply_programme_dates: NULL-safe key guard");
// rollback restores the old objects
for (const s of ["drop trigger if exists project_phases_guard_update", "drop trigger if exists project_deliverables_guard_update", "drop trigger if exists phase_programme_state_guard_write", "drop function if exists public.programme_rls_converted()",
  "create policy project_phases_write on public.project_phases for all", "create policy project_deliverables_write on public.project_deliverables for all", "create policy phase_programme_state_write on public.phase_programme_state for all",
  "create policy onboarding_internal_deliverables_marketing_insert", "create policy onboarding_internal_deliverables_marketing_update", "not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin', 'marketing'), false)"]) assert.ok(down.includes(s), `rollback: ${s}`);
assert.ok(!down.includes("delete from public.role_permissions"), "rollback keeps the seed rows");
const mig246 = read("supabase/migrations/246_null_role_guards.sql");
assert.ok(mig246.includes("not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin', 'marketing'), false)"), "rollback body = 246's role line");

// ── Writer pin (RLS only sees the session client) ──
const WATCH = ["project_phases", "project_deliverables", "phase_programme_state", "onboarding_internal_deliverables", "milestones", "tasklists"];
const files: string[] = [];
const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e)) files.push(p); } };
walk("src");
const found = new Set<string>();
for (const f of files) {
  const s = read(f);
  for (const m of s.matchAll(new RegExp(`(\\w+)\\s*\\.from\\("(${WATCH.join("|")})"\\)`, "g"))) {
    const tail = s.slice(m.index! + m[0].length, m.index! + m[0].length + 260);
    const w = /\.(insert|update|upsert|delete)\(/.exec(tail);
    const next = /\.from\(/.exec(tail);
    if (w && (!next || w.index < next.index)) found.add(`${f.replace("src/app/api/", "")} | ${m[1]} | ${m[2]} | ${w[1]}`);
  }
}
const P = "projects/[projectId]/programme";
const SESSION_WRITERS = [ // the 4 session-client routes: RLS (251) decides these
  `${P}/complete-phase/route.ts | supabase | project_phases | update`,
  `${P}/deliverables/[deliverableKey]/route.ts | supabase | project_deliverables | update`,
  `${P}/internal-deliverables/[deliverableKey]/route.ts | supabase | onboarding_internal_deliverables | upsert`,
  `${P}/internal-deliverables/[deliverableKey]/route.ts | supabase | project_deliverables | update`,
  "../lib/programme/store.ts | client | phase_programme_state | upsert", // upsertPhaseState, called only by wizard-data with the session client (asserted below)
];
const ADMIN_ADD_WRITERS = [ // the 2 add routes: adminClient after can(...add_deliverables), so RLS never sees them
  `${P}/deliverables/route.ts | adminClient | project_deliverables | insert`,
  `${P}/generic-deliverables/route.ts | adminClient | project_deliverables | insert`,
];
const OTHER_WRITERS = [ // admin-client / compat-view writers outside the five keys (unchanged by 251)
  // task 430 C2: the Zoho import/sync upserts moved onto the base tables through the helpers (client = adminClient, asserted below)
  "../lib/projects/work-breakdown-visibility.ts | client | project_phases | upsert", "../lib/projects/work-breakdown-visibility.ts | client | project_deliverables | upsert",
  `${P}/generic-phase/route.ts | adminClient | project_phases | update`, `${P}/phase/route.ts | adminClient | phase_programme_state | upsert`, `${P}/phase/route.ts | adminClient | project_phases | update`,
  `${P}/phases/[phaseNumber]/note/route.ts | adminClient | phase_programme_state | upsert`,
  "v2/milestones/[milestoneId]/route.ts | supabase | project_phases | delete", "v2/milestones/[milestoneId]/route.ts | supabase | project_phases | update", "v2/projects/[projectId]/milestones/route.ts | supabase | project_phases | insert",
  "v2/projects/[projectId]/tasklists/route.ts | supabase | project_deliverables | insert", "v2/tasklists/[tasklistId]/route.ts | supabase | project_deliverables | update",
  "../lib/programme/seed-custom-phases.ts | adminClient | project_phases | insert", "../lib/programme/seed-custom-phases.ts | adminClient | project_deliverables | insert",
  "../lib/programme/seed.ts | adminClient | project_phases | upsert", "../lib/programme/seed.ts | adminClient | onboarding_internal_deliverables | insert", "../lib/programme/seed.ts | adminClient | phase_programme_state | insert",
  "../lib/programme/seed.ts | adminClient | project_deliverables | insert", "../lib/programme/seed.ts | adminClient | project_phases | insert", "../lib/programme/seed.ts | adminClient | project_deliverables | upsert",
  "../lib/tasks/phase-tasklist.ts | supabase | project_deliverables | insert",
];
const foundNorm = [...found].map((x) => x.replace(/^src\/lib\//, "../lib/").replace(/^src\/app\/api\//, "")).sort();
assert.deepEqual(foundNorm, [...SESSION_WRITERS, ...ADMIN_ADD_WRITERS, ...OTHER_WRITERS].sort(), "writer set changed: a route moved between session client and adminClient, or a new writer appeared; update 251's policies / this list");
// task 430 C2: the compat views are no longer written by anything (WATCH still lists them, so a regression shows up above), and the two shared upsert helpers
// are only ever handed the adminClient (the Zoho import/sync routes), so their writes stay outside RLS exactly as before
for (const f of files.filter((x) => /upsertVisiblePhase\(|upsertVisibleDeliverables\(/.test(read(x)) && !x.endsWith("work-breakdown-visibility.ts"))) {
  assert.ok(/upsertVisible(Phase|Deliverables)\(\s*adminClient\b/.test(read(f)), `${f}: the work-breakdown upsert helpers get adminClient`);
}
// upsertPhaseState has one caller and passes the session client
const callers = files.filter((f) => /upsertPhaseState\(/.test(read(f)) && !f.endsWith("lib/programme/store.ts"));
assert.deepEqual(callers, ["src/app/api/projects/[projectId]/programme/wizard-data/route.ts"], "upsertPhaseState has one caller (wizard-data)");
assert.ok(read(callers[0]).includes("upsertPhaseState(supabase,"), "wizard-data passes the session client");
// each add route has its key and uses adminClient for the insert; each session writer route has its key
assert.ok(read(`src/app/api/${P}/deliverables/route.ts`).includes('"programme.add_deliverables"') && read(`src/app/api/${P}/generic-deliverables/route.ts`).includes('"programme.add_deliverables"'), "add routes gate on add_deliverables");
for (const [f, key] of [["complete-phase/route.ts", "programme.complete_phase"], ["deliverables/[deliverableKey]/route.ts", "programme.update_deliverables"], ["internal-deliverables/[deliverableKey]/route.ts", "programme.update_deliverables"], ["wizard-data/route.ts", "programme.edit_wizard_data"]]) {
  assert.ok(read(`src/app/api/${P}/${f}`).includes(`"${key}"`), `${f} gates on ${key}`);
}
assert.ok(read(`src/app/api/${P}/deliverables/[deliverableKey]/schedule/route.ts`).includes('"apply_programme_dates"') || read(`src/app/api/${P}/deliverables/[deliverableKey]/schedule/route.ts`).includes("apply_programme_dates"), "schedule route calls the RPC");

console.log(`509e PR 2b programme RLS: all checks passed (${cells} equivalence cells, ${rows.length} seed rows, ${found.size} writer sites pinned)`);
