// Task 508 — runs migration 195 (role_permissions) on PGlite.
// Not a project dependency: in an empty dir run `pnpm add @electric-sql/pglite@0.2.17`, copy this file there, then
// `node 508-role-permissions.sql-check.mjs <repo>/supabase/migrations/195_role_permissions.sql`.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const m195 = readFileSync(process.argv[2], "utf8");
const ADMIN = "00000000-0000-0000-0000-00000000000a";
const DEV = "00000000-0000-0000-0000-00000000000d";

const db = new PGlite();
// Supabase stand-ins: auth.uid() from a session setting, profiles + get_my_role() as in migration 026.
await db.exec(`
  create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create table profiles (id uuid primary key, role text not null);
  insert into profiles values ('${ADMIN}', 'admin'), ('${DEV}', 'developer');
  create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
  grant usage on schema auth to authenticated;
`);

const one = async (sql) => (await db.query(sql)).rows[0];
const count = async (t) => Number((await one(`select count(*)::int n from ${t}`)).n);

// A3 — applies, and re-applies cleanly with the same row count and no seed history.
await db.exec(m195);
await db.exec(`grant select, insert, update, delete on role_permissions, role_permissions_history to authenticated`);
const seeded = await count("role_permissions");
assert.ok(seeded > 0, "seed inserted rows");
await db.exec(m195);
assert.equal(await count("role_permissions"), seeded, "re-run keeps the row count");
assert.equal(await count("role_permissions_history"), 0, "seed writes no history");

async function as(uid, fn) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated;`);
  try { return await fn(); } finally { await db.exec(`reset role; reset test.uid;`); }
}

// A4 — my_permission per role; missing row → none; admin → all.
await as(DEV, async () => {
  assert.equal((await one(`select my_permission('tasks.edit') s`)).s, "own");
  assert.equal((await one(`select my_permission('mcp.tasks_manage') s`)).s, "none");
  assert.equal((await one(`select my_permission('nonexistent.key') s`)).s, "none");
});
await as(ADMIN, async () => {
  assert.equal((await one(`select my_permission('nonexistent.key') s`)).s, "all");
});

// A5 — developer can read but not write; can't read history.
await as(DEV, async () => {
  assert.equal(await count("role_permissions"), seeded, "authenticated reads every row");
  await db.exec(`update role_permissions set scope = 'all' where role = 'developer' and action = 'tasks.edit'`);
  await assert.rejects(db.exec(`insert into role_permissions (role, action, scope) values ('hr', 'tasks.edit', 'all') on conflict (role, action) do update set scope = 'all'`));
  await assert.rejects(db.exec(`insert into role_permissions_history (role, action, new_scope) values ('hr', 'x.y', 'all')`));
});
assert.equal((await one(`select scope from role_permissions where role = 'developer' and action = 'tasks.edit'`)).scope, "own", "developer update had no effect");
assert.equal((await one(`select scope from role_permissions where role = 'hr' and action = 'tasks.edit'`)).scope, "none", "developer upsert had no effect");

// A5 — admin update is stamped and logged; a no-op update logs nothing; delete logs.
await as(ADMIN, async () => {
  await db.exec(`update role_permissions set scope = 'none' where role = 'developer' and action = 'tasks.edit'`);
  await db.exec(`update role_permissions set scope = 'none' where role = 'developer' and action = 'tasks.edit'`);
  await db.exec(`update role_permissions set params = '{"statuses":["in_progress"]}' where role = 'developer' and action = 'tasks.assignee_status'`);
  await db.exec(`delete from role_permissions where role = 'hr' and action = 'nav.hr'`);
});
const row = await one(`select scope, updated_by from role_permissions where role = 'developer' and action = 'tasks.edit'`);
assert.equal(row.scope, "none");
assert.equal(row.updated_by, ADMIN, "updated_by stamped by trigger");
const hist = (await db.query(`select action, old_scope, new_scope, new_params, changed_by from role_permissions_history order by changed_at, action`)).rows;
assert.equal(hist.length, 3, "scope change + params change + delete; the no-op update logs nothing");
const edit = hist.find((h) => h.action === "tasks.edit");
assert.deepEqual([edit.old_scope, edit.new_scope, edit.changed_by], ["own", "none", ADMIN]);
assert.deepEqual(hist.find((h) => h.action === "tasks.assignee_status").new_params, { statuses: ["in_progress"] });
assert.equal(hist.find((h) => h.action === "nav.hr").new_scope, null, "delete logged with null new_scope");
await as(DEV, async () => assert.equal(await count("role_permissions_history"), 0, "developer can't read history"));
await as(ADMIN, async () => assert.equal(await count("role_permissions_history"), 3, "admin reads history"));

// Bad values are rejected by the CHECKs.
await assert.rejects(db.exec(`insert into role_permissions (role, action, scope) values ('admin', 'tasks.edit', 'all')`));
await assert.rejects(db.exec(`insert into role_permissions (role, action, scope) values ('pm', 'tasks.edit', 'some')`));
await assert.rejects(db.exec(`insert into role_permissions (role, action, scope) values ('pm', 'Tasks.Edit', 'all')`));

// Rollback block drops everything.
const rollback = m195.split("\n").filter((l) => /^-- (drop )/.test(l)).map((l) => l.slice(3)).join("\n");
await db.exec(rollback);
assert.equal((await one(`select to_regclass('public.role_permissions') t`)).t, null);
assert.equal((await one(`select count(*)::int n from pg_proc where proname in ('my_permission','role_permissions_log','role_permissions_stamp')`)).n, 0);

console.log(`508 migration 195: all checks passed (${seeded} seed rows)`);
