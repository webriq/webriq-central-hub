#!/usr/bin/env bash
# Task 509e PR 1 — RLS matrix for migration 216 (tickets write RLS + ticket_hours_totals + the tasks_guard_update companion-column fix)
# on a throwaway local Postgres 17 (loopback TCP, no unix socket) built from the REAL migration chain (supabase/migrations/001-214 in
# order; the few migrations that need pg_cron / vector / supabase_vault fail and are skipped — none touch tickets, tasks or the
# permissions tables).
#   BEFORE 216 vs AFTER 216 (defaults): the ONLY differences are (a) an assignee-only developer's raw-DB ticket edits beyond status
#   (allow -> deny) and (b) an assignee-only developer's raw-DB writes of the task companion columns outside the status list
#   (allow -> deny); every tickets insert / update (per column) / delete cell, every test-project row and every other role is identical.
#   Then: settings cells (narrowed / widened / missing row / status list), per-column guard, bypass (service_role, postgres, anon),
#   marker + grants, aggregate RPC parity with tickets RLS (rows a caller cannot read never appear), seed idempotent, verbatim
#   rollback restores the BEFORE matrix (incl. the 214 text of tasks_guard_update), 216 raises without 196 and without 214, and the
#   apply order against 215 (task 571, inbox test-data) does not matter when 215 is present in the tree.
# Usage: bash _docs/task/509e-rls.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new/unique per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"
PORT=54517; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg509e" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509e" -U "$(whoami)" >/dev/null 2>&1 || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg509e" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509e.log" -w start >/dev/null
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
for db in main no196 no214 v1 v2; do P -c "create database $db template t195" >/dev/null; done
DB=main; Q() { PD $DB "$@"; }
# main = 196-214 (the state production is in); no214 = 196-213 (216 must refuse it)
for f in $(ls "$M"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  { [ "$n" -le 195 ] || [ "$n" -gt 214 ]; } && continue
  Q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$S/err-$n.txt" || skipped="$skipped $n"
  [ "$n" -le 213 ] && PD no214 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1
done
echo "196-214 applied (skipped so far:$skipped)"
for rel in tasks tickets time_logs role_permissions project_deliverables project_phases; do
  eq "real chain has $rel" "$(Q -c "select count(*) from pg_class where relname='$rel' and relkind='r'")" "1"
done
eq "214 applied (tasks_rls_converted)" "$(Q -c "select count(*) from pg_proc where proname='tasks_rls_converted'")" "1"
eq "old ticket policies present before 216" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='tickets' order by 1")" "tickets_developer_delete,tickets_developer_update,tickets_pm_write,tickets_staff_read,tickets_test_hidden,tickets_test_user_all"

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
-- tasks: T1 created by D1 assigned D2   T2 created by PM assigned D1   T3 created by PM unassigned   TT test project
insert into tasks (id, project_id, title, created_by, assignees, status) values
 ('c0000000-0000-0000-0000-000000000001','$P1','T1','$U_D1','{$U_D2}','open'),
 ('c0000000-0000-0000-0000-000000000002','$P1','T2','$U_PM','{$U_D1}','open'),
 ('c0000000-0000-0000-0000-000000000003','$P1','T3','$U_PM',null,'open');
insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000f1','$P2','TT','$U_PM','open');
-- tickets: K1 created by D1 assigned D2   K2 created by PM assigned D1   K3 created by PM unassigned   KT test project
insert into tickets (id, project_id, title, created_by, assignees, status) values
 ('d0000000-0000-0000-0000-000000000001','$P1','K1','$U_D1','{$U_D2}','open'),
 ('d0000000-0000-0000-0000-000000000002','$P1','K2','$U_PM','{$U_D1}','open'),
 ('d0000000-0000-0000-0000-000000000003','$P1','K3','$U_PM',null,'open'),
 ('d0000000-0000-0000-0000-0000000000f2','$P2','KT','$U_PM',null,'open');
-- time logs on tickets (note = label): K1 by D3 (3h) and D2 (4h), K2 by D3 (5h), K3 by PM (6h), KT by PM (7h)
insert into time_logs (id, task_id, issue_id, project_id, employee_id, date_logged, hours, note) values
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-000000000001','$P1','$U_D3',current_date,3,'L1'),
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-000000000001','$P1','$U_D2',current_date,4,'L2'),
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-000000000002','$P1','$U_D3',current_date,5,'L3'),
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-000000000003','$P1','$U_PM',current_date,6,'L4'),
 (gen_random_uuid(),null,'d0000000-0000-0000-0000-0000000000f2','$P2','$U_PM',current_date,7,'L5');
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
create table public.t_users (name text primary key, uid uuid);
insert into public.t_users values ('admin','$U_ADM'),('super_admin','$U_SA'),('pm','$U_PM'),('dev1_creator_K1','$U_D1'),('dev2_assignee_K1','$U_D2'),('dev3_unrelated','$U_D3'),
  ('marketing','$U_MK'),('hr','$U_HR'),('client','$U_CL'),('test_user_dev','$U_TU');
SQL
[ -s "$S/err-fixtures.txt" ] && { echo "fixtures failed:"; cat "$S/err-fixtures.txt"; exit 1; }
eq "fixtures: 10 users with roles" "$(Q -c "select count(*) from profiles where id in (select uid from t_users)")" "10"

# ── 3. The matrix: tickets insert / update (per column) / delete, plus the task companion-column cells ──
T1=c0000000-0000-0000-0000-000000000001; T2=c0000000-0000-0000-0000-000000000002; T3=c0000000-0000-0000-0000-000000000003; TT=c0000000-0000-0000-0000-0000000000f1
K1=d0000000-0000-0000-0000-000000000001; K2=d0000000-0000-0000-0000-000000000002; K3=d0000000-0000-0000-0000-000000000003; KT=d0000000-0000-0000-0000-0000000000f2
OPS=""
op() { OPS="$OPS
('$1', \$q\$$2\$q\$)"; }
op "insert_ticket_own"    "insert into tickets (project_id, title, created_by) values ('$P1','new','{uid}')"
op "insert_ticket_other"  "insert into tickets (project_id, title, created_by) values ('$P1','new','$U_PM')"
for t in K1 K2 K3; do
  eval "id=\$$t"
  op "$t:title"         "update tickets set title='x' where id='$id'"
  op "$t:severity"      "update tickets set severity='Major' where id='$id'"
  op "$t:notes"         "update tickets set notes='n' where id='$id'"
  op "$t:due_date"      "update tickets set due_date=current_date where id='$id'"
  op "$t:status_inprogress" "update tickets set status='in_progress' where id='$id'"
  op "$t:status_closed"     "update tickets set status='closed' where id='$id'"
  op "$t:assignees"     "update tickets set assignees='{$U_D3}' where id='$id'"
  op "$t:assignee_name" "update tickets set assignee_name='Someone' where id='$id'"
  op "$t:title+assignees" "update tickets set title='y', assignees='{$U_D3}' where id='$id'"
  op "$t:delete"        "delete from tickets where id='$id'"
done
op "KT:status"        "update tickets set status='in_progress' where id='$KT'"
op "KT:title"         "update tickets set title='x' where id='$KT'"
op "KT:assignees"     "update tickets set assignees='{$U_D3}' where id='$KT'"
op "KT:delete"        "delete from tickets where id='$KT'"
op "select_tickets"   "select * from tickets"
# the task cells 216 changes (finding B) plus the unchanged neighbours
for t in T1 T2 T3; do
  eval "id=\$$t"
  op "$t:status_inprogress" "update tasks set status='in_progress' where id='$id'"
  op "$t:status+completed"  "update tasks set status='in_progress', is_completed=true where id='$id'"
  op "$t:status_closed+completed" "update tasks set status='closed', is_completed=true, completion_percentage=100 where id='$id'"
  op "$t:completed_only"    "update tasks set is_completed=true, completed_on=now() where id='$id'"
  op "$t:percent_only"      "update tasks set completion_percentage=50 where id='$id'"
  op "$t:position"          "update tasks set position=99 where id='$id'"
  op "$t:title"             "update tasks set title='x' where id='$id'"
done
op "TT:completed_only" "update tasks set is_completed=true where id='$TT'"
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
snapshot() { tmatrix > "$1"; }
snapshot "$S/before.txt"
eq "before: matrix cells" "$(wc -l < "$S/before.txt" | tr -d ' ')" "$(( $(echo "$OPS" | wc -l) * 10 ))"
cell() { grep -F "$2=" "$1" | head -1 | sed 's/^[^=]*=//'; }  # file user/op -> result
eq "before: assignee-only developer rewrites a ticket title (the hole)" "$(cell "$S/before.txt" dev2_assignee_K1/K1:title)" "rows=1"
eq "before: assignee-only developer sets a task's companion columns without a status (finding B)" "$(cell "$S/before.txt" dev2_assignee_K1/T1:completed_only)" "rows=1"

# ── 4. Apply 216 ──
H214=$(Q -c "select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')) from pg_proc where proname='tasks_guard_update'")
Q -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" >/dev/null 2>"$S/err-216.txt" && ok "216 applies on the real chain" || { bad "216 failed: $(cat "$S/err-216.txt")"; exit 1; }
snapshot "$S/after.txt"
changed() { join -t $'\t' <(sed 's/=/\t/' "$1" | sort -t $'\t' -k1,1) <(sed 's/=/\t/' "$2" | sort -t $'\t' -k1,1) | awk -F'\t' '$2 != $3 {print $1}' | sort | tr '\n' ' '; }
DIFFS=$(changed "$S/before.txt" "$S/after.txt")
echo "cells that changed: $DIFFS"
TICKET_GUARDED=""
for who in "dev2_assignee_K1/K1" "dev1_creator_K1/K2"; do
  for c in title severity notes due_date status_closed assignees assignee_name title+assignees; do TICKET_GUARDED="$TICKET_GUARDED $who:$c"; done
done
TASK_GUARDED=""
for who in "dev2_assignee_K1/T1" "dev1_creator_K1/T2"; do for c in completed_only percent_only; do TASK_GUARDED="$TASK_GUARDED $who:$c"; done; done
eq "defaults: exactly the assignee-only developer cells change (16 ticket cells + 4 task companion cells)" "$DIFFS" "$(echo "$TICKET_GUARDED $TASK_GUARDED" | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')"
changed_to() { join -t $'\t' <(sed 's/=/\t/' "$1" | sort -t $'\t' -k1,1) <(sed 's/=/\t/' "$2" | sort -t $'\t' -k1,1) | awk -F'\t' '$2 != $3 {print $2 "->" $3}' | sort | uniq -c | tr -s ' ' | tr '\n' ';'; }
eq "every changed cell is allow -> deny" "$(changed_to "$S/before.txt" "$S/after.txt")" " 20 rows=1->ERR:42501;"
eq "marketing / hr / client / pm / admin / super_admin / test user unchanged" "$(diff <(grep -E '^(marketing|hr|client|pm|admin|super_admin|test_user_dev)/' "$S/before.txt") <(grep -E '^(marketing|hr|client|pm|admin|super_admin|test_user_dev)/' "$S/after.txt") | wc -l | tr -d ' ')" "0"

# ── 5. Sanity cells on the AFTER matrix (spot checks of the unchanged rules) ──
A() { cell "$S/after.txt" "$1"; }
eq "pm updates / deletes any ticket"        "$(A pm/K3:title) $(A pm/K3:assignees) $(A pm/K3:status_closed) $(A pm/K3:delete) $(A pm/K1:assignee_name)" "rows=1 rows=1 rows=1 rows=1 rows=1"
eq "admin and super_admin the same"         "$(A admin/K3:title) $(A super_admin/K3:delete)" "rows=1 rows=1"
eq "dev creator edits own-created K1 fully" "$(A dev1_creator_K1/K1:title) $(A dev1_creator_K1/K1:severity) $(A dev1_creator_K1/K1:assignees) $(A dev1_creator_K1/K1:assignee_name) $(A dev1_creator_K1/K1:status_closed) $(A dev1_creator_K1/K1:delete)" "rows=1 rows=1 rows=1 rows=1 rows=1 rows=1"
eq "assignee-only dev on K1: status list only" "$(A dev2_assignee_K1/K1:status_inprogress) $(A dev2_assignee_K1/K1:status_closed) $(A dev2_assignee_K1/K1:title) $(A dev2_assignee_K1/K1:assignees) $(A dev2_assignee_K1/K1:delete)" "rows=1 ERR:42501 ERR:42501 ERR:42501 rows=0"
eq "assigned (not creator) dev on K2: status list only" "$(A dev1_creator_K1/K2:status_inprogress) $(A dev1_creator_K1/K2:status_closed) $(A dev1_creator_K1/K2:notes) $(A dev1_creator_K1/K2:delete)" "rows=1 ERR:42501 ERR:42501 rows=0"
eq "unrelated dev cannot touch K3 (rows filtered)" "$(A dev3_unrelated/K3:title) $(A dev3_unrelated/K3:status_inprogress) $(A dev3_unrelated/K3:delete)" "rows=0 rows=0 rows=0"
eq "marketing / hr / client write nothing on tickets" "$(for u in marketing hr client; do A $u/K3:title; A $u/K3:delete; A $u/K3:status_inprogress; done | sort -u | tr '\n' ' ')" "rows=0 "
eq "test project: invisible to non-test users, full access for the Test User" "$(A pm/KT:status) $(A admin/KT:delete) $(A test_user_dev/KT:assignees) $(A test_user_dev/KT:title) $(A test_user_dev/KT:delete) $(A test_user_dev/TT:completed_only)" "rows=0 rows=0 rows=1 rows=1 rows=1 rows=1"
eq "insert: pm/admin any, a developer has no insert policy (before and after), others denied" "$(A pm/insert_ticket_own) $(A admin/insert_ticket_other) $(A dev1_creator_K1/insert_ticket_own) $(A marketing/insert_ticket_own) $(A hr/insert_ticket_own) $(A client/insert_ticket_own)" "rows=1 rows=1 ERR:42501 ERR:42501 ERR:42501 ERR:42501"
eq "select on tickets unchanged for every role" "$(diff <(grep '/select_tickets=' "$S/before.txt") <(grep '/select_tickets=' "$S/after.txt") | wc -l | tr -d ' ')" "0"
eq "finding B: assignee-only dev: status in the list + companion still works; closed + companion and companion alone are denied" "$(A dev2_assignee_K1/T1:status+completed) $(A dev2_assignee_K1/T1:status_closed+completed) $(A dev2_assignee_K1/T1:completed_only) $(A dev2_assignee_K1/T1:percent_only)" "rows=1 ERR:42501 ERR:42501 ERR:42501"
eq "finding B: creator-developer (tasks.edit own) and pm keep companion writes" "$(A dev1_creator_K1/T1:completed_only) $(A dev1_creator_K1/T1:status_closed+completed) $(A pm/T3:completed_only) $(A pm/T3:status_closed+completed)" "rows=1 rows=1 rows=1 rows=1"
eq "finding B: reorder and plain status stay allowed for the assignee-only developer" "$(A dev2_assignee_K1/T1:position) $(A dev2_assignee_K1/T1:status_inprogress) $(A dev2_assignee_K1/T1:title)" "rows=1 rows=1 ERR:42501"

# ── 6. Settings cells (narrowed / widened / missing row / status list), then restore ──
setp() { Q -v ON_ERROR_STOP=1 -c "update role_permissions set scope='$3'${4:+, params='$4'::jsonb} where role='$1' and action='$2'" >/dev/null; }
R() { Q -c "select t_run('$1', \$q\$$2\$q\$)"; }
setp pm tickets.delete none;      eq "narrowed: pm without tickets.delete cannot delete, still edits" "$(R $U_PM "delete from tickets where id='$K3'") $(R $U_PM "update tickets set title='x' where id='$K3'")" "rows=0 rows=1"; setp pm tickets.delete all
setp pm tickets.assign none;      eq "narrowed: pm without tickets.assign cannot reassign (assignees or name), still edits title" "$(R $U_PM "update tickets set assignees='{$U_D3}' where id='$K3'") $(R $U_PM "update tickets set assignee_name='x' where id='$K3'") $(R $U_PM "update tickets set title='x' where id='$K3'")" "ERR:42501 ERR:42501 rows=1"; setp pm tickets.assign all
setp pm tickets.edit none;        eq "narrowed: pm without tickets.edit: no title, no status; assign and delete still work" "$(R $U_PM "update tickets set title='x' where id='$K3'") $(R $U_PM "update tickets set status='closed' where id='$K3'") $(R $U_PM "update tickets set assignees='{$U_D3}' where id='$K3'") $(R $U_PM "delete from tickets where id='$K3'")" "ERR:42501 ERR:42501 rows=1 rows=1"; setp pm tickets.edit all
setp developer tickets.edit all;  eq "widened: developer tickets.edit=all edits and sets status on K3 (not theirs) but still cannot assign/delete" "$(R $U_D3 "update tickets set title='x' where id='$K3'") $(R $U_D3 "update tickets set status='closed' where id='$K3'") $(R $U_D3 "update tickets set assignees='{$U_D1}' where id='$K3'") $(R $U_D3 "delete from tickets where id='$K3'")" "rows=1 rows=1 ERR:42501 rows=0"; setp developer tickets.edit own
setp developer tickets.delete all; setp developer tickets.assign all
eq "widened: developer delete/assign = all acts on K3" "$(R $U_D3 "update tickets set assignees='{$U_D1}' where id='$K3'") $(R $U_D3 "delete from tickets where id='$K3'")" "rows=1 rows=1"
setp developer tickets.delete own; setp developer tickets.assign own
setp developer tickets.delete none; eq "narrowed: developer creator without tickets.delete cannot delete own ticket" "$(R $U_D1 "delete from tickets where id='$K1'") $(R $U_D1 "update tickets set title='x' where id='$K1'")" "rows=0 rows=1"; setp developer tickets.delete own
Q -c "delete from role_permissions where role='developer' and action='tickets.edit'" >/dev/null
eq "missing row = none: developer without a tickets.edit row cannot edit own ticket; status as assignee-only still works" "$(R $U_D1 "update tickets set title='x' where id='$K1'") $(R $U_D1 "update tickets set status='in_progress' where id='$K2'")" "ERR:42501 rows=1"
Q -c "insert into role_permissions (role, action, scope, params) values ('developer','tickets.edit','own',null)" >/dev/null
setp developer tickets.assignee_status own '{"statuses":["closed"]}'
eq "status list: params statuses=[closed] -> closed ok, in_progress denied (tickets and the task companion cell)" "$(R $U_D2 "update tickets set status='closed' where id='$K1'") $(R $U_D2 "update tickets set status='in_progress' where id='$K1'")" "rows=1 ERR:42501"
setp developer tickets.assignee_status own '{"statuses":[]}'
eq "status list: empty -> no status changes" "$(R $U_D2 "update tickets set status='closed' where id='$K1'")" "ERR:42501"
setp developer tickets.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
setp developer tickets.assignee_status none
eq "assignee_status none: assignee-only developer loses status (K1 not theirs)" "$(R $U_D2 "update tickets set status='in_progress' where id='$K1'")" "rows=0"
setp developer tickets.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
Q -c "update role_permissions set params=null where role='developer' and action='tickets.assignee_status'" >/dev/null
eq "status list: missing params -> catalog default (in_progress, ready_for_qa)" "$(R $U_D2 "update tickets set status='ready_for_qa' where id='$K1'") $(R $U_D2 "update tickets set status='closed' where id='$K1'")" "rows=1 ERR:42501"
setp developer tickets.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
# finding B settings: the companion columns follow the (tasks) status list
setp developer tasks.assignee_status own '{"statuses":["closed"]}'
eq "finding B: tasks status list [closed]: closed + companion ok, in_progress + companion denied, companion alone denied" "$(R $U_D2 "update tasks set status='closed', is_completed=true where id='$T1'") $(R $U_D2 "update tasks set status='in_progress', is_completed=true where id='$T1'") $(R $U_D2 "update tasks set is_completed=true where id='$T1'")" "rows=1 ERR:42501 ERR:42501"
setp developer tasks.assignee_status own '{"statuses":[]}'
eq "finding B: empty tasks status list: companion denied" "$(R $U_D2 "update tasks set status='in_progress', is_completed=true where id='$T1'")" "ERR:42501"
setp developer tasks.assignee_status own '{"statuses":["in_progress","ready_for_qa"]}'
setp developer tasks.edit all
eq "finding B: developer tasks.edit=all may write companion columns on T3" "$(R $U_D3 "update tasks set is_completed=true where id='$T3'")" "rows=1"
setp developer tasks.edit own
eq "settings restored: after matrix identical" "$(tmatrix | diff - "$S/after.txt" | wc -l | tr -d ' ')" "0"

# ── 7. Bypass + guard scope ──
eq "service_role: assignees + status + title in one ticket update pass the guard (bypass)" "$(Q -c "select t_runr('service_role', \$q\$update tickets set assignees='{$U_D3}', status='closed', title='z' where id='$K3'\$q\$)")" "rows=1"
eq "superuser (table owner): same, no guard" "$(Q -c "select t_runr('allen', \$q\$update tickets set assignees='{$U_D3}', status='closed' where id='$K3'\$q\$)")" "rows=1"
eq "service_role: task companion + status pass the (replaced) tasks guard" "$(Q -c "select t_runr('service_role', \$q\$update tasks set is_completed=true, completion_percentage=100, status='closed' where id='$T3'\$q\$)")" "rows=1"
eq "anon cannot update or delete tickets (policies are to authenticated)" "$(Q -c "select t_runr('anon', \$q\$update tickets set title='z' where id='$K3'\$q\$) || ' ' || t_runr('anon', \$q\$delete from tickets where id='$K3'\$q\$)")" "rows=0 rows=0"
eq "both guard triggers exist and are enabled" "$(Q -c "select string_agg(tgname || ':' || tgenabled::text, ',' order by tgname) from pg_trigger where tgname in ('tickets_guard_update','tasks_guard_update')")" "tasks_guard_update:O,tickets_guard_update:O"

# ── 8. Marker + grants (564 rule) ──
eq "tickets_rls_converted() = true for authenticated" "$(Q -c "select t_val('$U_PM','authenticated','select public.tickets_rls_converted()::text')")" "true"
eq "tickets_rls_converted() denied to anon" "$(Q -c "select t_val(null,'anon','select public.tickets_rls_converted()::text')")" "ERR:42501"
eq "ticket_hours_totals denied to anon" "$(Q -c "select t_val(null,'anon','select count(*)::text from public.ticket_hours_totals(array[]::uuid[])')")" "ERR:42501"
for fn in "tickets_rls_converted()" "ticket_hours_totals(uuid[])" "my_ticket_assignee_statuses()" "ticket_key_scope_ok(text,uuid,uuid[])" "tickets_guard_update()" "tasks_guard_update()"; do
  eq "grants $fn: anon no, authenticated yes, service_role yes" "$(Q -c "select has_function_privilege('anon','public.$fn','execute')::text || ',' || has_function_privilege('authenticated','public.$fn','execute')::text || ',' || has_function_privilege('service_role','public.$fn','execute')::text")" "false,true,true"
done
eq "no function in 216 is executable via PUBLIC" "$(Q -c "select count(*) from pg_proc p where p.proname in ('tickets_rls_converted','ticket_hours_totals','my_ticket_assignee_statuses','ticket_key_scope_ok','tickets_guard_update','tasks_guard_update') and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type='EXECUTE')")" "0"

# ── 9. Aggregate RPC: never reveals a ticket the caller cannot read ──
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
create function public.t_logged_ticket_ids() returns table (id uuid) language sql security definer as \$\$ select distinct issue_id from time_logs where issue_id is not null \$\$;
grant execute on function public.t_logged_ticket_ids() to authenticated;
SQL
rpc_ids()  { Q -c "select t_val('$1','authenticated',\$q\$select coalesce(string_agg(ticket_id::text, ',' order by ticket_id::text),'') from ticket_hours_totals(array(select id from t_logged_ticket_ids()))\$q\$)"; }
rls_ids()  { Q -c "select t_val('$1','authenticated',\$q\$select coalesce(string_agg(id::text, ',' order by id::text),'') from tickets where id in (select id from t_logged_ticket_ids())\$q\$)"; }
for u in admin super_admin pm dev1_creator_K1 dev2_assignee_K1 dev3_unrelated marketing hr client test_user_dev; do
  uid=$(Q -c "select uid from t_users where name='$u'")
  eq "RPC parity with tickets RLS: $u gets totals for exactly the logged tickets it can read" "$(rpc_ids $uid)" "$(rls_ids $uid)"
done
eq "RPC: the test ticket total is not revealed to non-test users, shown to the Test User" "$(Q -c "select t_val('$U_PM','authenticated',\$q\$select count(*)::text from ticket_hours_totals(array['$KT']::uuid[])\$q\$) || t_val('$U_TU','authenticated',\$q\$select count(*)::text from ticket_hours_totals(array['$KT']::uuid[])\$q\$)")" "01"
eq "RPC result columns" "$(Q -c "select pg_get_function_result('public.ticket_hours_totals(uuid[])'::regprocedure)")" "TABLE(ticket_id uuid, hours numeric)"
eq "RPC sum: K1 = L1 + L2 = 7 hours for pm" "$(Q -c "select t_val('$U_PM','authenticated',\$q\$select hours::text from ticket_hours_totals(array['$K1']::uuid[])\$q\$)")" "7.00"
eq "RPC: a developer gets the total of a ticket whose rows they cannot read (K1: hours only; the direct read shows 0 of its 2 logs)" "$(Q -c "select t_val('$U_D1','authenticated',\$q\$select hours::text from ticket_hours_totals(array['$K1']::uuid[])\$q\$)") $(Q -c "select t_val('$U_D1','authenticated',\$q\$select count(*)::text from time_logs where issue_id='$K1'\$q\$)")" "7.00 0"
eq "RPC: a developer unrelated to the ticket still gets the total (readable ticket), only hours" "$(Q -c "select t_val('$U_D3','authenticated',\$q\$select hours::text from ticket_hours_totals(array['$K3']::uuid[])\$q\$)")" "6.00"
eq "RPC: marketing / hr / client get nothing (tickets_staff_read excludes them)" "$(for u in $U_MK $U_HR $U_CL; do Q -c "select t_val('$u','authenticated',\$q\$select count(*)::text from ticket_hours_totals(array['$K1','$K2','$K3']::uuid[])\$q\$)"; done | tr '\n' ' ')" "0 0 0 "

# ── 10. Seed idempotent, history, re-apply ──
HIST0=$(Q -c "select count(*) from role_permissions_history"); ROWS0=$(Q -c "select count(*) from role_permissions")
Q -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" >/dev/null 2>&1 && ok "216 re-applies cleanly (idempotent)" || bad "216 re-apply failed"
eq "re-apply: no new role_permissions rows" "$(Q -c "select count(*) from role_permissions")" "$ROWS0"
eq "re-apply: no history rows (history trigger off for the seed)" "$(Q -c "select count(*) from role_permissions_history")" "$HIST0"
eq "role_permissions_log trigger is enabled again" "$(Q -c "select tgenabled from pg_trigger where tgname='role_permissions_log'")" "O"
eq "seed rows added by 216 (15) and in total" "$(Q -c "select count(*) from role_permissions where action in ('tickets.delete','tickets.assign','timelogs.view_source')")" "15"
eq "after: old ticket policies gone, kept ones present" "$(Q -c "select string_agg(policyname, ',' order by policyname) from pg_policies where tablename='tickets' order by 1")" "tickets_delete,tickets_pm_insert,tickets_staff_read,tickets_test_hidden,tickets_test_user_all,tickets_update"
snapshot "$S/after2.txt"; eq "re-apply: matrix identical" "$(diff "$S/after.txt" "$S/after2.txt" | wc -l | tr -d ' ')" "0"

# ── 11. Verbatim rollback restores the BEFORE matrix (and the 214 text of tasks_guard_update) ──
ROLLBACK_SQL=$(awk '/^-- ─── Rollback \(verbatim\)/{f=1;next} /^-- ───────/{f=0} f && /^-- /{sub(/^-- /,""); print}' "$M/216_tickets_rls_my_permission.sql" | grep -v '^───')
Q -v ON_ERROR_STOP=1 -c "begin;" -c "$ROLLBACK_SQL" -c "commit;" >/dev/null 2>"$S/err-rb.txt" && ok "rollback block runs" || bad "rollback block failed: $(cat "$S/err-rb.txt")"
snapshot "$S/rolledback.txt"
eq "rollback: matrix equals the BEFORE matrix (cells that differ)" "$(diff "$S/before.txt" "$S/rolledback.txt" | grep -c '^[<>]' | tr -d ' ')" "0"
eq "rollback: new ticket functions gone, tasks_guard_update back (companion cell open again)" "$(Q -c "select count(*) from pg_proc where proname in ('tickets_guard_update','ticket_hours_totals','ticket_key_scope_ok','my_ticket_assignee_statuses','tickets_rls_converted')") $(cell "$S/rolledback.txt" dev2_assignee_K1/T1:completed_only)" "0 rows=1"
eq "rollback: the restored tasks_guard_update is the 214 text (function body, comments and whitespace aside, equals 214's)" "$(Q -c "select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')) from pg_proc where proname='tasks_guard_update'")" "$H214"
eq "rollback: tickets.edit rows back to the 196 defaults, new key rows gone" "$(Q -c "select string_agg(role||':'||scope, ',' order by role) from role_permissions where action='tickets.edit'") $(Q -c "select count(*) from role_permissions where action in ('tickets.delete','tickets.assign','timelogs.view_source')")" "client:none,developer:own,hr:none,marketing:none,pm:all 0"
Q -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" >/dev/null 2>&1 && ok "216 applies again after a rollback" || bad "216 after rollback failed"
snapshot "$S/after3.txt"; eq "re-applied after rollback: matrix equals the AFTER matrix" "$(diff "$S/after.txt" "$S/after3.txt" | wc -l | tr -d ' ')" "0"

# ── 12. 216 raises without 196 and without 214 ──
out=$(PD no196 -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" 2>&1 || true)
if echo "$out" | grep -q "needs migration 196"; then ok "216 without 196 raises 'needs migration 196'"; else bad "216 without 196 did not raise: $out"; fi
out=$(PD no214 -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" 2>&1 || true)
if echo "$out" | grep -q "needs migration 214"; then ok "216 without 214 raises 'needs migration 214'"; else bad "216 without 214 did not raise: $out"; fi
eq "the refused 216 left nothing behind (no tickets_update policy in no214)" "$(PD no214 -c "select count(*) from pg_policies where tablename='tickets' and policyname='tickets_update'")" "0"

# ── 13. Apply order against 215 (task 571, inbox test-data) — only when 215 is in this tree ──
snap_state() { PD "$1" -c "select (select count(*) from role_permissions) || '/' || (select string_agg(policyname, ',' order by policyname) from pg_policies where tablename in ('tickets','inbox','inbox_messages'))"; }
F215=$(ls "$M"/215_*.sql 2>/dev/null | head -1)
if [ -n "$F215" ]; then
  for db in v1 v2; do for f in $(ls "$M"/*.sql | sort); do n=$(basename "$f" | cut -d_ -f1); [ "$n" -gt 195 ] && [ "$n" -le 214 ] && PD $db -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; done; done
  PD v1 -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" >/dev/null 2>"$S/err-v1-216.txt" || bad "order 216,215: 216 failed: $(cat "$S/err-v1-216.txt")"
  PD v1 -v ON_ERROR_STOP=1 -f "$F215" >/dev/null 2>"$S/err-v1-215.txt" || bad "order 216,215: 215 failed: $(cat "$S/err-v1-215.txt")"
  PD v2 -v ON_ERROR_STOP=1 -f "$F215" >/dev/null 2>"$S/err-v2-215.txt" || bad "order 215,216: 215 failed: $(cat "$S/err-v2-215.txt")"
  PD v2 -v ON_ERROR_STOP=1 -f "$M/216_tickets_rls_my_permission.sql" >/dev/null 2>"$S/err-v2-216.txt" || bad "order 215,216: 216 failed: $(cat "$S/err-v2-216.txt")"
  eq "order 216,215 == order 215,216 (rows / policies)" "$(snap_state v1)" "$(snap_state v2)"
else
  echo "SKIP  215 is not in this tree: the order test against 215 runs once it lands (216 touches no inbox object; asserted by the TS check)"
fi
# 216 alone on a fresh chain equals numeric order (no 215): v1 untouched copy
eq "tickets_update uses the key helpers" "$(Q -c "select count(*) from pg_policies where policyname='tickets_update' and qual like '%ticket_key_scope_ok%'")" "1"

echo
if [ "$FAIL" = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
