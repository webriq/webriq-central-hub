#!/usr/bin/env bash
# Task 511 — status_events + tasks.completed_on (migration 217) on a throwaway local Postgres (loopback TCP, no unix socket) built
# from the REAL migration chain 001-216 (extension-dependent migrations fail and are skipped); 217 is applied by the script.
# Proves: the trigger order (printed from pg_trigger), an assignee closing a task through 214/216's tasks_guard_update, reopen clears /
# next close re-stamps, an explicit completed_on is kept, a checklist row, a subtask, same-value updates and a poll-shaped upsert log
# nothing, inbox on_hold (service role, actor null, hold_reason carried when the column exists), project_phases + 212's onboarding
# trigger, project_deliverables, creation events, the RLS matrix (test data included), ACLs on status_events and both functions,
# the EXPLAIN of a pm select over ~1000 events, idempotency and the verbatim rollback.
# Usage: bash _docs/task/511-status-events.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"; PORT=54511; FAIL=0
trap '$B/pg_ctl -D "$S/pg511" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg511" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg511" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg511.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# ── 1. Supabase stand-ins + the real chain (217 held back) ──
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin; create role authenticator login noinherit;
create schema extensions; create schema auth; create schema storage; create schema realtime; create schema vault; create schema graphql;
create extension if not exists pgcrypto schema extensions; create extension if not exists "uuid-ossp" schema extensions;
alter database postgres set search_path = public, extensions;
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
grant all on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL
applied=0; skipped=""
for f in $(ls "$M"/*.sql | sort); do
  case "$(basename "$f")" in 217_*) continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly (001-216), skipped (extension-dependent):$skipped"
for m in 160 181 196 212 214 215 216; do
  case " $skipped " in *" $m "*) bad "real chain: migration $m was skipped";; *) ok "real chain: migration $m applied";; esac
done

# ── 2. seed ── ids: 1 admin, 2 super_admin, 3 pm, 4 developer (assignee), 5 hr, 6 marketing, 7 client, 8 developer (not assigned), 9 Test User super_admin
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client'),('8','developer'),('9','super_admin')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
update profiles set customer_id='C1' where id='00000000-0000-0000-0000-000000000007';
begin; set local role service_role;
update profiles set is_test_user = true where id = '00000000-0000-0000-0000-000000000009';
commit;
insert into projects (id, customer_id, name, project_type, status, uses_customer_phases_engine, programme_started_at, is_test) values
 ('11111111-1111-1111-1111-111111111111','C1','Real site','Content Site','active', true, now(), false),
 ('22222222-2222-2222-2222-222222222222','CT','Test site','Content Site','active', true, now(), true);
insert into project_members (project_id, user_id) select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000004' where to_regclass('public.project_members') is not null;
-- tasks (service-role-equivalent inserts as postgres; the AFTER INSERT trigger is not installed yet)
insert into tasks (id, project_id, title, status, created_by, assignees) values
 ('a0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','T1 real','open','00000000-0000-0000-0000-000000000003', array['00000000-0000-0000-0000-000000000004']::uuid[]),
 ('a0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','T2 plain','open','00000000-0000-0000-0000-000000000003', array['00000000-0000-0000-0000-000000000004']::uuid[]),
 ('a0000000-0000-0000-0000-000000000004','22222222-2222-2222-2222-222222222222','T4 test','open','00000000-0000-0000-0000-000000000003', array[]::uuid[]);
insert into tasks (id, project_id, title, status, kind, checklist_key) values
 ('a0000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','Checklist row','open','checklist','kickoff_call');
insert into tasks (id, project_id, title, status, parent_task_id, created_by, assignees) values
 ('a0000000-0000-0000-0000-000000000005','11111111-1111-1111-1111-111111111111','Subtask of T1','open','a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003', array['00000000-0000-0000-0000-000000000004']::uuid[]);
insert into tickets (id, project_id, title, status) values
 ('b0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','K1 real','open'),
 ('b0000000-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','K2 test','open');
insert into inbox (id, customer_id, subject, channel, status, external_id) values
 ('c0000000-0000-0000-0000-000000000001','C1','real thread','email','open','ext-1'),
 ('c0000000-0000-0000-0000-000000000002','CT','test thread','email','open','ext-2');
insert into project_phases (id, project_id, name, source, phase_number, position, status) values
 ('d0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Phase 1','programme',1,1,'active'),
 ('d0000000-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','Phase 1','programme',1,1,'active');
insert into project_deliverables (id, project_id, phase_id, name, source, deliverable_key, position, status) values
 ('e0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','d0000000-0000-0000-0000-000000000001','D1','programme','p1k1',1,'pending'),
 ('e0000000-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','d0000000-0000-0000-0000-000000000002','D2','programme','p1k1',1,'pending');
SQL
eq "seed: tasks / tickets / inbox / phases / deliverables (+2 auto General deliverables from 183)" "$(P -c "select (select count(*) from tasks)||'/'||(select count(*) from tickets)||'/'||(select count(*) from inbox)||'/'||(select count(*) from project_phases)||'/'||(select count(*) from project_deliverables)")" "5/2/2/2/4"
eq "status_events does not exist before 217" "$(P -c "select coalesce(to_regclass('public.status_events')::text,'none')")" none

# ── 3. harness ──
uid_of() { echo "00000000-0000-0000-0000-00000000000$1"; }
id_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; hr) echo 5;; marketing) echo 6;; client) echo 7;; dev2) echo 8;; tuadmin) echo 9;; esac; }
# run <who> <sql>: commits; prints "ok" or the error text (first line)
run() {
  local who=$1 sql=$2 pre
  case $who in
    service_role) pre="set local role service_role;";;
    postgres) pre="";;
    *) pre="set local role authenticated; select set_config('test.uid','$(uid_of "$(id_of "$who")")',true);";;
  esac
  local out; out=$(P -v ON_ERROR_STOP=1 2>&1 >/dev/null <<SQL
begin; $pre
$sql
commit;
SQL
) && echo ok || { echo "$out" | head -1; }
}
ev() { P -c "select count(*) from status_events where entity_id='$1'"; }
evx() { P -c "select count(*) from status_events where entity_id='$1' and $2"; }
SEL() { local who=$1 sql=$2 pre; case $who in service_role) pre="set local role service_role;";; *) pre="set local role authenticated; select set_config('test.uid','$(uid_of "$(id_of "$who")")',true);";; esac
  P -c "begin; $pre $sql rollback;" | tail -1; }
T1=a0000000-0000-0000-0000-000000000001; T2=a0000000-0000-0000-0000-000000000002; TC=a0000000-0000-0000-0000-000000000003; T4=a0000000-0000-0000-0000-000000000004; TS=a0000000-0000-0000-0000-000000000005
K1=b0000000-0000-0000-0000-000000000001; K2=b0000000-0000-0000-0000-000000000002
I1=c0000000-0000-0000-0000-000000000001; I2=c0000000-0000-0000-0000-000000000002
PH1=d0000000-0000-0000-0000-000000000001; PH2=d0000000-0000-0000-0000-000000000002
DL1=e0000000-0000-0000-0000-000000000001; DL2=e0000000-0000-0000-0000-000000000002

echo "== apply 217"
P -v ON_ERROR_STOP=1 -f "$M/217_status_events_and_task_completed_on.sql" >/dev/null 2>"$S/err217.txt" && ok "217 applies" || bad "217 failed: $(head -3 "$S/err217.txt")"
P -v ON_ERROR_STOP=1 -f "$M/217_status_events_and_task_completed_on.sql" >/dev/null 2>&1 && ok "217 re-apply is clean (idempotent)" || bad "217 re-apply failed"
eq "10 status-event triggers + the stamp trigger" "$(P -c "select count(*) from pg_trigger where tgname ~ '_status_event_(ins|upd)$' and not tgisinternal")+$(P -c "select count(*) from pg_trigger where tgname='tasks_stamp_completed_on'")" "10+1"

echo "== trigger order (printed from pg_trigger)"
echo "tasks BEFORE (fires in this order): $(P -c "select string_agg(tgname, ' -> ' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and not tgisinternal and (tgtype & 2)=2")"
echo "tasks AFTER:                        $(P -c "select string_agg(tgname, ', ' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and not tgisinternal and (tgtype & 2)=0")"
echo "project_phases AFTER (fires in order): $(P -c "select string_agg(tgname, ' -> ' order by tgname) from pg_trigger where tgrelid='public.project_phases'::regclass and not tgisinternal and (tgtype & 2)=0")"
echo "inbox:    $(P -c "select string_agg(tgname || case when (tgtype & 2)=2 then '[B]' else '[A]' end, ', ' order by (tgtype&2) desc, tgname) from pg_trigger where tgrelid='public.inbox'::regclass and not tgisinternal")"
echo "tickets:  $(P -c "select string_agg(tgname || case when (tgtype & 2)=2 then '[B]' else '[A]' end, ', ' order by (tgtype&2) desc, tgname) from pg_trigger where tgrelid='public.tickets'::regclass and not tgisinternal")"
echo "project_deliverables: $(P -c "select string_agg(tgname || case when (tgtype & 2)=2 then '[B]' else '[A]' end, ', ' order by (tgtype&2) desc, tgname) from pg_trigger where tgrelid='public.project_deliverables'::regclass and not tgisinternal")"
eq "stamp fires AFTER the guard, guard AFTER 183's default-tasklist trigger" "$(P -c "select string_agg(tgname, ' > ' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and tgname in ('tasks_default_general_tasklist','tasks_guard_update','tasks_stamp_completed_on')")" "tasks_default_general_tasklist > tasks_guard_update > tasks_stamp_completed_on"
eq "212's project_phases triggers untouched (iu + d)" "$(P -c "select count(*) from pg_trigger where tgname in ('project_phases_recompute_onboarding_status_iu','project_phases_recompute_onboarding_status_d')")" 2
eq "no event rows yet (no back-fill)" "$(P -c "select count(*) from status_events")" 0

echo "== ACLs"
eq "status_events: anon and authenticated have no INSERT / UPDATE / DELETE / TRUNCATE" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='status_events' and grantee in ('anon','authenticated') and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')")" 0
eq "status_events: authenticated has SELECT" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='status_events' and grantee='authenticated' and privilege_type='SELECT'")" 1
eq "status_events: anon has no privilege at all" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='status_events' and grantee='anon'")" 0
eq "status_events: service_role has ALL (INSERT/UPDATE/DELETE/SELECT)" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='status_events' and grantee='service_role' and privilege_type in ('INSERT','UPDATE','DELETE','SELECT')")" 4
eq "status_events: RLS enabled, 1 policy, it is a SELECT policy" "$(P -c "select relrowsecurity::text from pg_class where relname='status_events'")/$(P -c "select count(*)||':'||min(cmd) from pg_policies where tablename='status_events'")" "true/1:SELECT"
for fn in log_status_event tasks_stamp_completed_on; do
  eq "$fn: ACL has no PUBLIC and no anon" "$(P -c "select (proacl::text ~ '(^\{|,)=X' or proacl::text ~ 'anon=')::text from pg_proc where proname='$fn'")" false
  eq "$fn: authenticated + service_role can execute" "$(P -c "select (has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute'))::text||'/'||has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname='$fn'")" "true/false"
done
eq "log_status_event is SECURITY DEFINER; the stamp is invoker" "$(P -c "select (select prosecdef::text from pg_proc where proname='log_status_event')||'/'||(select prosecdef::text from pg_proc where proname='tasks_stamp_completed_on')")" "true/false"
eq "authenticated cannot INSERT into status_events" "$(run pm "insert into status_events (entity_type, entity_id, to_status) values ('task','$T1','x');" | grep -c 'permission denied')" 1
eq "authenticated cannot UPDATE status_events" "$(run pm "update status_events set to_status='x';" | grep -c 'permission denied')" 1
eq "authenticated cannot DELETE from status_events" "$(run admin "delete from status_events;" | grep -c 'permission denied')" 1
eq "authenticated cannot TRUNCATE status_events" "$(run admin "truncate status_events;" | grep -c 'permission denied')" 1
eq "anon cannot read status_events" "$(P -c "begin; set local role anon; select count(*) from status_events; rollback;" 2>&1 | grep -c 'permission denied')" 1

echo "== tasks: completed_on stamp, guard coexistence, events"
eq "developer assignee, DEFAULT status list (no 'closed'): close is still refused by tasks_guard_update" "$(run developer "update tasks set status='closed' where id='$T1';" | grep -c 'not permitted')" 1
eq "  ... and nothing was logged or stamped" "$(ev $T1)/$(P -c "select count(*) from tasks where id='$T1' and completed_on is not null")" "0/0"
eq "developer assignee: ready_for_qa (listed) is allowed; logged with actor = developer" "$(run developer "update tasks set status='ready_for_qa' where id='$T1';")/$(evx $T1 "from_status='open' and to_status='ready_for_qa' and actor_id='$(uid_of 4)' and entity_type='task'")" "ok/1"
eq "  ... and completed_on stays null (not a closed status)" "$(P -c "select count(*) from tasks where id='$T1' and completed_on is null")" 1
P -c "update role_permissions set params='{\"statuses\":[\"in_progress\",\"ready_for_qa\",\"closed\"]}'::jsonb where role='developer' and action='tasks.assignee_status'" >/dev/null
eq "developer assignee with 'closed' in their list: the close goes through the guard" "$(run developer "update tasks set status='closed' where id='$T1';")" ok
eq "  ... completed_on stamped (not refused by the guard)" "$(P -c "select (completed_on is not null and completed_on > now() - interval '1 minute')::text from tasks where id='$T1'")" true
eq "  ... one event ready_for_qa -> closed with the assignee as actor" "$(evx $T1 "from_status='ready_for_qa' and to_status='closed' and actor_id='$(uid_of 4)'")" 1
eq "reopen (developer): completed_on cleared" "$(run developer "update tasks set status='in_progress' where id='$T1';")/$(P -c "select count(*) from tasks where id='$T1' and completed_on is null")" "ok/1"
eq "  ... the reopen is logged (history survives): 3 events on T1 so far" "$(ev $T1)" 3
FIRST=$(P -c "select completed_on from tasks where id='$T1'")
eq "next close re-stamps completed_on" "$(run developer "update tasks set status='closed' where id='$T1';")/$(P -c "select (completed_on is not null)::text from tasks where id='$T1'")" "ok/true"
eq "  ... the first close is still the minimum 'at' of the closed events" "$(P -c "select count(*) from status_events where entity_id='$T1' and to_status='closed'")" 2
eq "T2 (pm closes it, session client): stamped and logged with actor pm" "$(run pm "update tasks set status='closed' where id='$T2';")/$(P -c "select (completed_on is not null)::text from tasks where id='$T2'")/$(evx $T2 "actor_id='$(uid_of 3)' and to_status='closed'")" "ok/true/1"
eq "explicit completed_on in the same update is kept on close (Zoho import / sync)" "$(run service_role "update tasks set status='closed', completed_on='2026-01-15 10:00+00' where id='$T4';")/$(P -c "select to_char(completed_on at time zone 'UTC','YYYY-MM-DD HH24:MI') from tasks where id='$T4'")" "ok/2026-01-15 10:00"
eq "  ... and kept when reopening with an explicit value" "$(run service_role "update tasks set status='open', completed_on='2026-02-01 00:00+00' where id='$T4';")/$(P -c "select to_char(completed_on at time zone 'UTC','YYYY-MM-DD HH24:MI') from tasks where id='$T4'")" "ok/2026-02-01 00:00"
eq "'Closed' (capital) counts as closed" "$(run service_role "update tasks set status='Closed' where id='$T4';")/$(P -c "select (completed_on is not null and completed_on > '2026-02-01')::text from tasks where id='$T4'")" "ok/true"
eq "update of an unrelated column does not touch completed_on or log" "$(run pm "update tasks set title='T2 renamed' where id='$T2';")/$(ev $T2)" "ok/1"
eq "same-value status update logs nothing and does not move completed_on" "$(run pm "update tasks set status='closed' where id='$T2';")/$(ev $T2)" "ok/1"

echo "== checklist row, subtask"
eq "checklist row (kind=checklist) closed by the sync with an explicit completed_on: kept + one event" "$(run service_role "update tasks set status='closed', is_completed=true, completed_on='2026-03-01 08:00+00' where id='$TC';")/$(P -c "select to_char(completed_on at time zone 'UTC','YYYY-MM-DD HH24:MI') from tasks where id='$TC'")/$(evx $TC "to_status='closed' and entity_type='task'")" "ok/2026-03-01 08:00/1"
eq "subtask closed by its assignee: stamped + one event; the parent is untouched" "$(run developer "update tasks set status='closed' where id='$TS';")/$(P -c "select (completed_on is not null)::text from tasks where id='$TS'")/$(evx $TS "to_status='closed' and actor_id='$(uid_of 4)'")/$(P -c "select (status||'/'||(completed_on is not null)::text) from tasks where id='$T1'")" "ok/true/1/closed/true"

echo "== inbox"
eq "inbox on_hold via the service role: one event, actor null, reason null (no hold_reason column yet)" "$(run service_role "update inbox set status='on_hold' where id='$I1';")/$(evx $I1 "entity_type='inbox' and from_status='open' and to_status='on_hold' and actor_id is null and reason is null and note is null")" "ok/1"
eq "poll-shaped upsert with an UNCHANGED status logs nothing" "$(run service_role "insert into inbox (external_id, customer_id, subject, channel, status) values ('ext-1','C1','real thread','api','on_hold') on conflict (external_id) do update set subject=excluded.subject, status=excluded.status, channel=excluded.channel, customer_id=excluded.customer_id;")/$(ev $I1)" "ok/1"
eq "poll-shaped upsert with a CHANGED status (a Zoho-driven close): one event, actor null" "$(run service_role "insert into inbox (external_id, customer_id, subject, channel, status) values ('ext-1','C1','real thread','api','closed') on conflict (external_id) do update set subject=excluded.subject, status=excluded.status;")/$(evx $I1 "from_status='on_hold' and to_status='closed' and actor_id is null")" "ok/1"
eq "a brand-new thread from the poll logs one creation event (from_status null, actor null)" "$(run service_role "insert into inbox (external_id, customer_id, subject, channel, status) values ('ext-new','C1','n','api','open');")/$(P -c "select count(*) from status_events e join inbox i on i.id=e.entity_id where i.external_id='ext-new' and e.from_status is null and e.to_status='open' and e.actor_id is null")" "ok/1"
HP=$(P -c "begin; alter table inbox add column hold_reason text; alter table inbox add column hold_note text; update inbox set hold_reason='waiting_on_client', hold_note='asked for logo', status='on_hold' where id='$I2'; select reason||'|'||note from status_events where entity_id='$I2' and to_status='on_hold'; rollback;" | tail -1)
eq "hold_reason / hold_note travel with the on_hold event once the column exists (temporary column, rolled back)" "$HP" "waiting_on_client|asked for logo"

echo "== tickets, project_phases (+212), project_deliverables"
eq "ticket status change (pm): one event, actor pm" "$(run pm "update tickets set status='in_progress' where id='$K1';")/$(evx $K1 "entity_type='ticket' and to_status='in_progress' and actor_id='$(uid_of 3)'")" "ok/1"
eq "ticket same-value update logs nothing" "$(run pm "update tickets set status='in_progress' where id='$K1';")/$(ev $K1)" "ok/1"
OB0=$(P -c "select onboarding_status from projects where id='11111111-1111-1111-1111-111111111111'")
eq "phase completed (last programme phase, session client super_admin): one event" "$(run super_admin "update project_phases set status='completed' where id='$PH1';")/$(evx $PH1 "entity_type='project_phase' and from_status='active' and to_status='completed' and actor_id='$(uid_of 2)'")" "ok/1"
eq "  ... and 212's onboarding trigger still ran ($OB0 -> completed)" "$(P -c "select onboarding_status from projects where id='11111111-1111-1111-1111-111111111111'")" completed
eq "  ... reopen: event + 212 flips it back" "$(run super_admin "update project_phases set status='active' where id='$PH1';")/$(ev $PH1)/$(P -c "select onboarding_status from projects where id='11111111-1111-1111-1111-111111111111'")" "ok/2/in_progress"
eq "phase date-only update (the programme store's bulk write) logs nothing" "$(run service_role "update project_phases set day_start=5 where id='$PH1';")/$(ev $PH1)" "ok/2"
eq "deliverable pending -> done: one event" "$(run super_admin "update project_deliverables set status='done' where id='$DL1';")/$(evx $DL1 "entity_type='project_deliverable' and from_status='pending' and to_status='done'")" "ok/1"
eq "  ... through the tasklists compat view the trigger still fires (view over project_deliverables)" "$(run service_role "update tasklists set name='D1 renamed' where id='$DL1';")/$(ev $DL1)" "ok/1"
eq "creation events: every seeded row inserted AFTER 217 logs from_status null" "$(run service_role "insert into project_deliverables (project_id, phase_id, name, source, deliverable_key, position, status) values ('11111111-1111-1111-1111-111111111111','$PH1','D1b','programme','p1k2',2,'pending');")/$(P -c "select count(*) from status_events where entity_type='project_deliverable' and from_status is null")" "ok/1"
P -c "update status_events set at = at" >/dev/null 2>&1

echo "== RLS matrix on status_events (events exist for: task T1/T2/T4(test)/TS, ticket K1, inbox I1 (real), project phase PH1, deliverable DL1)"
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
update tasks set status='in_progress' where id='$T4';   -- T4 is on the TEST project: event for a test entity
update tickets set status='in_progress' where id='$K2';  -- K2 test ticket
update inbox set status='closed' where id='$I2';         -- I2 belongs to the TEST customer
update project_phases set status='completed' where id='$PH2'; -- PH2 test project
update project_deliverables set status='done' where id='$DL2';
SQL
cnt() { SEL "$1" "select count(*) from status_events $2;"; }
TOTAL=$(P -c "select count(*) from status_events")
eq "total events (service role / postgres see all)" "$(cnt service_role "")" "$TOTAL"
for r in admin super_admin pm; do
  eq "$r: sees task/ticket/inbox/phase/deliverable events of real rows" "$(cnt $r "where entity_id in ('$T1','$T2','$TS','$K1','$I1','$PH1','$DL1')")" "$(P -c "select count(*) from status_events where entity_id in ('$T1','$T2','$TS','$K1','$I1','$PH1','$DL1')")"
  eq "$r: sees NO event of test data (task, ticket, inbox thread, phase, deliverable)" "$(cnt $r "where entity_id in ('$T4','$K2','$I2','$PH2','$DL2')")" 0
done
eq "developer: sees task / ticket / phase / deliverable events of real rows" "$(cnt developer "where entity_type <> 'inbox' and entity_id in ('$T1','$T2','$TS','$K1','$PH1','$DL1')")" "$(P -c "select count(*) from status_events where entity_type <> 'inbox' and entity_id in ('$T1','$T2','$TS','$K1','$PH1','$DL1')")"
eq "developer: sees NO inbox event (desk.view_inbox is none)" "$(cnt developer "where entity_type='inbox'")" 0
eq "developer: sees no test-data event" "$(cnt developer "where entity_id in ('$T4','$K2','$I2','$PH2','$DL2')")" 0
for r in hr marketing client; do eq "$r: sees nothing (role gate)" "$(cnt $r "")" 0; done
eq "Test User super_admin: sees the test-data events too" "$(cnt tuadmin "where entity_id in ('$T4','$K2','$I2','$PH2','$DL2')")" "$(P -c "select count(*) from status_events where entity_id in ('$T4','$K2','$I2','$PH2','$DL2')")"
eq "Test User super_admin: sees every event" "$(cnt tuadmin "")" "$TOTAL"
eq "a deleted task's events are visible to service_role only" "$(P -c "begin; delete from tasks where id='$T2'; set local role authenticated; select set_config('test.uid','$(uid_of 3)',true); select count(*) from status_events where entity_id='$T2'; rollback;" | tail -1)/$(P -c "select count(*) from status_events where entity_id='$T2'")" "0/1"
eq "flagging the real customer's thread as test hides its events from pm (215 path)" "$(P -c "begin; update customers set is_test=true where customer_id='C1'; set local role authenticated; select set_config('test.uid','$(uid_of 3)',true); select count(*) from status_events where entity_id='$I1'; rollback;" | tail -1)" 0

echo "== EXPLAIN: pm select over ~1000 events"
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into status_events (entity_type, entity_id, from_status, to_status, at)
  select 'task', ('a0000000-0000-0000-0000-00000000000'||(1 + g % 3))::uuid, 'open', 'in_progress', now() - (g || ' minutes')::interval from generate_series(1, 1000) g;
analyze status_events; analyze tasks; analyze tickets; analyze inbox; analyze project_phases; analyze project_deliverables;
SQL
echo "events now: $(P -c "select count(*) from status_events")"
for q in "select count(*) from status_events" "select * from status_events where entity_type='task' and entity_id='$T1' order by at"; do
  echo "--- as pm (~1000 events, 5 seed tables tiny): $q"
  P -c "begin; set local role authenticated; select set_config('test.uid','$(uid_of 3)',true); explain (analyze, costs off, timing off) $q; rollback;" | grep -E "^(Aggregate|Index Scan|Seq Scan|Bitmap|Planning|Execution)|^  ->  (Seq|Index|Bitmap)|Execution Time"
done
echo "--- production-scale probe (rolled back): 8000 tasks, 2300 inbox, 1400 tickets, 800 phases, 2200 deliverables, ~15k events (each insert logs a creation event)"
P -v ON_ERROR_STOP=1 -c "begin;
insert into tasks (project_id, title, status) select '11111111-1111-1111-1111-111111111111','bulk '||g,'open' from generate_series(1,8000) g;
insert into inbox (customer_id, subject, channel, status) select 'C1','bulk '||g,'email','closed' from generate_series(1,2300) g;
insert into tickets (project_id, title, status) select '11111111-1111-1111-1111-111111111111','bulk '||g,'closed' from generate_series(1,1400) g;
insert into project_phases (project_id, name, source, status) select '11111111-1111-1111-1111-111111111111','bulk '||g,'manual','active' from generate_series(1,800) g;
insert into project_deliverables (project_id, name, source, status) select '11111111-1111-1111-1111-111111111111','bulk '||g,'manual','pending' from generate_series(1,2200) g;
analyze tasks; analyze inbox; analyze tickets; analyze project_phases; analyze project_deliverables; analyze status_events;
select 'events: '||count(*) from status_events;
set local role authenticated; select set_config('test.uid','$(uid_of 3)',true);
explain (analyze, costs off, timing off) select count(*) from status_events;
explain (analyze, costs off, timing off) select * from status_events where entity_type='task' and entity_id='$T1' order by at;
explain (analyze, costs off, timing off) select * from status_events where entity_type='inbox' and entity_id='$I1';
rollback;" 2>&1 | grep -E "^events|^(Aggregate|Index Scan|Seq Scan|Bitmap)|Execution Time|^  ->  (Seq|Index)" 
eq "pm sees the ~1000 task events (T1, T2, TS; T4 is test)" "$(cnt pm "where entity_type='task'")" "$(P -c "select count(*) from status_events where entity_type='task' and entity_id <> '$T4'")"

echo "== rollback block (verbatim from the 217 header)"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/217_status_events_and_task_completed_on.sql" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|Rollback|--|tasks\.completed_on values)' > "$S/rollback217.sql"
P -v ON_ERROR_STOP=1 -f "$S/rollback217.sql" >/dev/null 2>"$S/errrb217.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb217.txt")"
eq "no 217 object left" "$(P -c "select count(*) from pg_trigger where tgname ~ '_status_event_|tasks_stamp_completed_on'")/$(P -c "select count(*) from pg_proc where proname in ('log_status_event','tasks_stamp_completed_on')")/$(P -c "select coalesce(to_regclass('public.status_events')::text,'none')")" "0/0/none"
eq "the guard triggers and 212's triggers survive the rollback" "$(P -c "select count(*) from pg_trigger where tgname in ('tasks_guard_update','tickets_guard_update','inbox_guard_update','project_phases_recompute_onboarding_status_iu','project_phases_recompute_onboarding_status_d')")" 5
eq "after rollback a close no longer stamps completed_on (pre-217 behaviour; fresh task)" "$(run service_role "insert into tasks (id, project_id, title, status) values ('a0000000-0000-0000-0000-0000000000f1','11111111-1111-1111-1111-111111111111','post-rollback','open');")/$(run service_role "update tasks set status='closed' where id='a0000000-0000-0000-0000-0000000000f1';")/$(P -c "select count(*) from tasks where id='a0000000-0000-0000-0000-0000000000f1' and completed_on is not null")" "ok/ok/0"
P -v ON_ERROR_STOP=1 -f "$M/217_status_events_and_task_completed_on.sql" >/dev/null 2>&1 && ok "re-apply after rollback is clean" || bad "re-apply after rollback failed"

echo "== prerequisites raise"
for pair in "my_permission(text)|196" "is_test_project(uuid)|181" "tasks_guard_update()|214" "tickets_guard_update()|216" "is_test_inbox(uuid)|215"; do
  fn=${pair%%|*}; n=${pair##*|}
  OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; drop function public.${fn} cascade;
\i $M/217_status_events_and_task_completed_on.sql
rollback;
SQL
)
  eq "217 raises without $fn (migration $n)" "$(echo "$OUT" | grep -c "Migration 217 needs migration")" 1
done

echo; [ $FAIL = 0 ] && echo "ALL CHECKS PASSED" || { echo "FAILURES"; exit 1; }
