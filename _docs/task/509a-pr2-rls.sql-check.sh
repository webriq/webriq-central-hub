#!/usr/bin/env bash
# Task 509a PR 2 — per-role RLS matrix for migration 201 on a throwaway local Postgres (loopback TCP, no unix socket).
# Builds stand-ins for the tables/policies 201 touches (copied from migrations 060, 160, 181), then:
#   before 201 (old policies) vs after 201 (defaults): identical except marketing archive/soft-delete/hard-delete;
#   programme rows identical for every role; narrowed / widened / missing-row cases; Test Users; service_role;
#   201 without 200's rows; idempotency; marker function; rollback block restores the old matrix.
# Usage: bash _docs/task/509a-pr2-rls.sql-check.sh <scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54510; FAIL=0
trap '$B/pg_ctl -D "$S/pg509a2" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509a2" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg509a2" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509a2.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1"; FAIL=1; }
eq()   { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

P >/dev/null <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create table profiles (id uuid primary key, role text not null, is_test_user boolean not null default false);
create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
create function get_my_is_test_user() returns boolean language sql stable security definer as $$ select coalesce((select is_test_user from profiles where id = auth.uid()), false) $$;
-- projects: columns used by the app code paths; policies verbatim from 060 + 181
create table projects (id uuid primary key default gen_random_uuid(), project_id text unique, name text, description text,
  status text not null default 'active', tags text[] not null default '{}', is_test boolean not null default false,
  created_by uuid, qstash_message_id text, updated_at timestamptz default now());
alter table projects enable row level security;
create policy "projects_staff_read" on projects for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
create policy "projects_pm_write" on projects for all to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'marketing')) with check (get_my_role() in ('admin', 'super_admin', 'pm', 'marketing'));
create policy projects_test_hidden on projects as restrictive for select to authenticated using (not is_test or get_my_is_test_user());
create policy projects_test_user_all on projects for all to authenticated using (is_test and get_my_is_test_user()) with check (is_test and get_my_is_test_user());
-- phases / deliverables: policies verbatim from 160 (+181 test-user policy on phases)
create table project_phases (id uuid primary key default gen_random_uuid(), project_id uuid, source text, name text);
create table project_deliverables (id uuid primary key default gen_random_uuid(), project_id uuid, source text, name text);
alter table project_phases enable row level security; alter table project_deliverables enable row level security;
create policy project_phases_read on project_phases for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'marketing', 'pm', 'developer'));
create policy project_phases_write on project_phases for all to authenticated
  using ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm')) or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm')) or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
create policy project_deliverables_read on project_deliverables for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'marketing', 'pm', 'developer'));
create policy project_deliverables_write on project_deliverables for all to authenticated
  using ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm')) or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm')) or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
create policy project_phases_test_user_all on project_phases for all to authenticated
  using (get_my_is_test_user() and exists (select 1 from projects p where p.id = project_phases.project_id and p.is_test))
  with check (get_my_is_test_user() and exists (select 1 from projects p where p.id = project_phases.project_id and p.is_test));
grant all on projects, project_phases, project_deliverables to authenticated, service_role;
grant select on profiles to authenticated, service_role;
insert into profiles values
 ('00000000-0000-0000-0000-000000000001','admin'), ('00000000-0000-0000-0000-000000000002','super_admin'),
 ('00000000-0000-0000-0000-000000000003','pm'), ('00000000-0000-0000-0000-000000000004','developer'),
 ('00000000-0000-0000-0000-000000000005','marketing'), ('00000000-0000-0000-0000-000000000006','hr'),
 ('00000000-0000-0000-0000-000000000007','client');
insert into profiles values ('00000000-0000-0000-0000-000000000008','developer', true);  -- Test User (developer)
insert into projects (id, project_id, name, status, is_test) values
 ('10000000-0000-0000-0000-000000000001','P1','one','active',false),
 ('10000000-0000-0000-0000-000000000002','P2','two','archived',false),
 ('10000000-0000-0000-0000-000000000003','P3','three','active',false),
 ('10000000-0000-0000-0000-000000000004','PT','test','active',true);
SQL
P -f "$M/196_role_permissions.sql" >/dev/null || { echo "196 failed"; exit 1; }
CNT() { P -c "select count(*) from role_permissions where action like 'projects.%'"; }

uid_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; marketing) echo 5;; hr) echo 6;; client) echo 7;; testuser) echo 8;; esac; }
# try <who> <sql returning one count>  → allow|deny. Rolled back each time. who = a role name, or service_role / postgres.
try() {
  local who=$1 sql=$2 pre out
  case $who in
    service_role) pre="set local role service_role;";;
    postgres) pre="";;
    *) pre="set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000$(uid_of $who)',true);";;
  esac
  out=$(P 2>/dev/null <<SQL
begin; $pre
$sql
rollback;
SQL
) || { echo deny; return; }
  [ "$(echo "$out" | tail -1)" = "1" ] && echo allow || echo deny
}
upd() { echo "with u as (update projects set $1 where project_id='$2' returning 1) select count(*) from u;"; }
PH='10000000-0000-0000-0000-000000000001'; PT='10000000-0000-0000-0000-000000000004'
OPS=(
 "create|with i as (insert into projects (project_id,name) values ('PX','x') returning 1) select count(*) from i;"
 "edit-name|$(upd "name='n'" P1)"
 "edit-other-col|$(upd "qstash_message_id=null" P1)"
 "status-active-to-hold|$(upd "status='on_hold'" P1)"
 "tags|$(upd "tags=array['z']" P1)"
 "archive|$(upd "status='archived'" P1)"
 "restore|$(upd "status='active'" P2)"
 "soft-delete|$(upd "status='deleted'" P3)"
 "hard-delete|with d as (delete from projects where project_id='P3' returning 1) select count(*) from d;"
 "milestone-insert|with i as (insert into project_phases (project_id,source,name) values ('$PH','manual','m') returning 1) select count(*) from i;"
 "tasklist-insert|with i as (insert into project_deliverables (project_id,source,name) values ('$PH','manual','l') returning 1) select count(*) from i;"
 "programme-phase-insert|with i as (insert into project_phases (project_id,source,name) values ('$PH','programme','pp') returning 1) select count(*) from i;"
 "programme-deliv-insert|with i as (insert into project_deliverables (project_id,source,name) values ('$PH','programme','pd') returning 1) select count(*) from i;"
)
ROLES=(admin super_admin pm developer marketing hr client)
matrix() { for r in "${ROLES[@]}"; do for o in "${OPS[@]}"; do echo "$r ${o%%|*} $(try "$r" "${o#*|}")"; done; done; }

echo "== before 201 (old policies)"
matrix > "$S/m_before.txt"
echo "== apply 201 WITHOUT 200 (201 carries the seed itself)"
eq "projects.* rows before 201" "$(CNT)" 0
P -f "$M/201_projects_rls_my_permission.sql" >/dev/null 2>"$S/err201.txt" && ok "201 applies" || { bad "201 failed: $(head -3 "$S/err201.txt")"; }
eq "projects.* rows after 201" "$(CNT)" 50
eq "history rows (seed is not logged)" "$(P -c 'select count(*) from role_permissions_history')" 0
P -f "$M/201_projects_rls_my_permission.sql" >/dev/null 2>&1 && ok "201 re-apply is clean" || bad "201 re-apply failed"
eq "projects.* rows after re-apply" "$(CNT)" 50
P -f "$M/200_role_permissions_projects_seed.sql" >/dev/null && eq "200 after 201 changes nothing" "$(CNT)" 50
eq "marker function as authenticated" "$(P -c "begin; set local role authenticated; select projects_rls_converted(); rollback;" | grep -c '^t$')" 1
eq "marker function as anon is denied" "$(P -c "begin; set local role anon; select projects_rls_converted(); rollback;" 2>&1 | grep -c 'permission denied')" 1
eq "201 guard trigger present" "$(P -c "select count(*) from pg_trigger where tgrelid='projects'::regclass and tgname='projects_guard_update' and tgenabled='O'")" 1

echo "== defaults: before vs after"
matrix > "$S/m_after.txt"
D=$(diff "$S/m_before.txt" "$S/m_after.txt" | grep '^[<>]' | sort)
EXPECT=$(printf '%s\n' "< marketing archive allow" "> marketing archive deny" "< marketing hard-delete allow" "> marketing hard-delete deny" \
  "< marketing restore allow" "> marketing restore deny" "< marketing soft-delete allow" "> marketing soft-delete deny" | sort)
[ "$D" = "$EXPECT" ] && ok "only marketing archive/restore/soft-delete/hard-delete changed (allow→deny)" || { bad "unexpected matrix diff:"; echo "$D"; }
diff <(grep -E ' programme-' "$S/m_before.txt") <(grep -E ' programme-' "$S/m_after.txt") >/dev/null && ok "programme rows identical for every role (28 cells)" || bad "programme rows changed"
echo "after-201 default matrix (allow count per role):"; for r in "${ROLES[@]}"; do echo "  $r $(grep -c "^$r .* allow" "$S/m_after.txt")/${#OPS[@]}"; done

echo "== task 564: migration 206 (helper EXECUTE grants) must not change this matrix"
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null 2>&1 && ok "206 applies on top" || bad "206 failed"
matrix > "$S/m509a_206.txt"
diff "$S/m_after.txt" "$S/m509a_206.txt" >/dev/null && ok "matrix after 206 equals the matrix before it (m509a)" || { bad "206 changed the matrix"; diff "$S/m_after.txt" "$S/m509a_206.txt" | head; }
echo "== service_role / postgres bypass the guard trigger even with every role set to none"
P -c "update role_permissions set scope='none' where action like 'projects.%' and scope <> 'none'" >/dev/null
eq "service_role tags update"   "$(try service_role "$(upd "tags=array['s']" P1)")" allow
eq "service_role archive"       "$(try service_role "$(upd "status='archived'" P1)")" allow
eq "service_role soft-delete"   "$(try service_role "$(upd "status='deleted'" P3)")" allow
eq "postgres (cron / definer)"  "$(try postgres "$(upd "name='pg'" P1)")" allow
eq "pm blocked everywhere once all keys none (edit)" "$(try pm "$(upd "name='n'" P1)")" deny
eq "pm blocked (tags)"          "$(try pm "$(upd "tags=array['z']" P1)")" deny
eq "pm blocked (create)"        "$(try pm "${OPS[0]#*|}")" deny
eq "admin still full (missing/none rows → all)" "$(try admin "$(upd "status='archived'" P1)")" allow
echo "== Test User on test rows / non-test rows (all keys none)"
eq "test user edits a test project"      "$(try testuser "$(upd "name='n'" PT)")" allow
eq "test user archives a test project"   "$(try testuser "$(upd "status='archived'" PT)")" allow
eq "test user tags a test project"       "$(try testuser "$(upd "tags=array['z']" PT)")" allow
eq "test user can't edit a real project" "$(try testuser "$(upd "name='n'" P1)")" deny
eq "test user can't archive a real project" "$(try testuser "$(upd "status='archived'" P1)")" deny
eq "test user milestone on test project" "$(try testuser "with i as (insert into project_phases (project_id,source,name) values ('$PT','manual','m') returning 1) select count(*) from i;")" allow

reset() { P -c "delete from role_permissions where action like 'projects.%'" >/dev/null; P -f "$M/201_projects_rls_my_permission.sql" >/dev/null 2>&1; }
set_cell() { P -c "update role_permissions set scope='$3' where role='$1' and action='$2'" >/dev/null; }
echo "== independent archive / delete / tags / edit checks (status flips that touch two keys)"
dk() { reset; set_cell pm "$1" "$2"; [ -n "${3:-}" ] && set_cell pm "$3" "$4"; true; }
# States for the cases below: P1 active, P2 deleted, P3 archived (restored to the original states afterwards).
setup_states() { P -c "update projects set status='active', tags='{a}' where project_id='P1'; update projects set status='deleted' where project_id='P2'; update projects set status='archived' where project_id='P3'" >/dev/null; }
restore_states() { P -c "update projects set status='active', tags='{}' where project_id in ('P1','P3'); update projects set status='archived' where project_id='P2'" >/dev/null; }
dk projects.delete none; setup_states
eq "pm delete=none: archived → deleted denied (QA repro)" "$(try pm "$(upd "status='deleted'" P3)")" deny
eq "pm delete=none: deleted → archived denied"           "$(try pm "$(upd "status='archived'" P2)")" deny
eq "pm delete=none: deleted → active denied (undelete)"  "$(try pm "$(upd "status='active'" P2)")" deny
eq "pm delete=none: archived → active still allowed"     "$(try pm "$(upd "status='active'" P3)")" allow
eq "pm delete=none: active → archived still allowed"     "$(try pm "$(upd "status='archived'" P1)")" allow
dk projects.archive none; setup_states
eq "pm archive=none: archived → deleted denied"          "$(try pm "$(upd "status='deleted'" P3)")" deny
eq "pm archive=none: deleted → archived denied"          "$(try pm "$(upd "status='archived'" P2)")" deny
eq "pm archive=none: deleted → active still allowed"     "$(try pm "$(upd "status='active'" P2)")" allow
eq "pm archive=none: active → deleted still allowed"     "$(try pm "$(upd "status='deleted'" P1)")" allow
dk projects.manage_tags none; setup_states
eq "pm tags=none: archive + tags change in one update denied" "$(try pm "$(upd "status='archived', tags=array['z']" P1)")" deny
eq "pm tags=none: archive alone allowed"                 "$(try pm "$(upd "status='archived'" P1)")" allow
dk projects.archive none; setup_states
eq "pm archive=none: tags + archive in one update denied" "$(try pm "$(upd "tags=array['z'], status='archived'" P1)")" deny
eq "pm archive=none: tags alone allowed"                 "$(try pm "$(upd "tags=array['z']" P1)")" allow
dk projects.edit none; setup_states
eq "pm edit=none: archive + name change denied"          "$(try pm "$(upd "status='archived', name='n'" P1)")" deny
eq "pm edit=none: archive alone allowed"                 "$(try pm "$(upd "status='archived'" P1)")" allow
eq "pm edit=none: archived → deleted allowed (own keys only)" "$(try pm "$(upd "status='deleted'" P3)")" allow
eq "pm edit=none: active → on_hold denied"               "$(try pm "$(upd "status='on_hold'" P1)")" deny
dk projects.edit none projects.archive none; setup_states
eq "pm edit+archive=none: deleted → archived denied"     "$(try pm "$(upd "status='archived'" P2)")" deny
reset; restore_states
echo "== missing row → none (delete pm's rows)"
P -c "update role_permissions set scope='all' where role='pm' and action like 'projects.%' and action not in ('projects.set_owner','projects.manage_members')" >/dev/null
eq "pm all-keys restored: edit" "$(try pm "$(upd "name='n'" P1)")" allow
P -c "delete from role_permissions where role='pm' and action='projects.edit'" >/dev/null
eq "pm edit row missing → deny" "$(try pm "$(upd "name='n'" P1)")" deny
eq "pm tags still allowed (own key)" "$(try pm "$(upd "tags=array['z']" P1)")" allow
eq "pm archive still allowed (own key)" "$(try pm "$(upd "status='archived'" P1)")" allow
eq "pm plain status change needs edit" "$(try pm "$(upd "status='on_hold'" P1)")" deny

echo "== narrowed / widened cells (reset to defaults first, then change one cell)"
reset
set_cell pm projects.edit none
eq "narrowed: pm edit denied"           "$(try pm "$(upd "name='n'" P1)")" deny
eq "narrowed: pm tags still allowed"    "$(try pm "$(upd "tags=array['z']" P1)")" allow
eq "narrowed: pm archive still allowed" "$(try pm "$(upd "status='archived'" P1)")" allow
eq "narrowed: pm create still allowed"  "$(try pm "${OPS[0]#*|}")" allow
reset
set_cell pm projects.manage_milestones none
eq "narrowed: pm milestone denied"      "$(try pm "${OPS[9]#*|}")" deny
eq "narrowed: pm programme phase row unaffected (still denied, as before)" "$(try pm "${OPS[11]#*|}")" deny
eq "narrowed: marketing programme phase row unaffected (allowed)" "$(try marketing "${OPS[11]#*|}")" allow
reset
set_cell developer projects.create all; set_cell developer projects.edit all; set_cell developer projects.manage_tags all
eq "widened: developer create"          "$(try developer "${OPS[0]#*|}")" allow
eq "widened: developer edit"            "$(try developer "$(upd "name='n'" P1)")" allow
eq "widened: developer tags"            "$(try developer "$(upd "tags=array['z']" P1)")" allow
eq "widened: developer still can't archive" "$(try developer "$(upd "status='archived'" P1)")" deny
eq "widened: developer still can't soft-delete" "$(try developer "$(upd "status='deleted'" P3)")" deny
eq "widened: developer still can't hard-delete" "$(try developer "${OPS[8]#*|}")" deny
set_cell developer projects.delete all
eq "widened: developer hard-delete"     "$(try developer "${OPS[8]#*|}")" allow
eq "widened: developer soft-delete"     "$(try developer "$(upd "status='deleted'" P3)")" allow
reset
set_cell developer projects.manage_milestones all; set_cell developer projects.manage_tasklists all
eq "widened: developer milestone (read policy lets developer see phases)" "$(try developer "${OPS[9]#*|}")" allow
eq "widened: developer tasklist"        "$(try developer "${OPS[10]#*|}")" allow
eq "widened: developer programme phase row still denied" "$(try developer "${OPS[11]#*|}")" deny
set_cell marketing projects.manage_milestones all
eq "widened: marketing milestone"       "$(try marketing "${OPS[9]#*|}")" allow
reset
eq "reset restores the default matrix" "$(matrix | diff - "$S/m_after.txt" | wc -l | tr -d ' ')" 0

echo "== rollback block from the 201 header restores the old matrix"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/201_projects_rls_my_permission.sql" | grep -E '^-- ' | sed -e 's/^-- //' \
  | grep -vE '^(─|\(migration|then re-apply|cell, which|Rollback|drop the|Also)' | grep -vE '^─' > "$S/rollback201.sql"
P -f "$S/rollback201.sql" >/dev/null 2>"$S/errrb.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb.txt")"
matrix > "$S/m_rolled.txt"
diff "$S/m_before.txt" "$S/m_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-201 matrix" || { bad "rollback matrix differs"; diff "$S/m_before.txt" "$S/m_rolled.txt" | head; }
eq "guard trigger gone after rollback" "$(P -c "select count(*) from pg_trigger where tgname='projects_guard_update'")" 0
eq "projects.* rows after rollback" "$(CNT)" 0
P -f "$M/200_role_permissions_projects_seed.sql" >/dev/null && eq "re-applying 200 restores its 30 rows" "$(CNT)" 30

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "FAILURES"; exit 1; }
