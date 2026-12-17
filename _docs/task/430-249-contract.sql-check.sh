#!/usr/bin/env bash
# Task 430 PR D — migration 249 (drop tasks.milestone_id / tasklist_id, the "contract" step) on throwaway local Postgres clusters (loopback TCP) built from
# the REAL chain 001-256 (extension-dependent migrations fail and are skipped, as in the 248 harness).
# Run 1 = the production order: 001-248, 250-256, seed, 249 (+ rollback + re-apply). Run 2 = file order: 001-248, 249, 250-256.
# Proves: 249 refuses (and changes nothing) on a mismatch, on missing 248 objects, on a changed function, and when another session holds a lock on
# tasks; the same create / update / move / subtask / guard / default-list outcomes per role before and after 249; move_task (incl. the hidden Phase 1 rule)
# in an open session across the apply (plain call, PREPAREd statements); the post-apply check SQL (_docs/plan/check-migration-249.sql) and that it can
# go red; the rollback (data back, old-name AND new-name writes work again) and a re-apply; the order of 249 against 250-256 does not matter.
# Usage: bash _docs/task/430-249-contract.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the clusters are stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; FAIL=0
MIG="$D/supabase/migrations/249_tasks_drop_old_work_breakdown_columns.sql"; DOWN="$D/supabase/rollbacks/249_down.sql"; CHECK="$D/_docs/plan/check-migration-249.sql"; CHECK248="$D/_docs/plan/check-migration-248.sql"
mkdir -p "$S"
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
PORT=0; PIDS=""
stop_all() { for d in "$S"/pg_run*; do [ -d "$d" ] && $B/pg_ctl -D "$d" -m fast stop >/dev/null 2>&1 || true; done; }
trap stop_all EXIT
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
G() { P -c "$1"; }

# new_cluster <name> <port>: an empty cluster with the Supabase-shaped roles / schemas
new_cluster() {
  PORT=$2; $B/initdb -D "$S/pg_run_$1" -U "$(whoami)" >/dev/null 2>&1
  $B/pg_ctl -D "$S/pg_run_$1" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg_run_$1.log" -w start >/dev/null
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin; create role authenticator login noinherit;
create schema extensions; create schema auth; create schema storage; create schema realtime; create schema vault; create schema graphql;
create extension if not exists pgcrypto schema extensions; create extension if not exists "uuid-ossp" schema extensions;
alter database postgres set search_path = public, extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now(), updated_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create publication supabase_realtime;
grant usage on schema public, auth, storage, extensions to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL
}
# chain <name> <include-249: yes|no>: applies the migrations in file order; prints "applied skipped..."
chain() {
  mkdir -p "$S/mig_$1"
  for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 249_*) [ "$2" = yes ] && ln -sf "$f" "$S/mig_$1/$(basename "$f")";; *) ln -sf "$f" "$S/mig_$1/$(basename "$f")";; esac; done
  local applied=0 skipped=""
  for f in $(ls "$S"/mig_$1/*.sql | sort); do
    if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
  done
  echo "$applied|$skipped"
}
# what the harness needs besides the chain: cron stub, tasks published to realtime
extras() {
  P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create schema if not exists cron; create table if not exists cron.job (jobid int primary key, jobname text, command text);
insert into cron.job values (1,'daily-x','select 1') on conflict do nothing;
SQL
  if [ "$(G "select count(*) from pg_publication_tables where pubname='supabase_realtime' and tablename='tasks'")" = 0 ]; then P -c "alter publication supabase_realtime add table public.tasks" >/dev/null; fi
}

U_ADM=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a2; U_DC=00000000-0000-0000-0000-0000000000a3; U_DX=00000000-0000-0000-0000-0000000000a4; U_DY=00000000-0000-0000-0000-0000000000a5
P1=11111111-0000-0000-0000-000000000001; P2=11111111-0000-0000-0000-000000000002
PH_A=aaaaaaaa-0000-0000-0000-000000000001; PH_B=aaaaaaaa-0000-0000-0000-000000000002; PH_C=aaaaaaaa-0000-0000-0000-000000000003; PH_P1=aaaaaaaa-0000-0000-0000-0000000000b1; PH_P2=aaaaaaaa-0000-0000-0000-0000000000b2
L_A=bbbbbbbb-0000-0000-0000-000000000001; L_B=bbbbbbbb-0000-0000-0000-000000000002; L_C=bbbbbbbb-0000-0000-0000-000000000003; L_HID=bbbbbbbb-0000-0000-0000-0000000000b1; L_P2=bbbbbbbb-0000-0000-0000-0000000000b2; L_X=bbbbbbbb-0000-0000-0000-0000000000c1
T1=c0000000-0000-0000-0000-000000000001; T2=c0000000-0000-0000-0000-000000000002; T3=c0000000-0000-0000-0000-000000000003; T5=c0000000-0000-0000-0000-0000000000f5; T6=c0000000-0000-0000-0000-000000000006; TSUB=c0000000-0000-0000-0000-0000000000a6

seed() {   # the state before 249 (248 applied): users, 2 projects, phases (incl. a programme Phase 1 with a hidden list), lists, tasks with a subtask
  P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_PM','pm@x'),('$U_DC','dc@x'),('$U_DX','dx@x'),('$U_DY','dy@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id in ('$U_DC','$U_DX','$U_DY');
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9201','Co');
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9201','Site','Content Site','active'),('$P2','WRQ-CLIENT-9201','Other','Content Site','active');
insert into project_phases (id, project_id, name, source, phase_number) values ('$PH_A','$P1','Phase A','manual',null),('$PH_B','$P1','Phase B','manual',null),('$PH_C','$P1','Phase C','manual',null),('$PH_P1','$P1','Onboard','programme',1),('$PH_P2','$P1','Build','programme',2);
insert into project_deliverables (id, project_id, name, source, phase_id) values ('$L_A','$P1','List A','manual','$PH_A'),('$L_B','$P1','List B','manual','$PH_B'),('$L_C','$P1','List C','manual','$PH_C'),
  ('$L_HID','$P1','Hidden onboarding list','programme','$PH_P1'),('$L_P2','$P1','Build list','programme','$PH_P2'),('$L_X','$P2','Other project list','manual',null);
insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values
 ('$T1','$P1','t1','$U_DC','open','$PH_A','$L_A'),('$T2','$P1','t2','$U_DC','open','$PH_B','$L_B'),('$T3','$P1','t3 (list, no phase)','$U_PM','open',null,'$L_A'),
 ('$T5','$P1','assigned to DX','$U_PM','open','$PH_A','$L_A');
update tasks set assignees='{$U_DX}' where id='$T5';
insert into tasks (id, project_id, title, created_by, status, deliverable_id, parent_task_id, depth) values ('$TSUB','$P1','sub of t1','$U_DC','open','$L_A','$T1',1);
SQL
}

# as <uid> <sql>: runs the statement in a rolled-back transaction as that authenticated user; prints the first error line (without the ERROR: prefix), or the row count
as() {
  P <<SQL 2>&1 | /usr/bin/grep -E 'ERROR|^[0-9]+$' | head -1 | sed 's/^ERROR:  //'
begin; set local role authenticated; set local test.uid = '$1';
with u as ($2 returning 1) select count(*) from u;
rollback;
SQL
}
# mv <task> <list> [parent]: move_task as service_role (what the API's adminClient does), in a rolled-back transaction; prints rows or the error
mv() {
  local par="null::uuid"; [ -n "${3:-}" ] && par="'$3'::uuid"
  P <<SQL 2>&1 | /usr/bin/grep -E 'ERROR|^[0-9]+$' | head -1 | sed 's/^ERROR:  //'
begin; set local role service_role; select count(*) from move_task('$1'::uuid, '$2'::uuid, $par, null::uuid, null::uuid);
rollback;
SQL
}
# the baseline the matrix starts from (T1 and T5 in phase A / list A, untouched), so before / after / rolled back are comparable
reset_tasks() {
  P -v ON_ERROR_STOP=1 >/dev/null <<SQL
update tasks set phase_id='$PH_A', deliverable_id='$L_A', position=default, status='open', parent_task_id=null, depth=0, title='t', assignees=default where id='$T1';
update tasks set phase_id='$PH_A', deliverable_id='$L_A', position=default, status='open', parent_task_id=null, depth=0, title='t', assignees='{$U_DX}' where id='$T5';
SQL
}
# matrix <file>: every role x every kind of write (new names only), outcome per cell. Identical before and after 249 = same behaviour.
matrix() {
  reset_tasks; : > "$1"
  for who in ADM PM DC DX DY; do
    eval uid=\$U_$who
    for op in "phase_id='$PH_B'" "deliverable_id='$L_B'" "position=9" "title='renamed'" "status='in_progress'" "assignees='{$uid}'" "parent_task_id=null" "deliverable_id=null"; do
      for t in $T1 $T5; do echo "$who | $t | $op | $(as "$uid" "update tasks set $op where id='$t'")" >> "$1"; done
    done
  done
}
neg() {  # neg <label> <breaking sql>: the post-apply check must go red (each in a rolled-back transaction)
  R=$(P <<SQL | tr '\n' ' '
begin; $2;
$(cat "$CHECK");
rollback;
SQL
)
  case "$R" in *"ALL OK|f"*) ok "post-apply check goes red when: $1";; *) bad "post-apply check stayed green when: $1 -> $R";; esac
}
fnstate() { G "select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.proname)) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('move_task','tasks_default_general_tasklist','tasks_guard_update','tasks_mirror_work_breakdown')"; }
cols() { G "select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_schema='public' and table_name='tasks'"; }
trgs() { G "select string_agg(tgname||':'||tgenabled::text, ',' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and not tgisinternal"; }
snapshot() { echo "$(cols)#$(trgs)#$(fnstate)#$(G "select count(*) from tasks")"; }
apply249() { P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/249.out" 2>"$S/249.err"; }

############################################ RUN 1: the production order ############################################
new_cluster 1 54249
R1=$(chain 1 no); echo "run 1 migrations: ${R1%%|*} applied cleanly, skipped (extension-dependent): ${R1#*|}"
for m in 183 196 214 216 243 248 250 251 253 254 255 256; do case " ${R1#*|} " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done
extras; seed
eq "seed: 5 tasks (T1 T2 T3 T5 and the subtask)" "$(G "select count(*) from tasks")" 5
eq "before 249: old and new columns agree (mismatches)" "$(G "select count(*) from tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id")" 0
# the live bodies the 249 hash guard compares with must equal the production versions (md5 of the body, line endings ignored)
eq "the chain's move_task equals the production body (hash in 249)" "$(G "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid='public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure")" bb4604cafbc3ee2344b7fca86a47cc03
eq "the chain's tasks_default_general_tasklist equals the production body" "$(G "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid='public.tasks_default_general_tasklist()'::regprocedure")" e236eb54f96cc1d5fd1152d0310319fa
eq "the chain's tasks_guard_update equals the production body" "$(G "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid='public.tasks_guard_update()'::regprocedure")" ba63787a5b9f53e9036f040dfab2b947

# ── BEFORE 249 (248 state; the code writes the NEW names only) ──
G1=$(G "select id from project_deliverables where project_id='$P1' and name='General' limit 1")
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000b1','$P1','new names','$U_PM','open','$PH_B','$L_B')" >/dev/null
eq "before: insert with the new names (the mirror fills the old)" "$(G "select milestone_id||'/'||tasklist_id from tasks where id='c0000000-0000-0000-0000-0000000000b1'")" "$PH_B/$L_B"
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000b2','$P1','no list','$U_PM','open')" >/dev/null
GEN=$(G "select id from project_deliverables where project_id='$P1' and name='General'")
eq "before: insert with neither -> General in deliverable_id" "$(G "select (deliverable_id='$GEN')::text from tasks where id='c0000000-0000-0000-0000-0000000000b2'")" true
BEFORE_MATRIX=$(matrix "$S/matrix_before.txt"; md5 -q "$S/matrix_before.txt")
ok "outcome matrix before 249 recorded ($(wc -l < "$S/matrix_before.txt" | tr -d ' ') cells; $(/usr/bin/grep -c 'not permitted' "$S/matrix_before.txt") refused by the guard, $(/usr/bin/grep -c '| 0$' "$S/matrix_before.txt") blocked by RLS, $(/usr/bin/grep -c '| 1$' "$S/matrix_before.txt") allowed)"
eq "before: the guard refuses an assignee-only developer on phase_id" "$(as "$U_DX" "update tasks set phase_id='$PH_B' where id='$T5'")" "Your role is not permitted to move tasks to another phase"
eq "before: the guard refuses an assignee-only developer on deliverable_id" "$(as "$U_DX" "update tasks set deliverable_id='$L_B' where id='$T5'")" "Your role is not permitted to move tasks"
eq "before: pm may set phase_id and deliverable_id" "$(as "$U_PM" "update tasks set phase_id='$PH_B', deliverable_id='$L_B' where id='$T1'")" 1
case "$(mv $T1 $L_B)" in *[!0-9]*|"") bad "before: move_task to a visible list: $(mv $T1 $L_B)";; *) ok "before: move_task to a visible list returns rows ($(mv $T1 $L_B))";; esac
P -v ON_ERROR_STOP=1 -c "set role service_role; select count(*) from move_task('$T1'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid)" >/dev/null
eq "before: move_task moved the task, its phase and its subtask (old and new columns agree)" "$(G "select (t.deliverable_id='$L_B' and t.phase_id='$PH_B' and t.tasklist_id='$L_B' and t.milestone_id='$PH_B' and s.deliverable_id='$L_B' and s.phase_id='$PH_B')::text from tasks t join tasks s on s.id='$TSUB' where t.id='$T1'")" true
eq "before: move into a hidden programme Phase 1 list is refused" "$(mv $T1 $L_HID)" "target list is not in this project"
case "$(mv $T1 $L_P2)" in *[!0-9]*|"") bad "before: move into a visible programme Phase 2 list: $(mv $T1 $L_P2)";; *) ok "before: move into a visible programme Phase 2 list works";; esac
eq "before: move into another project's list is refused" "$(mv $T1 $L_X)" "target list is not in this project"
eq "before: move into a list that does not exist is refused" "$(mv $T1 99999999-9999-9999-9999-999999999999)" "target list is not in this project"
eq "before: a subtask can't move under a parent in another list" "$(mv $T2 $L_A $T1)" "parent task is in a different list"
norm() { sed -E 's/^[0-9]+$/ok/'; }   # the row count depends on where the tasks are; only ok / the refusal text matters
BEFORE_MOVES="$(mv $T1 $L_A | norm)|$(mv $T2 $L_B | norm)|$(mv $TSUB $L_A $T1 | norm)"

# ── 249 REFUSES (each in a transaction that is rolled back by the failure; the harness checks the state did not change) ──
SNAP0=$(snapshot)
refuse() {  # refuse <label> <prefix sql> <expected message part>
  P -v ON_ERROR_STOP=1 >"$S/ref.out" 2>"$S/ref.err" <<SQL
begin; $2;
\i $MIG
SQL
  if /usr/bin/grep -q "$3" "$S/ref.err"; then ok "249 refuses: $1"; else bad "249 refuses: $1 -> $(head -2 "$S/ref.err" | tr '\n' ' ')"; fi
  eq "  and changes nothing ($1)" "$(snapshot)" "$SNAP0"
}
refuse "a task whose old and new values differ" "alter table tasks disable trigger tasks_a_mirror_work_breakdown; update tasks set phase_id='$PH_C' where id='$T3'" "task(s) have old and new"
refuse "the new foreign key from 248 is missing" "alter table tasks drop constraint tasks_deliverable_id_fkey" "foreign keys or indexes from 248 are missing"
refuse "the new index from 248 is missing" "drop index tasks_phase_id_idx" "foreign keys or indexes from 248 are missing"
refuse "the 248 mirror trigger is missing" "drop trigger tasks_a_mirror_work_breakdown on tasks" "mirror trigger tasks_a_mirror_work_breakdown is missing"
refuse "tasks_guard_update was changed since (a newer guard)" "create or replace function public.tasks_guard_update() returns trigger language plpgsql set search_path = public as \$f\$ begin return new; end \$f\$" "function public.tasks_guard_update() is not the version"
refuse "move_task was changed since" "create or replace function public.move_task(p_task_id uuid, p_tasklist_id uuid, p_parent_task_id uuid, p_before_id uuid, p_after_id uuid) returns setof tasks language plpgsql security definer set search_path = public as \$f\$ begin return; end \$f\$" "function public.move_task(uuid,uuid,uuid,uuid,uuid) is not the version"
refuse "tasks_default_general_tasklist was changed since" "create or replace function public.tasks_default_general_tasklist() returns trigger language plpgsql security definer set search_path = public as \$f\$ begin return new; end \$f\$" "function public.tasks_default_general_tasklist() is not the version"
refuse "tasks_guard_update is SECURITY DEFINER now (SECURITY mode differs)" "alter function public.tasks_guard_update() security definer" "different SECURITY mode or search_path"
refuse "move_task has another search_path" "alter function public.move_task(uuid,uuid,uuid,uuid,uuid) set search_path = public, pg_temp" "different SECURITY mode or search_path"
refuse "tasks_default_general_tasklist lost its search_path" "alter function public.tasks_default_general_tasklist() reset search_path" "different SECURITY mode or search_path"
refuse "first apply: a function still names an old column (strict self-check, says what to check)" "create function public.zz_f() returns int language sql as \$f\$ select 1 as milestone_id \$f\$" "Find them with"
# a changed function that differs only by line endings is NOT a change
eq "the hash ignores line endings (CRLF copy of the default fill hashes equal)" "$(P <<SQL | tail -1
begin; create or replace function public.tasks_default_general_tasklist() returns trigger language plpgsql security definer set search_path = public as \$f\$$(G "select replace(prosrc, E'\n', E'\r\n') from pg_proc where oid='public.tasks_default_general_tasklist()'::regprocedure")\$f\$;
select md5(replace(prosrc, chr(13), '')) from pg_proc where oid='public.tasks_default_general_tasklist()'::regprocedure;
rollback;
SQL
)" e236eb54f96cc1d5fd1152d0310319fa
# another session holds a lock on tasks: 249 fails after the 5 s lock_timeout and changes nothing
( P -c "begin; lock table tasks in access share mode; select pg_sleep(14); commit" >/dev/null 2>&1 ) &
LOCKPID=$!; sleep 1.5
T0=$(date +%s); apply249; RC=$?; T1S=$(date +%s)
[ $RC -ne 0 ] && /usr/bin/grep -q "lock timeout" "$S/249.err" && ok "249 fails cleanly on a lock held by another session ($((T1S-T0)) s: $(/usr/bin/grep -m1 -o 'canceling statement due to lock timeout' "$S/249.err"))" || bad "lock test: rc=$RC $(head -2 "$S/249.err")"
eq "  and changes nothing (lock held)" "$(snapshot)" "$SNAP0"
wait $LOCKPID
# 249 also needs a short lock on project_deliverables (dropping the tasklist FK): a session holding a conflicting lock there makes it fail the same way
( P -c "begin; lock table project_deliverables in row exclusive mode; select pg_sleep(14); commit" >/dev/null 2>&1 ) &
LOCKPID=$!; sleep 1.5
T0=$(date +%s); apply249; RC=$?; T1S=$(date +%s)
[ $RC -ne 0 ] && /usr/bin/grep -q "lock timeout" "$S/249.err" && ok "249 fails cleanly on a lock held on project_deliverables ($((T1S-T0)) s)" || bad "lock test (project_deliverables): rc=$RC $(head -2 "$S/249.err")"
eq "  and changes nothing (project_deliverables locked)" "$(snapshot)" "$SNAP0"
wait $LOCKPID

# ── apply 249 in the production order, from an open session that has already used move_task ──
cat > "$S/apply249.sh" <<SH
$B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt -v ON_ERROR_STOP=1 -f "$MIG" >"$S/249.out" 2>"$S/249.err"; echo "apply249 rc=\$?"
SH
$B/psql -h 127.0.0.1 -p $PORT -d postgres -X -At > "$S/session.out" 2>&1 <<SQL
set role service_role;
\echo == plain call before
select count(*) from move_task('$T2'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid);
prepare mv_ids(uuid,uuid) as select id from move_task(\$1,\$2,null::uuid,null::uuid,null::uuid) order by id;
prepare mv_json(uuid,uuid) as select count(*) from (select to_json(m)::text from move_task(\$1,\$2,null::uuid,null::uuid,null::uuid) m) q;
prepare mv_rowtype(uuid,uuid) as select * from move_task(\$1,\$2,null::uuid,null::uuid,null::uuid);
prepare tasks_star as select * from tasks where id = '$T2';
prepare tasks_ids as select id from tasks where id = '$T2';
\echo == prepared before
execute mv_ids('$T2','$L_B'); execute mv_json('$T2','$L_B'); execute mv_rowtype('$T2','$L_B'); execute tasks_star; execute tasks_ids;
\echo == applying 249
\! bash "$S/apply249.sh"
\echo == plain call after
select count(*) from move_task('$T2'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid);
\echo == prepared after
\echo >> mv_ids #1
execute mv_ids('$T2','$L_B');
\echo >> mv_ids #2
execute mv_ids('$T2','$L_B');
\echo >> mv_json #1
execute mv_json('$T2','$L_B');
\echo >> mv_json #2
execute mv_json('$T2','$L_B');
\echo >> mv_rowtype #1
execute mv_rowtype('$T2','$L_B');
\echo >> mv_rowtype #2
execute mv_rowtype('$T2','$L_B');
\echo >> tasks_star #1
execute tasks_star;
\echo >> tasks_star #2
execute tasks_star;
\echo >> tasks_ids #1
execute tasks_ids;
\echo == plain call again after
select count(*) from move_task('$T2'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid);
SQL
/usr/bin/grep -q "apply249 rc=0" "$S/session.out" && ok "249 applies on the real chain (from inside an open session)" || bad "249 apply: $(head -3 "$S/249.err")"
echo "---- open-session transcript (plain / prepared before and after) ----"; /usr/bin/grep -v '^[0-9a-f]\{8\}-' "$S/session.out" | head -40; echo "----"
BEFORE_PART=$(sed -n '/== plain call before/,/== applying 249/p' "$S/session.out"); AFTER_PART=$(sed -n '/== plain call after/,$p' "$S/session.out")
case "$BEFORE_PART" in *ERROR*) bad "open session before 249 had an error: $(echo "$BEFORE_PART" | /usr/bin/grep -m1 ERROR)";; *) ok "open session: move_task and the prepared statements all ran before 249";; esac
PLAIN_AFTER=$(sed -n '/== plain call after/,/== prepared after/p' "$S/session.out"); case "$PLAIN_AFTER" in *ERROR*) bad "open session: the plain move_task call failed after 249: $(echo "$PLAIN_AFTER" | /usr/bin/grep -m1 ERROR)";; *) ok "open session: a plain move_task call (cached function plan) works after 249";; esac
for st in mv_ids mv_json mv_rowtype tasks_star tasks_ids; do
  for n in 1 2; do
    L=$(/usr/bin/grep -A1 -F ">> $st #$n" "$S/session.out" | tail -1); [ "$L" = "" ] && continue
    case "$L" in ERROR*) echo "NOTE  prepared statement '$st' call #$n after 249: $L";; ">> "*|"==*") ;; *) echo "NOTE  prepared statement '$st' call #$n after 249: ok";; esac
  done
done
case "$(sed -n '/== plain call again after/,$p' "$S/session.out")" in *ERROR*) bad "open session: move_task failed on the second call after 249";; *) ok "open session: move_task keeps working on every later call after 249";; esac

# ── AFTER 249 ──
eq "after: old columns are gone" "$(G "select count(*) from information_schema.columns where table_schema='public' and table_name='tasks' and column_name in ('milestone_id','tasklist_id')")" 0
eq "after: old FKs and indexes are gone, new ones stay" "$(G "select (select count(*) from pg_constraint where conrelid='tasks'::regclass and conname in ('tasks_milestone_id_fkey','tasks_tasklist_id_fkey'))||'/'||(select count(*) from pg_indexes where indexname in ('tasks_milestone_id_idx','tasks_tasklist_id_idx'))||'/'||(select count(*) from pg_constraint where conrelid='tasks'::regclass and conname in ('tasks_phase_id_fkey','tasks_deliverable_id_fkey'))||'/'||(select count(*) from pg_indexes where indexname in ('tasks_phase_id_idx','tasks_deliverable_id_idx'))")" "0/0/2/2"
eq "after: the mirror trigger and function are gone" "$(G "select (select count(*) from pg_trigger where tgname='tasks_a_mirror_work_breakdown')||'/'||(select count(*) from pg_proc where proname='tasks_mirror_work_breakdown')")" "0/0"
eq "after: the milestones and tasklists views are untouched" "$(G "select count(*) from pg_views where schemaname='public' and viewname in ('milestones','tasklists')")" 2
eq "after: tasks rows unchanged by 249 (count)" "$(G "select count(*) from tasks")" 7
eq "after: pk/ids of the old rows intact" "$(G "select count(*) from tasks where id in ('$T1','$T2','$T3','$T5','$TSUB')")" 5
CHK=$(P -f "$CHECK" | tr '\n' ' '); case "$CHK" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK ($(echo "$CHK" | grep -o '|t ' | wc -l | tr -d ' ') rows true)";; *) bad "post-apply check SQL: $CHK";; esac
ERR=$(P -c "insert into tasks (project_id, title, milestone_id) values ('$P1','x','$PH_A')" 2>&1 >/dev/null | head -1); case "$ERR" in *"milestone_id"*"does not exist"*) ok "after: a write with the old name fails (column does not exist)";; *) bad "old-name write after 249: '$ERR'";; esac
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000b3','$P1','new names after','$U_PM','open','$PH_B','$L_B')" >/dev/null
eq "after: insert with the new names" "$(G "select phase_id||'/'||deliverable_id from tasks where id='c0000000-0000-0000-0000-0000000000b3'")" "$PH_B/$L_B"
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000b4','$P1','no list after','$U_PM','open')" >/dev/null
eq "after: insert with neither -> General in deliverable_id" "$(G "select (deliverable_id='$GEN')::text from tasks where id='c0000000-0000-0000-0000-0000000000b4'")" true
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, kind, checklist_key) values ('c0000000-0000-0000-0000-0000000000b5','$P1','cl','checklist','k1')" >/dev/null
eq "after: a checklist row keeps deliverable_id null" "$(G "select (deliverable_id is null)::text from tasks where id='c0000000-0000-0000-0000-0000000000b5'")" true
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, deliverable_id, parent_task_id, depth) values ('c0000000-0000-0000-0000-0000000000b6','$P1','subtask after','$U_PM','open','$L_A','$T3',1)" >/dev/null
eq "after: a subtask insert works" "$(G "select (parent_task_id='$T3' and depth=1)::text from tasks where id='c0000000-0000-0000-0000-0000000000b6'")" true
P -v ON_ERROR_STOP=1 -c "update tasks set deliverable_id=null where id='$T3'" >/dev/null
eq "after: clearing deliverable_id re-fills General" "$(G "select (deliverable_id='$GEN')::text from tasks where id='$T3'")" true
matrix "$S/matrix_after.txt"
eq "after: the role x write outcome matrix is identical to before 249 ($(wc -l < "$S/matrix_after.txt" | tr -d ' ') cells)" "$(md5 -q "$S/matrix_after.txt")" "$BEFORE_MATRIX"
eq "after: the guard still refuses an assignee-only developer on phase_id" "$(as "$U_DX" "update tasks set phase_id='$PH_B' where id='$T5'")" "Your role is not permitted to move tasks to another phase"
eq "after: the guard still refuses an assignee-only developer on deliverable_id" "$(as "$U_DX" "update tasks set deliverable_id='$L_B' where id='$T5'")" "Your role is not permitted to move tasks"
eq "after: pm may set phase_id and deliverable_id" "$(as "$U_PM" "update tasks set phase_id='$PH_B', deliverable_id='$L_B' where id='$T1'")" 1
P -v ON_ERROR_STOP=1 -c "set role service_role; select count(*) from move_task('$T1'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid)" >/dev/null
eq "after: move_task moves the task, its phase and its subtask" "$(G "select (t.deliverable_id='$L_B' and t.phase_id='$PH_B' and s.deliverable_id='$L_B' and s.phase_id='$PH_B')::text from tasks t join tasks s on s.id='$TSUB' where t.id='$T1'")" true
eq "after: move into a hidden programme Phase 1 list is still refused" "$(mv $T1 $L_HID)" "target list is not in this project"
eq "after: move into another project's list is still refused" "$(mv $T1 $L_X)" "target list is not in this project"
eq "after: move into a list that does not exist is still refused" "$(mv $T1 99999999-9999-9999-9999-999999999999)" "target list is not in this project"
eq "after: a subtask can't move under a parent in another list" "$(mv $T2 $L_A $T1)" "parent task is in a different list"
eq "after: the same move outcomes as before 249 (ok / refusals)" "$(mv $T1 $L_A | norm)|$(mv $T2 $L_B | norm)|$(mv $TSUB $L_A $T1 | norm)" "$BEFORE_MOVES"
case "$(mv $T1 $L_P2)" in *[!0-9]*|"") bad "after: move into a visible programme Phase 2 list: $(mv $T1 $L_P2)";; *) ok "after: a move into a visible programme Phase 2 list works";; esac
P -v ON_ERROR_STOP=1 -c "set role service_role; select count(*) from move_task('$T1'::uuid,'$L_P2'::uuid,null::uuid,null::uuid,null::uuid)" >/dev/null
eq "after: move into Phase 2 sets the phase from the list" "$(G "select phase_id::text from tasks where id='$T1'")" "$PH_P2"
eq "after: move_task grants: service_role yes; authenticated, anon, public no" "$(G "select has_function_privilege('service_role','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')::text||'/'||has_function_privilege('authenticated','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')::text||'/'||has_function_privilege('anon','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')::text")" "true/false/false"
# FK ON DELETE SET NULL on both new columns
P -v ON_ERROR_STOP=1 -c "insert into project_phases (id, project_id, name, source) values ('aaaaaaaa-0000-0000-0000-0000000000c1','$P1','Temp phase','manual'); insert into project_deliverables (id, project_id, name, source, phase_id) values ('bbbbbbbb-0000-0000-0000-0000000000c2','$P1','Temp list','manual','aaaaaaaa-0000-0000-0000-0000000000c1'); insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000e1','$P1','fk','$U_PM','open','aaaaaaaa-0000-0000-0000-0000000000c1','bbbbbbbb-0000-0000-0000-0000000000c2')" >/dev/null
P -v ON_ERROR_STOP=1 -c "delete from project_phases where id='aaaaaaaa-0000-0000-0000-0000000000c1'" >/dev/null
eq "after: deleting a phase nulls phase_id" "$(G "select coalesce(phase_id::text,'null') from tasks where id='c0000000-0000-0000-0000-0000000000e1'")" null
P -v ON_ERROR_STOP=1 -c "delete from project_deliverables where id='bbbbbbbb-0000-0000-0000-0000000000c2'" >/dev/null
eq "after: deleting a list: the task falls back to General" "$(G "select (deliverable_id='$GEN')::text from tasks where id='c0000000-0000-0000-0000-0000000000e1'")" true

# ── the post-apply check must be able to fail ──
neg "an old column is back" "alter table tasks add column tasklist_id uuid"
neg "the other old column is back" "alter table tasks add column milestone_id uuid"
neg "an old FK is back" "alter table tasks add column milestone_id uuid; alter table tasks add constraint tasks_milestone_id_fkey foreign key (milestone_id) references project_phases(id)"
neg "an old index is back" "create index tasks_tasklist_id_idx on tasks (deliverable_id)"
neg "the guard trigger fires only on title" 'drop trigger tasks_guard_update on tasks; create trigger tasks_guard_update before update of title on tasks for each row execute function tasks_guard_update()'
neg "the guard trigger fires AFTER the update" 'drop trigger tasks_guard_update on tasks; create trigger tasks_guard_update after update on tasks for each row execute function tasks_guard_update()'
neg "the guard trigger fires on INSERT too" 'drop trigger tasks_guard_update on tasks; create trigger tasks_guard_update before insert or update on tasks for each row execute function tasks_guard_update()'
neg "the guard trigger has a WHEN clause" 'drop trigger tasks_guard_update on tasks; create trigger tasks_guard_update before update on tasks for each row when (old.title is distinct from new.title) execute function tasks_guard_update()'
neg "the default trigger also fires on title" 'drop trigger tasks_default_general_tasklist on tasks; create trigger tasks_default_general_tasklist before insert or update of deliverable_id, project_id, title on tasks for each row execute function tasks_default_general_tasklist()'
neg "an FK with the right name is on the wrong column" 'alter table tasks drop constraint tasks_phase_id_fkey; alter table tasks add constraint tasks_phase_id_fkey foreign key (project_id) references project_phases(id) on delete set null not valid'
neg "an FK with the right name points at the wrong table" 'alter table tasks drop constraint tasks_deliverable_id_fkey; alter table tasks add constraint tasks_deliverable_id_fkey foreign key (deliverable_id) references project_phases(id) on delete set null not valid'
neg "an FK is NOT VALID" 'alter table tasks drop constraint tasks_phase_id_fkey; alter table tasks add constraint tasks_phase_id_fkey foreign key (phase_id) references project_phases(id) on delete set null not valid'
neg "an FK is ON DELETE CASCADE" 'alter table tasks drop constraint tasks_deliverable_id_fkey; alter table tasks add constraint tasks_deliverable_id_fkey foreign key (deliverable_id) references project_deliverables(id) on delete cascade'
neg "an index with the right name is on the wrong column" 'drop index tasks_phase_id_idx; create index tasks_phase_id_idx on tasks (project_id)'
neg "an index is partial" 'drop index tasks_deliverable_id_idx; create index tasks_deliverable_id_idx on tasks (deliverable_id) where deliverable_id is not null'
neg "the guard body is weakened (one test removed)" "do \$x\$ declare s text; begin select replace(prosrc, 'new.depth is distinct from old.depth', 'false') into s from pg_proc where oid='public.tasks_guard_update()'::regprocedure; execute 'create or replace function public.tasks_guard_update() returns trigger language plpgsql set search_path = public as \$b\$' || s || '\$b\$'; end \$x\$"
neg "the default function body differs (a trailing comment)" "do \$x\$ declare s text; begin select replace(prosrc, 'return new;', 'return new; -- x') into s from pg_proc where oid='public.tasks_default_general_tasklist()'::regprocedure; execute 'create or replace function public.tasks_default_general_tasklist() returns trigger language plpgsql security definer set search_path = public as \$b\$' || s || '\$b\$'; end \$x\$"
neg "the move_task body differs (a renamed variable)" "do \$x\$ declare s text; begin select replace(prosrc, 'v_list_project', 'v_list_proj') into s from pg_proc where oid='public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure; execute 'create or replace function public.move_task(p_task_id uuid, p_tasklist_id uuid, p_parent_task_id uuid, p_before_id uuid, p_after_id uuid) returns setof tasks language plpgsql security definer set search_path = public as \$b\$' || s || '\$b\$'; end \$x\$"
neg "the mirror function is back" 'create function tasks_mirror_work_breakdown() returns trigger language plpgsql as $$ begin return new; end $$'
neg "the General-default trigger lost its UPDATE OF list" 'drop trigger tasks_default_general_tasklist on tasks; create trigger tasks_default_general_tasklist before insert on tasks for each row execute function tasks_default_general_tasklist()'
neg "the General-default trigger is disabled" "alter table tasks disable trigger tasks_default_general_tasklist"
neg "anon may execute move_task" "grant execute on function public.move_task(uuid,uuid,uuid,uuid,uuid) to anon"
neg "authenticated may execute move_task" "grant execute on function public.move_task(uuid,uuid,uuid,uuid,uuid) to authenticated"
neg "public may execute the default-fill function" "grant execute on function public.tasks_default_general_tasklist() to public"
neg "move_task is a stub without the Phase 1 rule" 'create or replace function public.move_task(p_task_id uuid, p_tasklist_id uuid, p_parent_task_id uuid, p_before_id uuid, p_after_id uuid) returns setof tasks language plpgsql security definer set search_path = public as $$ begin return; end $$'
neg "the guard names an old column" 'create or replace function public.tasks_guard_update() returns trigger language plpgsql set search_path = public as $$ begin if new.phase_id is distinct from old.phase_id then null; end if; return new; end $$'
neg "any function in any schema names an old column" 'create schema zz; create function zz.f() returns int language sql as $$ select 1 as milestone_id $$'
neg "a trigger WHEN list names an old column" 'create table zz_t (milestone_id int); create function zz_f() returns trigger language plpgsql as $$ begin return new; end $$; create trigger zz_tr before update on zz_t for each row when (old.milestone_id is distinct from new.milestone_id) execute function zz_f()'
neg "a column default names an old column" 'create table zz_d (milestone_id int, x int default 1); alter table zz_d alter column x set default 1 + length($$tasklist_id$$)'
neg "a pg_cron job names an old column" "insert into cron.job values (2,'zz','update tasks set tasklist_id = null')"
neg "tasks left the realtime publication" "alter publication supabase_realtime drop table public.tasks"
neg "the tasklists view is gone" "drop view public.tasklists"
neg "a non-checklist task has neither a phase nor a list" "alter table tasks disable trigger tasks_default_general_tasklist; update tasks set phase_id=null, deliverable_id=null where id='$T2'"
CHK=$(P -f "$CHECK" | tr '\n' ' '); case "$CHK" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK again after the negative runs";; *) bad "post-apply check after negatives: $CHK";; esac

# ── a re-run changes nothing, even if a function was replaced by a newer version in between ──
SNAP1=$(snapshot)
apply249 && ok "249 re-runs after itself" || bad "249 re-run: $(head -3 "$S/249.err")"
eq "re-run: nothing changed" "$(snapshot)" "$SNAP1"
GDEF=$(G "select pg_get_functiondef('public.tasks_guard_update()'::regprocedure)")
P -v ON_ERROR_STOP=1 -c "create or replace function public.tasks_guard_update() returns trigger language plpgsql set search_path = public as \$f\$ begin return new; end /* newer */ \$f\$" >/dev/null
NEWER=$(G "select md5(prosrc) from pg_proc where oid='public.tasks_guard_update()'::regprocedure")
apply249 && ok "249 re-run with a newer guard installed does not fail" || bad "249 re-run with newer guard: $(head -3 "$S/249.err")"
eq "re-run: the newer guard was NOT overwritten" "$(G "select md5(prosrc) from pg_proc where oid='public.tasks_guard_update()'::regprocedure")" "$NEWER"
# N3: a re-run does not even run the self-check: a function that correctly reads the tasklists VIEW's milestone_id would match the old-name pattern
P -v ON_ERROR_STOP=1 -c "create function public.zz_view_reader() returns uuid language sql as \$f\$ select milestone_id from public.tasklists limit 1 \$f\$" >/dev/null
apply249 && ok "249 re-run does nothing at all (no self-check) with a view-reading function present" || bad "249 re-run (view reader): $(head -3 "$S/249.err")"
P -v ON_ERROR_STOP=1 -c "drop function public.zz_view_reader()" >/dev/null
# N5: 249_down refuses over a newer guard, with a clear message, and changes nothing
SNAPD=$(snapshot)
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err"; then bad "249_down overwrote a newer guard"; else /usr/bin/grep -q "Rollback 249 refused: function public.tasks_guard_update() is not the version 249 installed" "$S/down.err" && ok "249_down refuses over a newer guard (names the function)" || bad "249_down refusal text: $(head -2 "$S/down.err")"; fi
eq "  and changes nothing (rollback refused)" "$(snapshot)" "$SNAPD"
P -v ON_ERROR_STOP=1 -c "$GDEF" >/dev/null
eq "guard restored to the 249 version for the rollback run" "$(G "select md5(replace(prosrc, chr(13), '')) from pg_proc where oid='public.tasks_guard_update()'::regprocedure")" 2a199991654b2773fd433d3583f6cec1

# ── ROLLBACK ──
PRE_ROLL=$(G "select count(*)||'/'||count(phase_id)||'/'||count(deliverable_id) from tasks")
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err"; then ok "249_down.sql runs"; else bad "249_down: $(head -3 "$S/down.err")"; fi
eq "rollback: old columns are back with their data (rows with phase / list; mismatches)" "$(G "select count(*)||'/'||count(milestone_id)||'/'||count(tasklist_id)||'/'||(select count(*) from tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id) from tasks")" "$PRE_ROLL/0"
eq "rollback: FKs (ON DELETE SET NULL) and indexes are back" "$(G "select (select count(*) from pg_constraint where conrelid='tasks'::regclass and conname in ('tasks_milestone_id_fkey','tasks_tasklist_id_fkey') and confdeltype='n')||'/'||(select count(*) from pg_indexes where indexname in ('tasks_milestone_id_idx','tasks_tasklist_id_idx'))")" "2/2"
eq "rollback: the mirror trigger is back and sorts first" "$(G "select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid='tasks'::regclass and not tgisinternal and tgname in ('tasks_a_mirror_work_breakdown','tasks_default_general_tasklist','tasks_guard_update')")" "tasks_a_mirror_work_breakdown,tasks_default_general_tasklist,tasks_guard_update"
CHK8=$(P -f "$CHECK248" | tr '\n' ' '); case "$CHK8" in *"ALL OK|t"*) ok "rollback: the 248 post-apply check says ALL OK (incl. move_task back on the old columns)";; *) bad "rollback: 248 check: $CHK8";; esac
CHK=$(P -f "$CHECK" | tr '\n' ' '); case "$CHK" in *"ALL OK|f"*) ok "rollback: the 249 check goes red (as it should after a rollback)";; *) bad "rollback: the 249 check stayed green: $CHK";; esac
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err"; then bad "249_down ran twice"; else /usr/bin/grep -q "Rollback 249 refused: tasks.milestone_id" "$S/down.err" && ok "249_down refuses when 249 is not applied (old columns exist)" || bad "249_down second run: $(head -2 "$S/down.err")"; fi
# old-name writes and new-name writes both work again, as under 248
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, milestone_id, tasklist_id) values ('c0000000-0000-0000-0000-0000000000d1','$P1','old names','$U_PM','open','$PH_A','$L_A')" >/dev/null
eq "rollback: insert with the old names fills the new" "$(G "select phase_id||'/'||deliverable_id from tasks where id='c0000000-0000-0000-0000-0000000000d1'")" "$PH_A/$L_A"
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000d2','$P1','new names','$U_PM','open','$PH_B','$L_B')" >/dev/null
eq "rollback: insert with the new names fills the old" "$(G "select milestone_id||'/'||tasklist_id from tasks where id='c0000000-0000-0000-0000-0000000000d2'")" "$PH_B/$L_B"
P -v ON_ERROR_STOP=1 -c "update tasks set milestone_id='$PH_B' where id='$T3'; update tasks set tasklist_id='$L_B' where id='$T3'" >/dev/null
eq "rollback: update with the old names moves the new" "$(G "select phase_id||'/'||deliverable_id from tasks where id='$T3'")" "$PH_B/$L_B"
P -v ON_ERROR_STOP=1 -c "update tasks set phase_id='$PH_A', deliverable_id='$L_A' where id='$T3'" >/dev/null
eq "rollback: update with the new names moves the old" "$(G "select milestone_id||'/'||tasklist_id from tasks where id='$T3'")" "$PH_A/$L_A"
ERR=$(P -c "update tasks set milestone_id='$PH_A', phase_id='$PH_C' where id='$T2'" 2>&1 >/dev/null | head -1); case "$ERR" in *"changed to different values"*) ok "rollback: conflicting old and new writes are refused again (23514)";; *) bad "rollback conflict: '$ERR'";; esac
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000d3','$P1','no list','$U_PM','open')" >/dev/null
eq "rollback: insert with neither fills General in both" "$(G "select (tasklist_id='$GEN' and deliverable_id='$GEN')::text from tasks where id='c0000000-0000-0000-0000-0000000000d3'")" true
eq "rollback: the guard refuses an assignee-only developer on the old and the new names" "$(as "$U_DX" "update tasks set milestone_id='$PH_B' where id='$T5'")|$(as "$U_DX" "update tasks set phase_id='$PH_B' where id='$T5'")|$(as "$U_DX" "update tasks set tasklist_id='$L_B' where id='$T5'")|$(as "$U_DX" "update tasks set deliverable_id='$L_B' where id='$T5'")" "Your role is not permitted to move tasks to another phase|Your role is not permitted to move tasks to another phase|Your role is not permitted to move tasks|Your role is not permitted to move tasks"
matrix "$S/matrix_rolled_back.txt"
eq "rollback: the role x write matrix is the same as before 249" "$(md5 -q "$S/matrix_rolled_back.txt")" "$BEFORE_MATRIX"
eq "rollback: move_task works on the old columns again and keeps hiding Phase 1 lists" "$(mv $T1 $L_A)|$(mv $T1 $L_HID)" "$(mv $T1 $L_A)|target list is not in this project"
P -v ON_ERROR_STOP=1 -c "set role service_role; select count(*) from move_task('$T1'::uuid,'$L_B'::uuid,null::uuid,null::uuid,null::uuid)" >/dev/null
eq "rollback: move_task moved both name pairs" "$(G "select (deliverable_id='$L_B' and tasklist_id='$L_B' and phase_id='$PH_B' and milestone_id='$PH_B')::text from tasks where id='$T1'")" true
# apply again after the rollback (the rollback left a 248-era guard; the md5 guard in 249 accepts it)
apply249 && ok "249 applies again after the rollback" || bad "249 after rollback: $(head -3 "$S/249.err")"
CHK=$(P -f "$CHECK" | tr '\n' ' '); case "$CHK" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK after rollback + re-apply";; *) bad "post-apply check after re-apply: $CHK";; esac
matrix "$S/matrix_after2.txt"; eq "re-apply: the role x write matrix is the same again" "$(md5 -q "$S/matrix_after2.txt")" "$BEFORE_MATRIX"

############################################ RUN 2: 249 in file order (before 250-256) ############################################
new_cluster 2 54250
R2=$(chain 2 yes); echo "run 2 migrations (249 in file order): ${R2%%|*} applied cleanly, skipped: ${R2#*|}"
eq "order: the same migrations are skipped in both orders" "${R2#*|}" "${R1#*|}"
eq "order: run 2 applied exactly one more (249 itself)" "${R2%%|*}" "$(( ${R1%%|*} + 1 ))"
extras
eq "order: 249 landed before 250-256 (old columns gone)" "$(G "select count(*) from information_schema.columns where table_schema='public' and table_name='tasks' and column_name in ('milestone_id','tasklist_id')")" 0
CHK=$(P -f "$CHECK" | tr '\n' ' '); case "$CHK" in *"ALL OK|t"*) ok "order: post-apply check SQL: ALL OK after 250-256 ran on top of 249";; *) bad "order: post-apply check: $CHK";; esac
seed
matrix "$S/matrix_order.txt"
eq "order: the role x write matrix is the same as run 1 before 249" "$(md5 -q "$S/matrix_order.txt")" "$BEFORE_MATRIX"
eq "order: move_task rules the same" "$(mv $T1 $L_B)|$(mv $T1 $L_HID)|$(mv $T1 $L_X)" "$(mv $T1 $L_B)|target list is not in this project|target list is not in this project"

[ $FAIL -eq 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
