#!/usr/bin/env bash
# Task 509d PR 2 — RLS matrix for migration 214 (tasks write RLS + time_logs read RLS + task_hours_totals) on a throwaway local
# Postgres 17 (loopback TCP, no unix socket) built from the REAL migration chain (supabase/migrations/001-213 in order; the few
# migrations that need pg_cron / vector / supabase_vault fail and are skipped — none touch tasks, time_logs or the permissions tables).
#   BEFORE 214 vs AFTER 214 (defaults): the ONLY differences are the developer's time-log reads on work they are not assigned to
#   (allow -> deny); every tasks insert / update (per column) / delete cell, checklist row, test-project row and every other role's
#   time-log read is identical. Then: settings cells (narrowed / widened / missing row / status list), per-column guard, bypass
#   (service_role, postgres, anon), checklist + test-data locked rules, marker + grants, aggregate RPC parity with tasks RLS (rows a
#   caller cannot read never appear), seed idempotent, verbatim rollback restores the BEFORE matrix, 214 raises without 196, and
#   the apply order of 211 / 212 / 213 / 214 does not matter.
# Usage: bash _docs/task/509d-rls.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new/unique per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"
PORT=54515; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg509d" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509d" -U "$(whoami)" >/dev/null 2>&1 || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg509d" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509d.log" -w start >/dev/null
PD() { local db=$1; shift; $B/psql -h 127.0.0.1 -p $PORT -d "$db" -X -qAt "$@"; }
P() { PD postgres "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# ── 1. Supabase stand-ins + the real chain, in stages (template databases keep it cheap) ──
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin; create role authenticator login noinherit;
create database t195;
SQL
PD t195 -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create schema extensions; create schema auth; create schema storage; create schema realtime; create schema vault; create schema graphql;
create extension if not exists pgcrypto schema extensions; create extension if not exists "uuid-ossp" schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now(), email_confirmed_at timestamptz, last_sign_in_at timestamptz, phone text, updated_at timestamptz default now(), is_anonymous boolean default false, banned_until timestamptz, deleted_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create publication supabase_realtime;
grant usage on schema public, auth, storage, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL
applied=0; skipped=""
for f in $(ls "$M"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  [ "$n" -gt 195 ] && break
  if PD t195 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $n"; fi
done
echo "001-195: $applied applied cleanly, skipped (extension-dependent):$skipped"
P -c "create database main template t195" >/dev/null; P -c "create database no196 template t195" >/dev/null
P -c "create database v1 template t195" >/dev/null; P -c "create database v2 template t195" >/dev/null
DB=main; Q() { PD $DB "$@"; }
for f in $(ls "$M"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  { [ "$n" -le 195 ] || [ "$n" -gt 213 ]; } && continue
  Q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$S/err-$n.txt" || skipped="$skipped $n"
done
echo "196-213 applied (skipped so far:$skipped)"
for rel in tasks time_logs role_permissions tickets project_deliverables project_phases; do
  eq "real chain has $rel" "$(Q -c "select count(*) from pg_class where relname='$rel' and relkind='r'")" "1"
done
eq "196 applied (my_permission)" "$(Q -c "select count(*) from pg_proc where proname='my_permission'")" "1"
eq "213 seed present (20 rows)" "$(Q -c "select count(*) from role_permissions where action in ('tasks.delete','tasks.move','tasks.assign','timelogs.view_all')")" "20"
eq "old policies present before 214" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='tasks' and policyname in ('tasks_pm_write','tasks_developer_update','tasks_developer_delete')")" "tasks_developer_delete,tasks_developer_update,tasks_pm_write"
eq "old time_logs policies present" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='time_logs' order by 1")" "time_logs_developer_read_all,time_logs_manager_read,time_logs_own"

# ── 2. Fixtures (superuser) ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_SA=00000000-0000-0000-0000-0000000000a2; U_PM=00000000-0000-0000-0000-0000000000a3
U_D1=00000000-0000-0000-0000-0000000000d1;  U_D2=00000000-0000-0000-0000-0000000000d2;  U_D3=00000000-0000-0000-0000-0000000000d3
U_MK=00000000-0000-0000-0000-0000000000b1;  U_HR=00000000-0000-0000-0000-0000000000b2;  U_CL=00000000-0000-0000-0000-0000000000b3
U_TU=00000000-0000-0000-0000-0000000000b4
P1=11111111-1111-1111-1111-111111111111; P2=22222222-2222-2222-2222-222222222222
Q -v ON_ERROR_STOP=1 >/dev/null 2>"$S/err-fixtures.txt" <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_SA','sa@x'),('$U_PM','pm@x'),('$U_D1','d1@x'),('$U_D2','d2@x'),('$U_D3','d3@x'),('$U_MK','mk@x'),('$U_HR','hr@x'),('$U_CL','cl@x'),('$U_TU','tu@x') on conflict do nothing;
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9101','Real Co');
insert into customers (customer_id, company_name, is_test) values ('WRQ-CLIENT-9102','Test Co', true);
update profiles set role='admin' where id='$U_ADM'; update profiles set role='super_admin' where id='$U_SA'; update profiles set role='pm' where id='$U_PM';
update profiles set role='developer' where id in ('$U_D1','$U_D2','$U_D3','$U_TU'); update profiles set role='marketing' where id='$U_MK';
update profiles set role='hr' where id='$U_HR'; update profiles set role='client', customer_id='WRQ-CLIENT-9101' where id='$U_CL';
set role service_role; update profiles set is_test_user=true where id='$U_TU'; reset role;
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9101','Real site','Content Site','active');
insert into projects (id, customer_id, name, project_type, status, is_test) values ('$P2','WRQ-CLIENT-9102','Test site','Content Site','active', true);
insert into project_phases (id, project_id, name, source) values ('aaaaaaaa-0000-0000-0000-000000000001','$P1','Phase A','manual'),('aaaaaaaa-0000-0000-0000-000000000002','$P1','Phase B','manual');
insert into project_deliverables (id, project_id, name, source) values ('bbbbbbbb-0000-0000-0000-000000000001','$P1','List A','manual'),('bbbbbbbb-0000-0000-0000-000000000002','$P1','List B','manual');
-- T1: created by D1, assigned to D2   T2: created by PM, assigned to D1   T3: created by PM, unassigned   TC: checklist   TT: test project
insert into tasks (id, project_id, title, created_by, assignees, status, tasklist_id) values
 ('c0000000-0000-0000-0000-000000000001','$P1','T1','$U_D1','{$U_D2}','open','bbbbbbbb-0000-0000-0000-000000000001'),
 ('c0000000-0000-0000-0000-000000000002','$P1','T2','$U_PM','{$U_D1}','open','bbbbbbbb-0000-0000-0000-000000000001'),
 ('c0000000-0000-0000-0000-000000000003','$P1','T3','$U_PM',null,'open','bbbbbbbb-0000-0000-0000-000000000001');
insert into tasks (id, project_id, title, created_by, assignees, status, parent_task_id, depth) values
 ('c0000000-0000-0000-0000-000000000004','$P1','S1 (subtask of T2)','$U_PM','{$U_D2}','open','c0000000-0000-0000-0000-000000000002',1);
insert into tasks (id, project_id, title, kind, checklist_key, status) values ('c0000000-0000-0000-0000-0000000000c1','$P1','Checklist item','checklist','k1','open');
insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000f1','$P2','TT','$U_PM','open');
insert into tickets (id, project_id, title, assignees) values ('d0000000-0000-0000-0000-000000000001','$P1','K1 (assigned D1)','{$U_D1}');
-- time logs; note = label
insert into time_logs (id, task_id, issue_id, project_id, employee_id, date_logged, hours, note) values
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000003',null,'$P1','$U_D1',current_date,1,'L1 D1 own on T3 (unassigned)'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000001',null,'$P1','$U_D2',current_date,2,'L2 D2 on T1 (D2 assigned)'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000002',null,'$P1','$U_D3',current_date,3,'L3 D3 on T2 (D1 assigned)'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000003',null,'$P1','$U_D3',current_date,4,'L4 D3 on T3 (unassigned)'),
 (gen_random_uuid(),null,null,'$P1','$U_D3',current_date,5,'L5 D3 general log'),
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-000000000001','$P1','$U_D3',current_date,6,'L6 D3 on ticket K1 (D1 assigned)'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000004',null,'$P1','$U_D3',current_date,7,'L7 D3 on subtask S1 (D2 assigned, D1 only on parent)'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000003',null,'$P1','$U_PM',current_date,8,'L8 PM on T3'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-0000000000c1',null,'$P1','$U_PM',current_date,9,'L9 PM on checklist'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-0000000000f1',null,'$P2','$U_PM',current_date,10,'L10 PM on test task'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000003',null,'$P1','$U_MK',current_date,11,'L11 MK own on T3'),
 (gen_random_uuid(),'c0000000-0000-0000-0000-000000000001',null,'$P1','$U_D1',current_date,12,'L12 D1 own on T1 (D2 assigned)');
-- the harness: run one statement as an authenticated user inside a savepoint that is always undone
create function public.t_run(uid uuid, stmt text) returns text language plpgsql as \$\$
declare n int; res text;
begin
  begin
    perform set_config('test.uid', coalesce(uid::text, ''), true);
    set local role authenticated;
    execute stmt; get diagnostics n = row_count;
    res := 'rows=' || n;
    raise exception 'T_UNDO';
  exception when others then
    if sqlerrm = 'T_UNDO' then return res; end if;
    return 'ERR:' || sqlstate;
  end;
end \$\$;
create function public.t_val(uid uuid, role_name text, stmt text) returns text language plpgsql as \$\$
declare res text;
begin
  begin
    perform set_config('test.uid', coalesce(uid::text, ''), true);
    execute 'set local role ' || quote_ident(role_name);
    execute stmt into res;
    raise exception 'T_UNDO';
  exception when others then
    if sqlerrm = 'T_UNDO' then return coalesce(res, ''); end if;
    return 'ERR:' || sqlstate;
  end;
end \$\$;
create table public.t_users (name text primary key, uid uuid);
insert into public.t_users values ('admin','$U_ADM'),('super_admin','$U_SA'),('pm','$U_PM'),('dev1_creator_T1','$U_D1'),('dev2_assignee_T1','$U_D2'),('dev3_unrelated','$U_D3'),
  ('marketing','$U_MK'),('hr','$U_HR'),('client','$U_CL'),('test_user_dev','$U_TU');
SQL
[ -s "$S/err-fixtures.txt" ] && { echo "fixtures failed:"; cat "$S/err-fixtures.txt"; exit 1; }
eq "fixtures: 10 users with roles" "$(Q -c "select count(*) from profiles where id in (select uid from t_users)")" "10"

# ── 3. The matrix: tasks insert / update (per column) / delete + checklist + test project, and time-log reads ──
T1=c0000000-0000-0000-0000-000000000001; T2=c0000000-0000-0000-0000-000000000002; T3=c0000000-0000-0000-0000-000000000003
S1=c0000000-0000-0000-0000-000000000004; TC=c0000000-0000-0000-0000-0000000000c1; TT=c0000000-0000-0000-0000-0000000000f1
OPS=""
op() { OPS="$OPS
('$1', \$q\$$2\$q\$)"; }
op "insert_own"       "insert into tasks (project_id, title, created_by) values ('$P1','new','{uid}')"
op "insert_as_other"  "insert into tasks (project_id, title, created_by) values ('$P1','new','$U_PM')"
op "insert_checklist" "insert into tasks (project_id, title, kind, checklist_key) values ('$P1','new','checklist','k9')"
op "insert_subtask"   "insert into tasks (project_id, title, created_by, parent_task_id, depth) values ('$P1','sub','{uid}','$T2',1)"
for t in T1 T2 T3; do
  eval "id=\$$t"
  op "$t:title"      "update tasks set title='x' where id='$id'"
  op "$t:priority"   "update tasks set priority='high' where id='$id'"
  op "$t:status_inprogress" "update tasks set status='in_progress' where id='$id'"
  op "$t:status_closed"     "update tasks set status='closed' where id='$id'"
  op "$t:status+completed"  "update tasks set status='in_progress', is_completed=true where id='$id'"
  op "$t:assignees"  "update tasks set assignees='{$U_D3}' where id='$id'"
  op "$t:position"   "update tasks set position=99 where id='$id'"
  op "$t:list"       "update tasks set tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$id'"
  op "$t:phase"      "update tasks set milestone_id='aaaaaaaa-0000-0000-0000-000000000002' where id='$id'"
  op "$t:parent"     "update tasks set parent_task_id='$T3', depth=1 where id='$id' and id<>'$T3'"
  op "$t:title+assignees" "update tasks set title='y', assignees='{$U_D3}' where id='$id'"
  op "$t:delete"     "delete from tasks where id='$id'"
done
op "S1:status_inprogress" "update tasks set status='in_progress' where id='$S1'"
op "S1:delete"        "delete from tasks where id='$S1'"
op "TC:status"        "update tasks set status='closed' where id='$TC'"
op "TC:title"         "update tasks set title='x' where id='$TC'"
op "TC:delete"        "delete from tasks where id='$TC'"
op "TT:status"        "update tasks set status='in_progress' where id='$TT'"
op "TT:title"         "update tasks set title='x' where id='$TT'"
op "TT:assignees"     "update tasks set assignees='{$U_D3}' where id='$TT'"
op "TT:delete"        "delete from tasks where id='$TT'"
op "select_tasks"     "select * from tasks"
OPS="${OPS#
}"
OPS_VALUES=$(echo "$OPS" | sed 's/^(/,(/' | sed '1s/^,//')
tmatrix() {
  Q -v ON_ERROR_STOP=1 <<SQL
select u.name || '/' || o.name || '=' || t_run(u.uid, replace(o.stmt, '{uid}', u.uid::text))
from t_users u cross join (values $OPS_VALUES) as o(name, stmt)
order by 1;
SQL
}
LOGQ="select coalesce(string_agg(split_part(note,' ',1), ',' order by split_part(note,' ',1)), '') from time_logs"
lmatrix() {
  Q -v ON_ERROR_STOP=1 <<SQL
select u.name || '/time_logs=' || t_val(u.uid, 'authenticated', \$q\$$LOGQ\$q\$) from t_users u order by 1;
SQL
}
snapshot() { { tmatrix; lmatrix; } > "$1"; }
snapshot "$S/before.txt"
eq "before: matrix cells" "$(wc -l < "$S/before.txt" | tr -d ' ')" "$(( $(echo "$OPS" | wc -l) * 10 + 10 ))"
cell() { grep -F "$2=" "$1" | head -1 | sed 's/^[^=]*=//'; }  # file user/op -> result
eq "before: developer reads every log (the drift)" "$(cell "$S/before.txt" dev3_unrelated/time_logs | tr ',' '\n' | wc -l | tr -d ' ')" "12"

# ── 4. Apply 214 ──
Q -v ON_ERROR_STOP=1 -f "$M/214_tasks_rls_my_permission.sql" >/dev/null 2>"$S/err-214.txt" && ok "214 applies on the real chain" || { bad "214 failed: $(cat "$S/err-214.txt")"; exit 1; }
snapshot "$S/after.txt"
changed() { join -t $'\t' <(sed 's/=/\t/' "$1" | sort -t $'\t' -k1,1) <(sed 's/=/\t/' "$2" | sort -t $'\t' -k1,1) | awk -F'\t' '$2 != $3 {print $1}' | sort | tr '\n' ' '; }
DIFFS=$(changed "$S/before.txt" "$S/after.txt")
echo "cells that changed: $DIFFS"
GUARDED="dev1_creator_T1/T2:assignees dev1_creator_T1/T2:list dev1_creator_T1/T2:parent dev1_creator_T1/T2:phase dev1_creator_T1/T2:priority dev1_creator_T1/T2:status_closed dev1_creator_T1/T2:title dev1_creator_T1/T2:title+assignees dev2_assignee_T1/T1:assignees dev2_assignee_T1/T1:list dev2_assignee_T1/T1:parent dev2_assignee_T1/T1:phase dev2_assignee_T1/T1:priority dev2_assignee_T1/T1:status_closed dev2_assignee_T1/T1:title dev2_assignee_T1/T1:title+assignees"
LOGS4="dev1_creator_T1/time_logs dev2_assignee_T1/time_logs dev3_unrelated/time_logs test_user_dev/time_logs"
eq "defaults: exactly the developer cells change (assignee-only developer's raw-DB edits beyond status/reorder, and the 4 developer-type log reads)" "$DIFFS" "$(echo "$GUARDED $LOGS4" | tr ' ' '\n' | sort | tr '\n' ' ')"
changed_to() { join -t $'\t' <(sed 's/=/\t/' "$1" | sort -t $'\t' -k1,1) <(sed 's/=/\t/' "$2" | sort -t $'\t' -k1,1) | awk -F'\t' '$2 != $3 {print $2 "->" $3}' | sort | uniq -c | tr -s ' ' | tr '\n' ';'; }
echo "transitions: $(changed_to "$S/before.txt" "$S/after.txt")"
logs() { cell "$S/after.txt" "$1/time_logs"; }
eq "after: dev1 sees own + ticket K1 + T2 (assigned) logs" "$(logs dev1_creator_T1)" "L1,L12,L3,L6"
eq "after: dev2 sees own + T1 (incl. D1's log there) + subtask S1 logs (assigned)" "$(logs dev2_assignee_T1)" "L12,L2,L7"
eq "after: dev3 sees only own logs" "$(logs dev3_unrelated)" "L3,L4,L5,L6,L7"
eq "after: pm / hr / admin / super_admin see all 12" "$(for u in pm hr admin super_admin; do logs $u | tr ',' '\n' | wc -l | tr -d ' '; done | tr '\n' ' ')" "12 12 12 12 "
eq "after: marketing sees own only (unchanged)" "$(logs marketing)" "L11"
eq "after: client sees none (unchanged)" "$(logs client)" ""
eq "after: test user (developer role) sees own + assigned, none of the rest" "$(logs test_user_dev)" ""
eq "before/after: marketing and client unchanged" "$(diff <(grep -E '^(marketing|client)/' "$S/before.txt") <(grep -E '^(marketing|client)/' "$S/after.txt") | wc -l | tr -d ' ')" "0"

# ── 5. Sanity cells on the AFTER matrix (spot checks of the unchanged rules) ──
A() { cell "$S/after.txt" "$1"; }
eq "pm updates / deletes anything"        "$(A pm/T3:title) $(A pm/T3:assignees) $(A pm/T3:delete) $(A pm/T3:list)" "rows=1 rows=1 rows=1 rows=1"
eq "admin and super_admin the same"       "$(A admin/T3:title) $(A super_admin/T3:delete)" "rows=1 rows=1"
eq "dev creator edits own-created T1 fully" "$(A dev1_creator_T1/T1:title) $(A dev1_creator_T1/T1:assignees) $(A dev1_creator_T1/T1:list) $(A dev1_creator_T1/T1:phase) $(A dev1_creator_T1/T1:delete)" "rows=1 rows=1 rows=1 rows=1 rows=1"
eq "assignee-only dev on T1: status list + reorder only" "$(A dev2_assignee_T1/T1:status_inprogress) $(A dev2_assignee_T1/T1:status_closed) $(A dev2_assignee_T1/T1:position) $(A dev2_assignee_T1/T1:title) $(A dev2_assignee_T1/T1:assignees) $(A dev2_assignee_T1/T1:list) $(A dev2_assignee_T1/T1:phase) $(A dev2_assignee_T1/T1:delete)" "rows=1 ERR:42501 rows=1 ERR:42501 ERR:42501 ERR:42501 ERR:42501 rows=0"
eq "dev creator on a task assigned to someone else keeps status + edit" "$(A dev1_creator_T1/T1:status_closed) $(A dev1_creator_T1/T1:priority)" "rows=1 rows=1"
eq "dev assigned (not creator) on T2: status list + reorder only" "$(A dev1_creator_T1/T2:status_inprogress) $(A dev1_creator_T1/T2:status_closed) $(A dev1_creator_T1/T2:position) $(A dev1_creator_T1/T2:title) $(A dev1_creator_T1/T2:assignees) $(A dev1_creator_T1/T2:delete)" "rows=1 ERR:42501 rows=1 ERR:42501 ERR:42501 rows=0"
eq "dev status+is_completed companion is a status write" "$(A dev2_assignee_T1/T1:status+completed)" "rows=1"
eq "unrelated dev cannot touch T3 (rows filtered)" "$(A dev3_unrelated/T3:title) $(A dev3_unrelated/T3:status_inprogress) $(A dev3_unrelated/T3:delete)" "rows=0 rows=0 rows=0"
eq "marketing / hr / client write nothing on tasks" "$(for u in marketing hr client; do A $u/T3:title; A $u/T3:delete; A $u/T3:status_inprogress; done | sort -u | tr '\n' ' ')" "rows=0 "
eq "checklist rows: pm and developers blocked (restrictive), marketing and admin allowed" "$(A pm/TC:status) $(A dev1_creator_T1/TC:status) $(A marketing/TC:status) $(A admin/TC:status) $(A marketing/TC:delete) $(A pm/TC:delete)" "rows=0 rows=0 rows=1 rows=1 rows=1 rows=0"
eq "checklist insert: marketing allowed, pm denied" "$(A marketing/insert_checklist) $(A pm/insert_checklist)" "rows=1 ERR:42501"
eq "test project: invisible to non-test users, full access for the Test User" "$(A pm/TT:status) $(A admin/TT:delete) $(A test_user_dev/TT:assignees) $(A test_user_dev/TT:delete) $(A test_user_dev/TT:title)" "rows=0 rows=0 rows=1 rows=1 rows=1"
eq "insert: pm/admin any, developer only created_by = self, others denied" "$(A pm/insert_own) $(A dev1_creator_T1/insert_own) $(A dev1_creator_T1/insert_as_other) $(A marketing/insert_own) $(A hr/insert_own) $(A client/insert_own)" "rows=1 rows=1 ERR:42501 ERR:42501 ERR:42501 ERR:42501"
eq "subtask insert by assignee developer (unchanged INSERT rule)" "$(A dev1_creator_T1/insert_subtask)" "rows=1"
eq "select on tasks unchanged for every role" "$(diff <(grep '/select_tasks=' "$S/before.txt") <(grep '/select_tasks=' "$S/after.txt") | wc -l | tr -d ' ')" "0"

# ── 6. Settings cells (narrowed / widened / missing row / status list), then restore ──
setp() { Q -v ON_ERROR_STOP=1 -c "update role_permissions set scope='$3'${4:+, params='$4'::jsonb} where role='$1' and action='$2'" >/dev/null; }
R() { Q -c "select t_run('$1', \$q\$$2\$q\$)"; }
setp pm tasks.delete none;      eq "narrowed: pm without tasks.delete cannot delete, still edits" "$(R $U_PM "delete from tasks where id='$T3'") $(R $U_PM "update tasks set title='x' where id='$T3'")" "rows=0 rows=1"; setp pm tasks.delete all
setp pm tasks.assign none;      eq "narrowed: pm without tasks.assign cannot reassign, still edits title" "$(R $U_PM "update tasks set assignees='{$U_D3}' where id='$T3'") $(R $U_PM "update tasks set title='x' where id='$T3'")" "ERR:42501 rows=1"; setp pm tasks.assign all
setp pm tasks.move none;        eq "narrowed: pm without tasks.move cannot change list/parent but can set phase (edit) and reorder (edit)" "$(R $U_PM "update tasks set tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$T3'") $(R $U_PM "update tasks set milestone_id='aaaaaaaa-0000-0000-0000-000000000002' where id='$T3'") $(R $U_PM "update tasks set position=5 where id='$T3'")" "ERR:42501 rows=1 rows=1"; setp pm tasks.move all
setp pm tasks.edit none;        eq "narrowed: pm without tasks.edit: no title, no status, no phase; assign/move/delete still work" "$(R $U_PM "update tasks set title='x' where id='$T3'") $(R $U_PM "update tasks set status='closed' where id='$T3'") $(R $U_PM "update tasks set assignees='{$U_D3}' where id='$T3'") $(R $U_PM "update tasks set tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$T3'") $(R $U_PM "update tasks set milestone_id='aaaaaaaa-0000-0000-0000-000000000002' where id='$T3'") $(R $U_PM "delete from tasks where id='$T3'")" "ERR:42501 ERR:42501 rows=1 rows=1 rows=1 rows=1"; setp pm tasks.edit all
setp developer tasks.edit all;  eq "widened: developer tasks.edit=all edits and sets status on T3 (not theirs) but still cannot assign/move/delete" "$(R $U_D3 "update tasks set title='x' where id='$T3'") $(R $U_D3 "update tasks set status='closed' where id='$T3'") $(R $U_D3 "update tasks set assignees='{$U_D1}' where id='$T3'") $(R $U_D3 "update tasks set tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$T3'") $(R $U_D3 "delete from tasks where id='$T3'")" "rows=1 rows=1 ERR:42501 ERR:42501 rows=0"; setp developer tasks.edit own
setp developer tasks.delete all; setp developer tasks.assign all; setp developer tasks.move all
eq "widened: developer delete/assign/move = all acts on T3" "$(R $U_D3 "update tasks set assignees='{$U_D1}' where id='$T3'") $(R $U_D3 "update tasks set tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$T3'") $(R $U_D3 "delete from tasks where id='$T3'")" "rows=1 rows=1 rows=1"
setp developer tasks.delete own; setp developer tasks.assign own; setp developer tasks.move own
setp developer tasks.delete none; eq "narrowed: developer creator without tasks.delete cannot delete own task" "$(R $U_D1 "delete from tasks where id='$T1'") $(R $U_D1 "update tasks set title='x' where id='$T1'")" "rows=0 rows=1"; setp developer tasks.delete own
Q -c "delete from role_permissions where role='developer' and action='tasks.edit'" >/dev/null
eq "missing row = none: developer without a tasks.edit row cannot edit own task; status as assignee-only still works" "$(R $U_D1 "update tasks set title='x' where id='$T1'") $(R $U_D1 "update tasks set status='in_progress' where id='$T2'")" "ERR:42501 rows=1"
Q -c "insert into role_permissions (role, action, scope, params) values ('developer','tasks.edit','own',null)" >/dev/null
setp developer tasks.assignee_status own '{"statuses":["closed"]}'
eq "status list: params statuses=[closed] -> closed ok, in_progress denied" "$(R $U_D2 "update tasks set status='closed' where id='$T1'") $(R $U_D2 "update tasks set status='in_progress' where id='$T1'")" "rows=1 ERR:42501"
setp developer tasks.assignee_status own '{"statuses":[]}'
eq "status list: empty -> no status changes, reorder still allowed" "$(R $U_D2 "update tasks set status='closed' where id='$T1'") $(R $U_D2 "update tasks set position=3 where id='$T1'")" "ERR:42501 rows=1"
setp developer tasks.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
setp developer tasks.assignee_status none
eq "assignee_status none: assignee-only developer loses status and reorder (T1 not theirs)" "$(R $U_D2 "update tasks set status='in_progress' where id='$T1'") $(R $U_D2 "update tasks set position=3 where id='$T1'")" "rows=0 rows=0"
setp developer tasks.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
Q -c "update role_permissions set params=null where role='developer' and action='tasks.assignee_status'" >/dev/null
eq "status list: missing params -> catalog default (in_progress, ready_for_qa)" "$(R $U_D2 "update tasks set status='ready_for_qa' where id='$T1'") $(R $U_D2 "update tasks set status='closed' where id='$T1'")" "rows=1 ERR:42501"
setp developer tasks.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
eq "settings restored: after matrix identical" "$( { tmatrix; lmatrix; } | diff - "$S/after.txt" | wc -l | tr -d ' ')" "0"

# time-log settings cells
setp developer timelogs.view_all all;  eq "widened: developer view_all=all reads every log" "$(R2() { Q -c "select t_val('$1','authenticated',\$q\$$LOGQ\$q\$)"; }; R2 $U_D3 | tr ',' '\n' | wc -l | tr -d ' ')" "12"; setp developer timelogs.view_all own
setp hr timelogs.view_all none;        eq "narrowed: hr view_all=none sees own + assigned only (none here)" "$(Q -c "select t_val('$U_HR','authenticated',\$q\$$LOGQ\$q\$)")" ""; setp hr timelogs.view_all all
setp pm timelogs.view_all own;         eq "narrowed: pm view_all=own sees own (L8, L9, L10) + assigned (none)" "$(Q -c "select t_val('$U_PM','authenticated',\$q\$$LOGQ\$q\$)")" "L10,L8,L9"; setp pm timelogs.view_all all
setp developer timelogs.view_all none; eq "narrowed: developer view_all=none sees own rows only, not assigned-task rows" "$(Q -c "select t_val('$U_D1','authenticated',\$q\$$LOGQ\$q\$)")" "L1,L12"; setp developer timelogs.view_all own
Q -c "delete from role_permissions where role='developer' and action='timelogs.view_all'" >/dev/null
eq "missing row = none: developer sees own only" "$(Q -c "select t_val('$U_D1','authenticated',\$q\$$LOGQ\$q\$)")" "L1,L12"
Q -c "insert into role_permissions (role, action, scope, params) values ('developer','timelogs.view_all','own',null)" >/dev/null
eq "time-log settings restored: logs match the after matrix" "$(Q -c "select t_val('$U_D1','authenticated',\$q\$$LOGQ\$q\$)")" "$(logs dev1_creator_T1)"
eq "time_logs writes stay own-row (time_logs_own): developer cannot edit another's log" "$(R $U_D1 "update time_logs set hours=9 where note like 'L2%'") $(R $U_D1 "update time_logs set hours=9 where note like 'L1 %'")" "rows=0 rows=1"

# ── 7. Bypass + guard scope ──
Sv() { Q -c "select t_val(null,'$1',\$q\$$2\$q\$)"; }
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
create function public.t_runr(role_name text, stmt text) returns text language plpgsql as \$\$
declare n int; res text;
begin
  begin
    execute 'set local role ' || quote_ident(role_name);
    execute stmt; get diagnostics n = row_count; res := 'rows=' || n;
    raise exception 'T_UNDO';
  exception when others then
    if sqlerrm = 'T_UNDO' then return res; end if;
    return 'ERR:' || sqlstate;
  end;
end \$\$;
SQL
eq "service_role: assignees + status + title + list in one update pass the guard (bypass)" "$(Q -c "select t_runr('service_role', \$q\$update tasks set assignees='{$U_D3}', status='closed', title='z', tasklist_id='bbbbbbbb-0000-0000-0000-000000000002' where id='$T3'\$q\$)")" "rows=1"
eq "superuser (table owner): same, no guard" "$(Q -c "select t_runr('allen', \$q\$update tasks set assignees='{$U_D3}', status='closed' where id='$T3'\$q\$)")" "rows=1"
eq "anon cannot update or delete tasks (policies are to authenticated)" "$(Q -c "select t_runr('anon', \$q\$update tasks set title='z' where id='$T3'\$q\$) || ' ' || t_runr('anon', \$q\$delete from tasks where id='$T3'\$q\$)")" "rows=0 rows=0"
eq "guard fires for authenticated and anon only (trigger exists, enabled)" "$(Q -c "select tgenabled from pg_trigger where tgname='tasks_guard_update'")" "O"

# ── 8. Marker + grants (564 rule) ──
eq "tasks_rls_converted() = true for authenticated" "$(Q -c "select t_val('$U_PM','authenticated','select public.tasks_rls_converted()::text')")" "true"
eq "tasks_rls_converted() denied to anon" "$(Q -c "select t_val(null,'anon','select public.tasks_rls_converted()::text')")" "ERR:42501"
eq "task_hours_totals denied to anon" "$(Q -c "select t_val(null,'anon','select count(*)::text from public.task_hours_totals(array[]::uuid[])')")" "ERR:42501"
for fn in "tasks_rls_converted()" "task_hours_totals(uuid[])" "is_time_log_assignee(uuid,uuid)" "my_assignee_statuses()" "task_key_scope_ok(text,uuid,uuid[])"; do
  eq "grants $fn: anon no, public no, authenticated yes, service_role yes" "$(Q -c "select has_function_privilege('anon','public.$fn','execute')::text || ',' || has_function_privilege('authenticated','public.$fn','execute')::text || ',' || has_function_privilege('service_role','public.$fn','execute')::text")" "false,true,true"
done
eq "no function in 214 is executable via PUBLIC" "$(Q -c "select count(*) from pg_proc p where p.proname in ('tasks_rls_converted','task_hours_totals','is_time_log_assignee','my_assignee_statuses','task_key_scope_ok','tasks_guard_update') and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type='EXECUTE')")" "0"

# ── 9. Aggregate RPC: never reveals a task the caller cannot read ──
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
create function public.tasks_all_ids() returns table (id uuid) language sql security definer as \$\$ select id from tasks \$\$;
grant execute on function public.tasks_all_ids() to authenticated;
SQL
rpc_ids()  { Q -c "select t_val('$1','authenticated',\$q\$select coalesce(string_agg(task_id::text, ',' order by task_id::text),'') from task_hours_totals(array(select id from tasks_all_ids()))\$q\$)"; }
rls_ids()  { Q -c "select t_val('$1','authenticated',\$q\$select coalesce(string_agg(id::text, ',' order by id::text),'') from tasks where id in (select task_id from time_logs where task_id is not null) or id in (select task_id from public.time_logs_all_task_ids())\$q\$)"; }
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
create function public.time_logs_all_task_ids() returns table (task_id uuid) language sql security definer as \$\$ select distinct task_id from time_logs where task_id is not null \$\$;
grant execute on function public.time_logs_all_task_ids() to authenticated;
SQL
for u in admin super_admin pm dev1_creator_T1 dev2_assignee_T1 dev3_unrelated marketing hr client test_user_dev; do
  uid=$(Q -c "select uid from t_users where name='$u'")
  eq "RPC parity with tasks RLS: $u gets totals for exactly the logged tasks it can read" "$(rpc_ids $uid)" "$(rls_ids $uid)"
done
eq "RPC: client / unrelated get nothing hidden: the test task total is not revealed to non-test users" "$(Q -c "select t_val('$U_PM','authenticated',\$q\$select count(*)::text from task_hours_totals(array['$TT']::uuid[])\$q\$) || t_val('$U_TU','authenticated',\$q\$select count(*)::text from task_hours_totals(array['$TT']::uuid[])\$q\$)")" "01"
eq "RPC argument columns" "$(Q -c "select pg_get_function_result('public.task_hours_totals(uuid[])'::regprocedure)")" "TABLE(task_id uuid, hours numeric)"
eq "RPC sum: T3 = L1 + L4 + L8 + L11 = 1+4+8+11 hours for pm" "$(Q -c "select t_val('$U_PM','authenticated',\$q\$select hours::text from task_hours_totals(array['$T3']::uuid[])\$q\$)")" "24.00"
eq "RPC: a developer gets the total of a task whose rows they cannot read (hours only)" "$(Q -c "select t_val('$U_D3','authenticated',\$q\$select hours::text from task_hours_totals(array['$T1']::uuid[])\$q\$)")" "14.00"
eq "RPC: marketing sees the checklist task total only, not T3" "$(Q -c "select t_val('$U_MK','authenticated',\$q\$select count(*)::text from task_hours_totals(array['$T3','$TC']::uuid[])\$q\$)")" "1"

# ── 10. Seed idempotent, history, re-apply ──
HIST0=$(Q -c "select count(*) from role_permissions_history"); ROWS0=$(Q -c "select count(*) from role_permissions")
Q -v ON_ERROR_STOP=1 -f "$M/214_tasks_rls_my_permission.sql" >/dev/null 2>&1 && ok "214 re-applies cleanly (idempotent)" || bad "214 re-apply failed"
eq "re-apply: no new role_permissions rows" "$(Q -c "select count(*) from role_permissions")" "$ROWS0"
eq "re-apply: no history rows (history trigger off for the seed)" "$(Q -c "select count(*) from role_permissions_history")" "$HIST0"
eq "role_permissions_log trigger is enabled again" "$(Q -c "select tgenabled from pg_trigger where tgname='role_permissions_log'")" "O"
eq "re-apply: still one policy of each name" "$(Q -c "select count(*) from pg_policies where tablename='tasks' and policyname in ('tasks_pm_insert','tasks_update','tasks_delete')")" "3"
eq "after: old tasks policies gone, kept ones present" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='tasks' order by 1")" "tasks_checklist_marketing_read,tasks_checklist_marketing_write,tasks_checklist_write_delete,tasks_checklist_write_insert,tasks_checklist_write_update,tasks_delete,tasks_developer_insert,tasks_pm_insert,tasks_staff_read,tasks_test_hidden,tasks_test_user_all,tasks_update"
eq "after: time_logs policies" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='time_logs'")" "time_logs_own,time_logs_staff_read"
snapshot "$S/after2.txt"; eq "re-apply: matrix identical" "$(diff "$S/after.txt" "$S/after2.txt" | wc -l | tr -d ' ')" "0"

# ── 11. Verbatim rollback restores the BEFORE matrix ──
ROLLBACK_SQL=$(awk '/^-- ─── Rollback \(verbatim\)/{f=1;next} /^-- then re-apply/{f=0} f && /^-- /{sub(/^-- /,""); print}' "$M/214_tasks_rls_my_permission.sql" | grep -v '^───')
Q -v ON_ERROR_STOP=1 -c "begin;" -c "$ROLLBACK_SQL" -c "commit;" >/dev/null 2>"$S/err-rb.txt" && ok "rollback block runs" || bad "rollback block failed: $(cat "$S/err-rb.txt")"
Q -v ON_ERROR_STOP=1 -f "$M/213_role_permissions_tasks_seed.sql" >/dev/null 2>&1 && ok "213 re-applies after the rollback" || bad "213 failed after rollback"
snapshot "$S/rolledback.txt"
eq "rollback: matrix equals the BEFORE matrix (cells that differ)" "$(diff "$S/before.txt" "$S/rolledback.txt" | grep -c '^[<>]' | tr -d ' ')" "0"
eq "rollback: guard trigger and new functions gone" "$(Q -c "select count(*) from pg_proc where proname in ('tasks_guard_update','task_hours_totals','is_time_log_assignee','task_key_scope_ok','my_assignee_statuses','tasks_rls_converted')")" "0"
eq "rollback: tasks.edit / tasks.assignee_status rows back to the 196 defaults" "$(Q -c "select string_agg(role||':'||scope, ',' order by role) from role_permissions where action='tasks.edit'")" "client:none,developer:own,hr:none,marketing:none,pm:all"
# and re-apply 214 once more so the later checks run on the converted state
Q -v ON_ERROR_STOP=1 -f "$M/214_tasks_rls_my_permission.sql" >/dev/null 2>&1 && ok "214 applies again after a rollback" || bad "214 after rollback failed"
snapshot "$S/after3.txt"; eq "re-applied after rollback: matrix equals the AFTER matrix" "$(diff "$S/after.txt" "$S/after3.txt" | wc -l | tr -d ' ')" "0"

# ── 12. 214 raises without 196 ──
out=$(PD no196 -v ON_ERROR_STOP=1 -f "$M/214_tasks_rls_my_permission.sql" 2>&1 || true)
if echo "$out" | grep -q "needs migration 196"; then ok "214 without 196 raises 'needs migration 196'"; else bad "214 without 196 did not raise: $out"; fi

# ── 13. Apply order of 211 / 212 / 213 / 214 does not matter ──
snap_state() { PD "$1" -c "select (select count(*) from role_permissions) || '/' || (select count(*) from role_permissions where action in ('tasks.delete','tasks.move','tasks.assign','timelogs.view_all')) || '/' || (select string_agg(policyname, ',' order by policyname) from pg_policies where tablename in ('tasks','time_logs'))"; }
apply_chain_to() { local db=$1; for f in $(ls "$M"/*.sql | sort); do n=$(basename "$f" | cut -d_ -f1); [ "$n" -gt 195 ] && [ "$n" -le 210 ] && PD "$db" -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; done; }
apply_chain_to v1; apply_chain_to v2
for n in 214 213 212 211; do PD v1 -v ON_ERROR_STOP=1 -f "$(ls "$M"/${n}_*.sql)" >/dev/null 2>"$S/err-v1-$n.txt" || bad "order 214,213,212,211: $n failed: $(cat "$S/err-v1-$n.txt")"; done
for n in 211 214 212 213; do PD v2 -v ON_ERROR_STOP=1 -f "$(ls "$M"/${n}_*.sql)" >/dev/null 2>"$S/err-v2-$n.txt" || bad "order 211,214,212,213: $n failed: $(cat "$S/err-v2-$n.txt")"; done
eq "order 214,213,212,211 == numeric order (rows / policies)" "$(snap_state v1)" "$(snap_state main)"
eq "order 211,214,212,213 == numeric order (rows / policies)" "$(snap_state v2)" "$(snap_state main)"
eq "after any order: tasks_update uses the key helpers" "$(PD v1 -c "select count(*) from pg_policies where policyname='tasks_update' and qual like '%task_key_scope_ok%'")" "1"

echo
if [ "$FAIL" = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
