#!/usr/bin/env bash
# Task 430 PR B — migration 248 (tasks.phase_id / deliverable_id + mirror trigger) on a throwaway local Postgres (loopback TCP) built from the REAL
# chain 001-247 (extension-dependent migrations fail and are skipped). 248 is held back until the baseline is seeded.
# Proves: backfill equality, the mirror in both directions (insert and update, each name), the conflict raise (23514), the General default
# filling both columns (insert and clearing either name), FK ON DELETE SET NULL on both, the guard refusing a role without tasks.move / tasks.edit on EITHER name
# (and a pm with tasks.edit passing), move_task still working, re-applying 248, the post-apply check SQL (_docs/plan/check-migration-248.sql), and the
# verbatim rollback (248_down.sql) + re-apply after it.
# Usage: bash _docs/task/430-248-expand.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54248; FAIL=0
MIG="$D/supabase/migrations/248_tasks_phase_deliverable_columns.sql"; DOWN="$D/supabase/rollbacks/248_down.sql"; CHECK="$D/_docs/plan/check-migration-248.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 248_*|249_*|25[0-9]_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg248" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg248" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg248" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg248.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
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
applied=0; skipped=""
for f in $(ls "$S"/mig/*.sql | sort); do
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly, skipped (extension-dependent):$skipped"
for m in 183 196 214 216 235; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

# ── seed (before 248): users, a project with 2 phases and 2 lists, tasks using only the old columns ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a2; U_DC=00000000-0000-0000-0000-0000000000a3; U_DX=00000000-0000-0000-0000-0000000000a4
P1=11111111-0000-0000-0000-000000000001; PH_A=aaaaaaaa-0000-0000-0000-000000000001; PH_B=aaaaaaaa-0000-0000-0000-000000000002; PH_C=aaaaaaaa-0000-0000-0000-000000000003
L_A=bbbbbbbb-0000-0000-0000-000000000001; L_B=bbbbbbbb-0000-0000-0000-000000000002; L_C=bbbbbbbb-0000-0000-0000-000000000003
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_PM','pm@x'),('$U_DC','dc@x'),('$U_DX','dx@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id in ('$U_DC','$U_DX');
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9201','Co');
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9201','Site','Content Site','active');
insert into project_phases (id, project_id, name, source) values ('$PH_A','$P1','Phase A','manual'),('$PH_B','$P1','Phase B','manual'),('$PH_C','$P1','Phase C','manual');
insert into project_deliverables (id, project_id, name, source, phase_id) values ('$L_A','$P1','List A','manual','$PH_A'),('$L_B','$P1','List B','manual','$PH_B'),('$L_C','$P1','List C','manual','$PH_C');
insert into tasks (id, project_id, title, created_by, status, milestone_id, tasklist_id) values
 ('c0000000-0000-0000-0000-000000000001','$P1','t1','$U_DC','open','$PH_A','$L_A'),
 ('c0000000-0000-0000-0000-000000000002','$P1','t2','$U_DC','open','$PH_B','$L_B'),
 ('c0000000-0000-0000-0000-000000000003','$P1','t3 (list, no phase)','$U_PM','open',null,'$L_A'),
 ('c0000000-0000-0000-0000-000000000004','$P1','t4 (default list)','$U_PM','open',null,null);
SQL
BASE_TOTAL=$(P -c "select count(*) from tasks"); BASE_M=$(P -c "select count(milestone_id) from tasks"); BASE_T=$(P -c "select count(tasklist_id) from tasks")
eq "baseline: 4 tasks, 2 with a phase, 4 with a list (t4 got General)" "$BASE_TOTAL/$BASE_M/$BASE_T" "4/2/4"

# ── apply 248 ──
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/248.err"; then ok "248 applies on the real chain"; else bad "248 applies: $(head -3 "$S/248.err")"; fi
eq "backfill is one UPDATE statement (migration text)" "$(/usr/bin/grep -c "^update public.tasks set" "$MIG")" 1
eq "backfill: phase_id == milestone_id (mismatches)" "$(P -c "select count(*) from tasks where phase_id is distinct from milestone_id")" 0
eq "backfill: deliverable_id == tasklist_id (mismatches)" "$(P -c "select count(*) from tasks where deliverable_id is distinct from tasklist_id")" 0
eq "backfill: counts unchanged" "$(P -c "select count(*)||'/'||count(phase_id)||'/'||count(deliverable_id) from tasks")" "$BASE_TOTAL/$BASE_M/$BASE_T"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/248b.err"; then ok "248 re-applies (idempotent)"; else bad "248 re-apply: $(head -3 "$S/248b.err")"; fi
eq "one mirror trigger after the re-run" "$(P -c "select count(*) from pg_trigger where tgrelid='tasks'::regclass and tgname='tasks_a_mirror_work_breakdown'")" 1
eq "trigger order: mirror fires before the default fill and the guard" "$(P -c "select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid='tasks'::regclass and not tgisinternal and tgname in ('tasks_a_mirror_work_breakdown','tasks_default_general_tasklist','tasks_guard_update')")" "tasks_a_mirror_work_breakdown,tasks_default_general_tasklist,tasks_guard_update"

# ── ACL (task 564 rule) ──
eq "ACL: anon / public cannot execute tasks_default_general_tasklist()" "$(P -c "select (not has_function_privilege('anon','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE') and not exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid='public.tasks_default_general_tasklist()'::regprocedure and x.grantee=0))::text")" true
eq "ACL: authenticated and service_role can" "$(P -c "select (has_function_privilege('authenticated','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE') and has_function_privilege('service_role','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE'))::text")" true
# ── post-apply check SQL (the manager's read-only script) ──
CHK=$(P -f "$CHECK" | tr '\n' ' ')
case "$CHK" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK";; *) bad "post-apply check SQL: $CHK";; esac

# ── mirror ──
G() { P -c "$1"; }   # one value
T1=c0000000-0000-0000-0000-000000000001; T2=c0000000-0000-0000-0000-000000000002; T3=c0000000-0000-0000-0000-000000000003
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, milestone_id, tasklist_id) values ('c0000000-0000-0000-0000-0000000000b1','$P1','old names','$U_PM','open','$PH_A','$L_A')" >/dev/null
eq "insert with the old names fills the new" "$(G "select phase_id||'/'||deliverable_id from tasks where id='c0000000-0000-0000-0000-0000000000b1'")" "$PH_A/$L_A"
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000b2','$P1','new names','$U_PM','open','$PH_B','$L_B')" >/dev/null
eq "insert with the new names fills the old" "$(G "select milestone_id||'/'||tasklist_id from tasks where id='c0000000-0000-0000-0000-0000000000b2'")" "$PH_B/$L_B"
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status, deliverable_id) values ('c0000000-0000-0000-0000-0000000000b3','$P1','new list only','$U_PM','open','$L_B')" >/dev/null
eq "insert with deliverable_id only: tasklist_id follows, no General fill over it" "$(G "select tasklist_id||'/'||deliverable_id from tasks where id='c0000000-0000-0000-0000-0000000000b3'")" "$L_B/$L_B"
P -v ON_ERROR_STOP=1 -c "update tasks set milestone_id='$PH_B' where id='$T1'" >/dev/null
eq "update milestone_id -> phase_id follows" "$(G "select phase_id from tasks where id='$T1'")" "$PH_B"
P -v ON_ERROR_STOP=1 -c "update tasks set phase_id='$PH_A' where id='$T1'" >/dev/null
eq "update phase_id -> milestone_id follows" "$(G "select milestone_id from tasks where id='$T1'")" "$PH_A"
P -v ON_ERROR_STOP=1 -c "update tasks set tasklist_id='$L_B' where id='$T1'" >/dev/null
eq "update tasklist_id -> deliverable_id follows" "$(G "select deliverable_id from tasks where id='$T1'")" "$L_B"
P -v ON_ERROR_STOP=1 -c "update tasks set deliverable_id='$L_A' where id='$T1'" >/dev/null
eq "update deliverable_id -> tasklist_id follows" "$(G "select tasklist_id from tasks where id='$T1'")" "$L_A"
P -v ON_ERROR_STOP=1 -c "update tasks set phase_id=null where id='$T1'" >/dev/null
eq "clearing phase_id clears milestone_id" "$(G "select coalesce(milestone_id::text,'null')||'/'||coalesce(phase_id::text,'null') from tasks where id='$T1'")" "null/null"
P -v ON_ERROR_STOP=1 -c "update tasks set milestone_id='$PH_A', phase_id='$PH_A' where id='$T1'" >/dev/null
eq "both changed to the same value is fine" "$(G "select milestone_id||'/'||phase_id from tasks where id='$T1'")" "$PH_A/$PH_A"
ERR=$(P -c "update tasks set milestone_id='$PH_A', phase_id='$PH_C' where id='$T2'" 2>&1 >/dev/null | head -1)
case "$ERR" in *"changed to different values"*) ok "both phase names changed to different values is refused";; *) bad "conflict raise (phase): '$ERR'";; esac
ERR=$(P -c "update tasks set tasklist_id='$L_A', deliverable_id='$L_C' where id='$T2'" 2>&1 >/dev/null | head -1)
case "$ERR" in *"changed to different values"*) ok "both list names changed to different values is refused";; *) bad "conflict raise (list): '$ERR'";; esac
eq "the refused updates changed nothing" "$(G "select milestone_id||'/'||phase_id||'/'||tasklist_id||'/'||deliverable_id from tasks where id='$T2'")" "$PH_B/$PH_B/$L_B/$L_B"
ERR=$(P -c "insert into tasks (project_id, title, milestone_id, phase_id) values ('$P1','x','$PH_A','$PH_B')" 2>&1 >/dev/null | head -1)
case "$ERR" in *"disagree"*) ok "insert with disagreeing phase names is refused";; *) bad "insert conflict raise: '$ERR'";; esac

# ── General default fills both ──
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, status) values ('c0000000-0000-0000-0000-0000000000d1','$P1','no list','$U_PM','open')" >/dev/null
GEN=$(G "select id from project_deliverables where project_id='$P1' and name='General'")
eq "insert with neither: General in tasklist_id and deliverable_id" "$(G "select (tasklist_id='$GEN' and deliverable_id='$GEN')::text from tasks where id='c0000000-0000-0000-0000-0000000000d1'")" true
P -v ON_ERROR_STOP=1 -c "update tasks set deliverable_id=null where id='$T1'" >/dev/null
eq "clearing deliverable_id re-fills General in both" "$(G "select (tasklist_id='$GEN' and deliverable_id='$GEN')::text from tasks where id='$T1'")" true
P -v ON_ERROR_STOP=1 -c "update tasks set tasklist_id=null where id='$T2'" >/dev/null
eq "clearing tasklist_id re-fills General in both (old behaviour kept)" "$(G "select (tasklist_id='$GEN' and deliverable_id='$GEN')::text from tasks where id='$T2'")" true
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, kind, checklist_key) values ('c0000000-0000-0000-0000-0000000000d2','$P1','cl','checklist','k1')" >/dev/null
eq "a checklist row keeps both list columns null" "$(G "select (tasklist_id is null and deliverable_id is null)::text from tasks where id='c0000000-0000-0000-0000-0000000000d2'")" true

# ── FK ON DELETE SET NULL nulls both columns ──
P -v ON_ERROR_STOP=1 -c "insert into project_phases (id, project_id, name, source) values ('aaaaaaaa-0000-0000-0000-0000000000c1','$P1','Temp phase','manual'); insert into project_deliverables (id, project_id, name, source) values ('bbbbbbbb-0000-0000-0000-0000000000c1','$P1','Temp list','manual'); insert into tasks (id, project_id, title, created_by, status, phase_id, deliverable_id) values ('c0000000-0000-0000-0000-0000000000e1','$P1','fk','$U_PM','open','aaaaaaaa-0000-0000-0000-0000000000c1','bbbbbbbb-0000-0000-0000-0000000000c1')" >/dev/null
P -v ON_ERROR_STOP=1 -c "delete from project_phases where id='aaaaaaaa-0000-0000-0000-0000000000c1'" >/dev/null
eq "deleting a phase nulls phase_id and milestone_id" "$(G "select coalesce(phase_id::text,'null')||'/'||coalesce(milestone_id::text,'null') from tasks where id='c0000000-0000-0000-0000-0000000000e1'")" "null/null"
P -v ON_ERROR_STOP=1 -c "delete from project_deliverables where id='bbbbbbbb-0000-0000-0000-0000000000c1'" >/dev/null
eq "deleting a list leaves a coherent pair (General is re-filled or null, both equal)" "$(G "select (tasklist_id is not distinct from deliverable_id)::text from tasks where id='c0000000-0000-0000-0000-0000000000e1'")" true

# ── guard: as a session role ──
# T5 was created by the pm and assigned to developer DX: RLS lets DX update it (assignee) but DX holds only the assignee-status tier (no tasks.edit / tasks.move),
# so tasks_guard_update is what refuses a move. pm has tasks.edit = all.
# `as <uid> <sql>`: runs the statement in a rolled-back transaction as that authenticated user and prints the first error line, or the row count.
as() {
  P <<SQL 2>&1 | /usr/bin/grep -E 'ERROR|^[0-9]+$' | head -1
begin; set local role authenticated; set local test.uid = '$1';
with u as ($2 returning 1) select count(*) from u;
rollback;
SQL
}
T5=c0000000-0000-0000-0000-0000000000f5
P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, created_by, assignees, status, phase_id, deliverable_id) values ('$T5','$P1','assigned to DX','$U_PM','{$U_DX}','open','$PH_A','$L_A')" >/dev/null
R=$(as "$U_DX" "update tasks set status='in_progress' where id='$T5'")
eq "sanity: DX may change the status of the task assigned to them (1 row; so the refusals below come from the guard, not RLS)" "$R" 1
for col in milestone_id phase_id; do
  R=$(as "$U_DX" "update tasks set $col='$PH_B' where id='$T5'")
  case "$R" in *"move tasks to another phase"*) ok "guard: unrelated developer cannot set $col";; *) bad "unrelated developer set $col: '$R'";; esac
done
for col in tasklist_id deliverable_id; do
  R=$(as "$U_DX" "update tasks set $col='$L_B' where id='$T5'")
  case "$R" in *"move tasks"*) ok "guard: unrelated developer cannot set $col";; *) bad "unrelated developer set $col: '$R'";; esac
done
for col in milestone_id phase_id; do
  R=$(as "$U_PM" "update tasks set $col='$PH_B' where id='$T1'")
  eq "pm can set $col (1 row)" "$R" 1
done
for col in tasklist_id deliverable_id; do
  R=$(as "$U_PM" "update tasks set $col='$L_B' where id='$T1'")
  eq "pm can set $col (1 row)" "$R" 1
done

# ── move_task still works (it writes the OLD columns; the mirror fills the new ones) ──
P -v ON_ERROR_STOP=1 -c "select move_task('$T1'::uuid, '$L_B'::uuid, null::uuid, null::uuid, null::uuid)" >/dev/null 2>"$S/move.err" && ok "move_task runs" || bad "move_task: $(head -2 "$S/move.err")"
eq "move_task: list, phase and the new columns agree" "$(G "select (tasklist_id='$L_B' and deliverable_id='$L_B' and milestone_id='$PH_B' and phase_id='$PH_B')::text from tasks where id='$T1'")" true

# ── negative tests: the post-apply check must go red on a broken state (each in a rolled-back transaction) ──
neg() {  # neg <label> <breaking sql>
  R=$(P <<SQL | tr '\n' ' '
begin; $2;
$(cat "$CHECK");
rollback;
SQL
)
  case "$R" in *"ALL OK|f"*) ok "post-apply check goes red when: $1";; *) bad "post-apply check stayed green when: $1 -> $R";; esac
}
neg "the mirror trigger is renamed so it sorts after the guard" "alter trigger tasks_a_mirror_work_breakdown on tasks rename to tasks_zz_mirror"
neg "anon may execute the default-fill function" "grant execute on function public.tasks_default_general_tasklist() to anon"
neg "the mirror trigger is disabled" "alter table tasks disable trigger tasks_a_mirror_work_breakdown"
neg "one task has a phase_id different from milestone_id" "alter table tasks disable trigger tasks_a_mirror_work_breakdown; update tasks set phase_id = null where id = (select id from tasks where milestone_id is not null limit 1)"

# ── post-apply check again after all that ──
CHK=$(P -f "$CHECK" | tr '\n' ' ')
case "$CHK" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK after the writes";; *) bad "post-apply check SQL after writes: $CHK";; esac

# ── rollback ──
PRE_ROLL=$(G "select count(*)||'/'||count(milestone_id)||'/'||count(tasklist_id) from tasks")
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err"; then ok "248_down.sql runs"; else bad "248_down: $(head -3 "$S/down.err")"; fi
eq "rollback: new columns gone" "$(G "select count(*) from information_schema.columns where table_schema='public' and table_name='tasks' and column_name in ('phase_id','deliverable_id')")" 0
eq "rollback: mirror trigger gone" "$(G "select count(*) from pg_trigger where tgrelid='tasks'::regclass and tgname='tasks_a_mirror_work_breakdown'")" 0
eq "rollback: default trigger back to (tasklist_id, project_id)" "$(G "select (pg_get_triggerdef(oid) not like '%deliverable_id%')::text from pg_trigger where tgrelid='tasks'::regclass and tgname='tasks_default_general_tasklist'")" true
eq "rollback: guard no longer mentions the new names" "$(G "select (pg_get_functiondef(oid) not like '%phase_id%' and pg_get_functiondef(oid) not like '%deliverable_id%')::text from pg_proc where proname='tasks_guard_update' and pronamespace='public'::regnamespace")" true
eq "rollback: old columns and data intact (rows / phases / lists unchanged)" "$(G "select count(*)||'/'||count(milestone_id)||'/'||count(tasklist_id) from tasks")" "$PRE_ROLL"
eq "rollback: old behaviour (General fill on insert) works" "$(P -c "insert into tasks (project_id, title) values ('$P1','after rollback') returning (tasklist_id is not null)::text")" true
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/248c.err"; then ok "248 applies again after the rollback"; else bad "248 after rollback: $(head -3 "$S/248c.err")"; fi
eq "re-apply after rollback: backfill equal again" "$(G "select count(*) from tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id")" 0
[ $FAIL -eq 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
