#!/usr/bin/env bash
# Task 512 — baseline_due_date + deadline_changes + decision RPCs (migration 219) on a throwaway local Postgres (loopback TCP, no unix
# socket) built from the REAL migration chain 001-218 (extension-dependent migrations fail and are skipped); 219 is applied by the script.
# Proves: back-fill (programme phases untouched, no log rows), set-once baseline (revert, first date, clear / re-set), plain updates log
# with reason null, set_due_date with p_require_reason TRUE and FALSE (reason + date in ONE row, no settings leak, programme refused,
# assignee without tasks.edit refused), correct_baseline, decide_deadline_change (permission, own project even when not the recorder,
# own change, final, pairing, not decidable, test data, no-project = admin only, permission flip), add_deadline_reason, the RLS matrix,
# no write path for authenticated, the guard trigger, ACLs on every function, trigger order (printed from pg_trigger), coexistence with
# 211/214/216 guards, 217 status events and 212's phase triggers, EXPLAIN, idempotency, verbatim rollback, prerequisite raises.
# SKIP218=1 runs the chain without 218 (219 must not depend on it).
# Usage: bash _docs/task/512-deadline-changes.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="${MIGDIR:-$D/supabase/migrations}"; PORT=54512; FAIL=0
MIG="$M/219_baseline_due_date_and_deadline_changes.sql"
trap '$B/pg_ctl -D "$S/pg512" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg512" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg512" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg512.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
has() { echo "$1" | grep -c "$2"; }

# ── 1. Supabase stand-ins + the real chain (219 held back) ──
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
  case "$(basename "$f")" in 219_*) continue;; 218_*) [ -n "${SKIP218:-}" ] && continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly (001-218, or 001-217 with SKIP218=1), skipped (extension-dependent):$skipped"
for m in 074 160 181 196 212 214 216 217; do
  case " $skipped " in *" $m "*) bad "real chain: migration $m was skipped";; *) ok "real chain: migration $m applied";; esac
done

# ── 2. seed ── ids: 1 admin, 2 super_admin, 3 pm (OWNER of the real project), 4 developer (assignee), 5 hr, 6 marketing, 7 client,
#    8 developer (not assigned), 9 Test User super_admin, a pm (records changes), b pm (decides them)
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9','a','b']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client'),('8','developer'),('9','super_admin'),('a','pm'),('b','pm')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
update profiles set customer_id='C1' where id='00000000-0000-0000-0000-000000000007';
begin; set local role service_role;
update profiles set is_test_user = true where id = '00000000-0000-0000-0000-000000000009';
commit;
insert into projects (id, customer_id, name, project_type, status, uses_customer_phases_engine, programme_started_at, is_test) values
 ('11111111-1111-1111-1111-111111111111','C1','Real site','Content Site','active', true, now(), false),
 ('22222222-2222-2222-2222-222222222222','CT','Test site','Content Site','active', true, now(), true);
insert into project_members (project_id, user_id, is_owner) values
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000004', false),
 ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000003', true);
-- tasks with due dates BEFORE 219 (back-fill).
insert into tasks (id, project_id, title, status, created_by, assignees, due_date) values
 ('a0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','T1 real','open','00000000-0000-0000-0000-000000000003', array['00000000-0000-0000-0000-000000000004']::uuid[], '2027-01-15'),
 ('a0000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','T2 pm flows','open','00000000-0000-0000-0000-000000000003', array[]::uuid[], '2027-01-20'),
 ('a0000000-0000-0000-0000-000000000004','22222222-2222-2222-2222-222222222222','T4 test','open','00000000-0000-0000-0000-000000000003', array[]::uuid[], '2027-01-10'),
 ('a0000000-0000-0000-0000-000000000006','11111111-1111-1111-1111-111111111111','T6 late baseline','open',null, array[]::uuid[], '2026-01-01'),
 ('a0000000-0000-0000-0000-000000000007','11111111-1111-1111-1111-111111111111','T7','open',null, array[]::uuid[], '2027-06-01'),
 ('a0000000-0000-0000-0000-000000000008','11111111-1111-1111-1111-111111111111','T8','open',null, array[]::uuid[], '2027-06-01'),
 ('a0000000-0000-0000-0000-000000000009','11111111-1111-1111-1111-111111111111','T9','open',null, array[]::uuid[], '2027-06-01'),
 ('a0000000-0000-0000-0000-000000000010','11111111-1111-1111-1111-111111111111','T10','open',null, array[]::uuid[], '2027-06-01'),
 ('a0000000-0000-0000-0000-000000000012','11111111-1111-1111-1111-111111111111','T12 flag false','open',null, array[]::uuid[], '2027-07-01'),
 ('a0000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','T13 leak + coexistence','open',null, array[]::uuid[], '2027-07-01');
insert into tasks (id, project_id, title, status, created_by, assignees) values
 ('a0000000-0000-0000-0000-000000000014','11111111-1111-1111-1111-111111111111','T14 no date yet','open',null, array[]::uuid[]);
insert into tickets (id, project_id, title, status, due_date) values
 ('b0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','K1 real','open','2027-02-01'),
 ('b0000000-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','K2 test','open','2027-02-01'),
 ('b0000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','K3 set_due_date','open','2027-07-01');
insert into project_phases (id, project_id, name, source, phase_number, position, status, due_date) values
 ('d0000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','Phase 1','programme',1,1,'active','2027-03-01'),
 ('d0000000-0000-0000-0000-000000000002','22222222-2222-2222-2222-222222222222','Phase 1','programme',1,1,'active','2027-03-01');
insert into project_phases (id, project_id, name, source, position, status, due_date) values
 ('d0000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','Manual A','manual',11,'active','2027-04-01'),
 ('d0000000-0000-0000-0000-000000000012','11111111-1111-1111-1111-111111111111','Manual B','manual',12,'active','2027-05-01'),
 ('d0000000-0000-0000-0000-000000000013','22222222-2222-2222-2222-222222222222','Manual test','manual',13,'active','2027-05-01');
SQL
eq "seed: tasks with a due date / tickets / dated non-programme phases / programme phases with a date" "$(P -c "select (select count(*) from tasks where due_date is not null)||'/'||(select count(*) from tickets where due_date is not null)||'/'||(select count(*) from project_phases where due_date is not null and source<>'programme')||'/'||(select count(*) from project_phases where due_date is not null and source='programme')")" "10/3/3/2"
eq "baseline_due_date does not exist before 219" "$(P -c "select count(*) from information_schema.columns where table_name in ('tasks','tickets','project_phases') and column_name='baseline_due_date'")" 0
eq "deadline_changes does not exist before 219" "$(P -c "select coalesce(to_regclass('public.deadline_changes')::text,'none')")" none

# ── 3. harness ──
uid_of() { echo "00000000-0000-0000-0000-00000000000$1"; }
id_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; hr) echo 5;; marketing) echo 6;; client) echo 7;; dev2) echo 8;; tuadmin) echo 9;; pma) echo a;; pmb) echo b;; esac; }
run() {  # run <who> <sql>: commits; prints "ok" or the first error line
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
SEL() { local who=$1 sql=$2 pre; case $who in service_role) pre="set local role service_role;";; anon) pre="set local role anon;";; *) pre="set local role authenticated; select set_config('test.uid','$(uid_of "$(id_of "$who")")',true);";; esac
  P -c "begin; $pre $sql rollback;" 2>&1 | tail -1; }
dc()  { P -c "select count(*) from deadline_changes where entity_id='$1'"; }
dcx() { P -c "select count(*) from deadline_changes where entity_id='$1' and $2"; }
did() { P -c "select id from deadline_changes where entity_id='$1' and $2 order by id desc limit 1"; }
col() { P -c "select $2 from $1"; }
T1=a0000000-0000-0000-0000-000000000001; T2=a0000000-0000-0000-0000-000000000002; T4=a0000000-0000-0000-0000-000000000004; T6=a0000000-0000-0000-0000-000000000006
T7=a0000000-0000-0000-0000-000000000007; T8=a0000000-0000-0000-0000-000000000008; T9=a0000000-0000-0000-0000-000000000009; T10=a0000000-0000-0000-0000-000000000010
T12=a0000000-0000-0000-0000-000000000012; T13=a0000000-0000-0000-0000-000000000013; T14=a0000000-0000-0000-0000-000000000014
K1=b0000000-0000-0000-0000-000000000001; K2=b0000000-0000-0000-0000-000000000002; K3=b0000000-0000-0000-0000-000000000003
PH1=d0000000-0000-0000-0000-000000000001; PMA=d0000000-0000-0000-0000-000000000011; PMB=d0000000-0000-0000-0000-000000000012; PMT=d0000000-0000-0000-0000-000000000013
PRJ=11111111-1111-1111-1111-111111111111

echo "== apply 219"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/err219.txt" && ok "219 applies" || bad "219 failed: $(head -3 "$S/err219.txt")"
eq "back-fill: dated tasks / tickets / non-programme phases all have baseline = due_date" "$(P -c "select (select count(*) from tasks where due_date is not null and baseline_due_date is not distinct from due_date)||'/'||(select count(*) from tickets where due_date is not null and baseline_due_date is not distinct from due_date)||'/'||(select count(*) from project_phases where source<>'programme' and due_date is not null and baseline_due_date is not distinct from due_date)")" "10/3/3"
eq "back-fill: programme phases untouched (0 with a baseline), undated task has none" "$(P -c "select (select count(*) from project_phases where source='programme' and baseline_due_date is not null)||'/'||(select count(*) from tasks where due_date is null and baseline_due_date is not null)")" "0/0"
eq "back-fill wrote no deadline_changes rows" "$(P -c "select count(*) from deadline_changes")" 0
eq "role_permissions seeded: 5 rows (pm all, the rest none)" "$(P -c "select count(*)||':'||string_agg(role||'='||scope, ',' order by role) from role_permissions where action='performance.approve_exception'")" "5:client=none,developer=none,hr=none,marketing=none,pm=all"

echo "== trigger order (printed from pg_trigger)"
trg() { P -c "select string_agg(tgname, ' -> ' order by tgname) from pg_trigger where tgrelid='public.$1'::regclass and not tgisinternal and (tgtype & 2)=$2"; }
echo "tasks BEFORE (fires in this order): $(trg tasks 2)"
echo "tasks AFTER (fires in this order):  $(trg tasks 0)"
echo "tickets BEFORE:                     $(trg tickets 2)"
echo "tickets AFTER:                      $(trg tickets 0)"
echo "project_phases BEFORE:              $(trg project_phases 2)"
echo "project_phases AFTER:               $(trg project_phases 0)"
echo "deadline_changes BEFORE:            $(trg deadline_changes 2)"
eq "tasks: 183 default-tasklist > guard > 512 baseline > 217 stamp (baseline fires AFTER the guard)" "$(P -c "select string_agg(tgname, ' > ' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and tgname in ('tasks_default_general_tasklist','tasks_guard_update','tasks_set_baseline_due_date','tasks_stamp_completed_on')")" "tasks_default_general_tasklist > tasks_guard_update > tasks_set_baseline_due_date > tasks_stamp_completed_on"
eq "tickets: guard fires before the baseline trigger" "$(P -c "select string_agg(tgname, ' > ' order by tgname) from pg_trigger where tgrelid='public.tickets'::regclass and tgname in ('tickets_guard_update','tickets_set_baseline_due_date')")" "tickets_guard_update > tickets_set_baseline_due_date"
eq "6 new triggers (3 baseline + 3 log) + the deadline_changes guard" "$(P -c "select count(*) from pg_trigger where tgname ~ '_(set_baseline_due_date|deadline_log)$' and not tgisinternal")+$(P -c "select count(*) from pg_trigger where tgname='deadline_changes_guard_update'")" "6+1"
eq "212's project_phases triggers and 217's status-event triggers still there" "$(P -c "select count(*) from pg_trigger where tgname in ('project_phases_recompute_onboarding_status_iu','project_phases_recompute_onboarding_status_d','project_phases_status_event_upd','tasks_status_event_upd')")" 4

echo "== set-once baseline + plain updates (service role: Zoho imports / polls / old routes)"
eq "plain due_date change on T1 (01-15 -> 01-18): baseline stays 01-15" "$(run service_role "update tasks set due_date='2027-01-18' where id='$T1';")/$(col "tasks where id='$T1'" "baseline_due_date||'|'||due_date")" "ok/2027-01-15|2027-01-18"
eq "  ... one deadline_changes row: old 01-15, new 01-18, reason null (= unexplained), recorded_by null, reason_set_at null, no decision" "$(dcx $T1 "entity_type='task' and old_date='2027-01-15' and new_date='2027-01-18' and reason is null and recorded_by is null and reason_set_at is null and decision is null")" 1
eq "same-value due_date update logs nothing" "$(run service_role "update tasks set due_date='2027-01-18' where id='$T1';")/$(dc $T1)" "ok/1"
eq "direct update of baseline_due_date is reverted (set once); no log row" "$(run service_role "update tasks set baseline_due_date='2030-01-01' where id='$T1';")/$(col "tasks where id='$T1'" "baseline_due_date")/$(dc $T1)" "ok/2027-01-15/1"
eq "due_date and baseline in one update: the date moves + is logged, the baseline is reverted" "$(run service_role "update tasks set due_date='2027-01-19', baseline_due_date='2031-01-01' where id='$T1';")/$(col "tasks where id='$T1'" "baseline_due_date||'|'||due_date")/$(dc $T1)" "ok/2027-01-15|2027-01-19/2"
eq "a pm's session client doing the same plain update (no RPC): also logged, recorded_by = the pm" "$(run pm "update tasks set due_date='2027-01-21' where id='$T4';")/$(dcx $T4 "recorded_by='$(uid_of 3)'")" "ok/0"
eq "  ... (T4 is test data: the pm's session cannot see it, so 0 rows updated and nothing logged)" "$(col "tasks where id='$T4'" "due_date")/$(dc $T4)" "2027-01-10/0"
eq "pm plain update on a real task (T7, session client): logged with recorded_by = pm, reason null" "$(run pm "update tasks set due_date='2027-06-02' where id='$T7';")/$(dcx $T7 "recorded_by='$(uid_of 3)' and reason is null and old_date='2027-06-01' and new_date='2027-06-02'")" "ok/1"
eq "new task inserted WITH a date: baseline = date, no log row" "$(run service_role "insert into tasks (id, project_id, title, status, due_date) values ('a0000000-0000-0000-0000-0000000000f1','$PRJ','new dated','open','2027-09-01');")/$(col "tasks where id='a0000000-0000-0000-0000-0000000000f1'" "baseline_due_date")/$(dc a0000000-0000-0000-0000-0000000000f1)" "ok/2027-09-01/0"
eq "undated task gets its FIRST date: baseline filled, no log row (a first date is not a change)" "$(run service_role "update tasks set due_date='2027-08-01' where id='$T14';")/$(col "tasks where id='$T14'" "baseline_due_date")/$(dc $T14)" "ok/2027-08-01/0"
eq "  ... clearing it logs new_date null; the baseline stays" "$(run service_role "update tasks set due_date=null where id='$T14';")/$(dcx $T14 "old_date='2027-08-01' and new_date is null")/$(col "tasks where id='$T14'" "baseline_due_date")" "ok/1/2027-08-01"
eq "  ... re-setting a cleared date IS logged (old_date null, new_date set); the baseline stays" "$(run service_role "update tasks set due_date='2027-09-09' where id='$T14';")/$(dc $T14)/$(dcx $T14 "old_date is null and new_date='2027-09-09'")/$(col "tasks where id='$T14'" "baseline_due_date")" "ok/2/1/2027-08-01"
eq "  ... a first-ever date (T14 earlier: no date, no baseline) logged 0 rows, clear + re-set logged 2 in total" "$(dcx $T14 "old_date is null and new_date='2027-08-01'")/$(dc $T14)" "0/2"
eq "ticket plain change: logged as 'ticket', baseline kept" "$(run service_role "update tickets set due_date='2027-02-05' where id='$K1';")/$(dcx $K1 "entity_type='ticket' and old_date='2027-02-01' and new_date='2027-02-05'")/$(col "tickets where id='$K1'" "baseline_due_date")" "ok/1/2027-02-01"
eq "non-programme phase plain change: logged as 'project_phase', baseline kept" "$(run service_role "update project_phases set due_date='2027-04-09' where id='$PMA';")/$(dcx $PMA "entity_type='project_phase' and old_date='2027-04-01' and new_date='2027-04-09'")/$(col "project_phases where id='$PMA'" "baseline_due_date")" "ok/1/2027-04-01"
eq "milestones view write (phase compat view) lands in project_phases and is logged" "$(run service_role "update milestones set due_date='2027-04-20' where id='$PMA';")/$(dcx $PMA "new_date='2027-04-20'")/$(col "project_phases where id='$PMA'" "baseline_due_date")" "ok/1/2027-04-01"
eq "PROGRAMME phase date change: not logged, no baseline (task 532 owns it)" "$(run service_role "update project_phases set due_date='2027-03-15' where id='$PH1';")/$(dc $PH1)/$(col "project_phases where id='$PH1'" "coalesce(baseline_due_date::text,'null')")" "ok/0/null"
eq "new non-programme phase inserted with a date: baseline set" "$(run service_role "insert into project_phases (id, project_id, name, source, position, status, due_date) values ('d0000000-0000-0000-0000-0000000000f2','$PRJ','Manual new','manual',20,'active','2027-10-01');")/$(col "project_phases where id='d0000000-0000-0000-0000-0000000000f2'" "baseline_due_date")" "ok/2027-10-01"
eq "settings do not exist outside set_due_date (no stale app.date_change_* in a fresh session)" "$(P -c "select coalesce(current_setting('app.date_change_reason', true),'')||coalesce(current_setting('app.baseline_correction', true),'')")" ""

echo "== set_due_date, p_require_reason = TRUE (default), as pm (session client, RLS + guards apply)"
eq "later date on a baselined task, no reason: date_change_required" "$(has "$(run pm "select set_due_date('task','$T2','2027-01-25');")" "date_change_required")" 1
eq "  ... nothing changed, nothing logged" "$(col "tasks where id='$T2'" "due_date")/$(dc $T2)" "2027-01-20/0"
eq "EARLIER date, no reason: allowed, logged with reason null" "$(run pm "select set_due_date('task','$T2','2027-01-10');")/$(dcx $T2 "old_date='2027-01-20' and new_date='2027-01-10' and reason is null and recorded_by='$(uid_of 3)'")/$(col "tasks where id='$T2'" "baseline_due_date")" "ok/1/2027-01-20"
eq "later than the CURRENT date (01-10 -> 01-12), no reason: required" "$(has "$(run pm "select set_due_date('task','$T2','2027-01-12');")" "date_change_required")" 1
eq "later with client_delay + note + linked task: ONE row carries date and reason, reason_set_at set" "$(run pm "select set_due_date('task','$T2','2027-01-25','client_delay','waiting on logo','$T1');")/$(dcx $T2 "old_date='2027-01-10' and new_date='2027-01-25' and reason='client_delay' and note='waiting on logo' and linked_task_id='$T1' and reason_set_at is not null and recorded_by='$(uid_of 3)' and decision is null")" "ok/1"
eq "cleared date, no reason: required" "$(has "$(run pm "select set_due_date('task','$T2',null);")" "date_change_required")" 1
eq "cleared date with 'internal': saved, row new_date null reason internal" "$(run pm "select set_due_date('task','$T2',null,'internal');")/$(dcx $T2 "new_date is null and reason='internal'")" "ok/1"
eq "same value (null -> null): changed=false, no row" "$(run pm "select set_due_date('task','$T2',null);")/$(dc $T2)" "ok/3"
eq "null -> first date again: saved, no row (old is null), baseline unchanged" "$(run pm "select set_due_date('task','$T2','2027-02-01');")/$(dc $T2)/$(col "tasks where id='$T2'" "baseline_due_date")" "ok/4/2027-01-20"
eq "reason does not leak: set_due_date then a plain update in the SAME transaction -> second row has reason null" "$(run pm "select set_due_date('task','$T13','2027-07-05','scope_change','first'); update tasks set due_date='2027-07-06' where id='$T13';")/$(dcx $T13 "reason='scope_change' and note='first'")/$(dcx $T13 "reason is null and note is null and new_date='2027-07-06'")" "ok/1/1"
eq "invalid reason refused" "$(has "$(run pm "select set_due_date('task','$T12','2027-07-09','bogus');")" "invalid_reason")" 1
eq "baseline_correction is not an inline reason" "$(has "$(run pm "select set_due_date('task','$T12','2027-07-09','baseline_correction');")" "invalid_reason")" 1
eq "unknown entity type refused" "$(has "$(run pm "select set_due_date('inbox','$T12','2027-07-09');")" "invalid_entity_type")" 1
eq "unknown id: entity_not_found" "$(has "$(run pm "select set_due_date('task','a0000000-0000-0000-0000-0000000000aa','2027-07-09');")" "entity_not_found")" 1
R=$(run pm "select set_due_date('project_phase','$PH1','2027-03-20');"); echo "  (pm on a programme phase says: $R)"
eq "programme phase: refused for a pm (cannot see it) and programme_dates_use_kickoff for an admin" "$([ "$R" != ok ] && echo refused)/$(has "$(run admin "select set_due_date('project_phase','$PH1','2027-03-20');")" "programme_dates_use_kickoff")" "refused/1"
eq "non-programme phase, earlier date, pm: saved + logged" "$(run pm "select set_due_date('project_phase','$PMB','2027-04-28');")/$(dcx $PMB "entity_type='project_phase' and new_date='2027-04-28'")" "ok/1"
eq "ticket, later date with 'internal': saved + logged as ticket" "$(run pm "select set_due_date('ticket','$K3','2027-07-09','internal');")/$(dcx $K3 "entity_type='ticket' and reason='internal'")" "ok/1"
eq "ticket, later date, no reason: required" "$(has "$(run pm "select set_due_date('ticket','$K3','2027-07-20');")" "date_change_required")" 1
R=$(run developer "select set_due_date('task','$T1','2027-01-10');"); echo "  (developer assignee without tasks.edit says: $R)"
eq "developer assignee without tasks.edit: refused by tasks_guard_update; date unchanged" "$([ "$R" != ok ] && echo refused)/$(col "tasks where id='$T1'" "due_date")" "refused/2027-01-19"
eq "developer direct plain due_date update (no RPC): still refused by the guard" "$([ "$(run developer "update tasks set due_date='2027-01-30' where id='$T1';")" != ok ] && echo refused)/$(col "tasks where id='$T1'" "due_date")" "refused/2027-01-19"
R=$(run client "select set_due_date('task','$T1','2027-01-30');"); eq "client: cannot see the task, so the RPC finds nothing" "$([ "$R" != ok ] && echo refused)/$(col "tasks where id='$T1'" "due_date")" "refused/2027-01-19"

echo "== set_due_date, p_require_reason = FALSE (capture-only phase)"
eq "later date, no reason: saved, logged with reason null" "$(run pm "select set_due_date('task','$T12','2027-07-10',null,null,null,false);")/$(dcx $T12 "old_date='2027-07-01' and new_date='2027-07-10' and reason is null and reason_set_at is null")" "ok/1"
eq "cleared date, no reason: saved, logged with reason null" "$(run pm "select set_due_date('task','$T12',null,null,null,null,false);")/$(dcx $T12 "new_date is null and reason is null")" "ok/1"
eq "with a reason it is captured in the same row" "$(run pm "select set_due_date('task','$T12','2027-07-12','client_delay','late asset',null,false);")/$(dc $T12)/$(dcx $T12 "old_date is null and new_date='2027-07-12' and reason='client_delay'")" "ok/3/1"
eq "  ... (re-set after the clear is logged with old_date null; baseline untouched)" "$(col "tasks where id='$T12'" "baseline_due_date")" 2027-07-01
eq "T13: a later date with p_require_reason false and a reason on a baselined row" "$(run pm "select set_due_date('task','$T13','2027-07-30','internal','x',null,false);")/$(dcx $T13 "reason='internal'")" "ok/1"

echo "== correct_baseline"
eq "pm corrects T2's baseline 01-20 -> 01-22 with a note: baseline moves, due_date untouched" "$(run pm "select correct_baseline('task','$T2','2027-01-22','imported wrong date');")/$(col "tasks where id='$T2'" "baseline_due_date||'|'||due_date")" "ok/2027-01-22|2027-02-01"
eq "  ... logged: baseline_correction, old 01-20, new 01-22, note, reason_set_at, recorded_by pm" "$(dcx $T2 "reason='baseline_correction' and old_date='2027-01-20' and new_date='2027-01-22' and note='imported wrong date' and reason_set_at is not null and recorded_by='$(uid_of 3)'")" 1
eq "plain baseline update afterwards is reverted (the flag did not leak)" "$(run pm "update tasks set baseline_due_date='2030-01-01' where id='$T2';")/$(col "tasks where id='$T2'" "baseline_due_date")" "ok/2027-01-22"
eq "correct_baseline then a plain baseline update in the SAME transaction: the second is reverted" "$(run pm "select correct_baseline('task','$T7','2027-06-03','typo'); update tasks set baseline_due_date='2031-01-01' where id='$T7';")/$(col "tasks where id='$T7'" "baseline_due_date")" "ok/2027-06-03"
eq "developer refused (not_permitted)" "$(has "$(run developer "select correct_baseline('task','$T2','2027-01-23','x');")" "not_permitted")" 1
eq "client / hr / marketing refused" "$(for r in client hr marketing; do has "$(run $r "select correct_baseline('task','$T2','2027-01-23','x');")" "not_permitted"; done | tr -d '\n')" "111"
eq "note required" "$(has "$(run pm "select correct_baseline('task','$T2','2027-01-23','   ');")" "note_required")" 1
eq "date required" "$(has "$(run pm "select correct_baseline('task','$T2',null,'x');")" "date_required")" 1
eq "programme phase refused" "$(has "$(run pm "select correct_baseline('project_phase','$PH1','2027-03-20','x');")" "programme_dates_use_kickoff")" 1
eq "test-data task: a pm cannot correct it (entity_not_found)" "$(has "$(run pm "select correct_baseline('task','$T4','2027-01-23','x');")" "entity_not_found")" 1
eq "  ... the Test User super_admin can" "$(run tuadmin "select correct_baseline('task','$T4','2027-01-12','test fix');")/$(col "tasks where id='$T4'" "baseline_due_date")" "ok/2027-01-12"
eq "ticket and phase corrections work too" "$(run admin "select correct_baseline('ticket','$K1','2027-02-02','x'); select correct_baseline('project_phase','$PMA','2027-04-02','x');")/$(col "tickets where id='$K1'" "baseline_due_date")/$(col "project_phases where id='$PMA'" "baseline_due_date")" "ok/2027-02-02/2027-04-02"

echo "== decide_deadline_change (project owner: pm id 3; recorders: pma / admin; deciders: pmb, admin)"
# rows: DA excusable (client_delay in time, by pma), DB internal (by admin), DC client_delay LATE (T6 baseline 2026-01-01, by pma), DD no reason (service), DF scope_change in time (by admin)
run pma   "select set_due_date('task','$T7','2027-06-10','client_delay','logo');" >/dev/null
run admin "select set_due_date('task','$T8','2027-06-10','internal');" >/dev/null
run pma   "select set_due_date('task','$T6','2026-02-01','client_delay','late');" >/dev/null
run service_role "update tasks set due_date='2027-06-15' where id='$T10';" >/dev/null
run admin "select set_due_date('task','$T9','2027-06-12','scope_change','more pages');" >/dev/null
DA=$(did $T7 "reason='client_delay'"); DB=$(did $T8 "reason='internal'"); DC=$(did $T6 "reason='client_delay'"); DD=$(did $T10 "reason is null"); DF=$(did $T9 "reason='scope_change'"); DE=$(did $T2 "reason='baseline_correction'")
eq "rows exist: DA DB DC DD DF DE" "$([ -n "$DA$DB$DC$DD$DF$DE" ] && echo yes)" yes
eq "DC is a LATE reason (reason_set_at after the 2026-01-01 baseline); DA is in time" "$(P -c "select (select (reason_set_at at time zone 'Asia/Manila')::date > '2026-01-01' from deadline_changes where id=$DC)::text||'/'||(select (reason_set_at at time zone 'Asia/Manila')::date <= '2027-06-01' from deadline_changes where id=$DA)::text")" "true/true"
for r in developer hr marketing client; do eq "$r: not_permitted (performance.approve_exception is none)" "$(has "$(run $r "select decide_deadline_change($DA,'approve');")" "not_permitted")" 1; done
eq "pm who OWNS the project (not the recorder): own_project (approve and reject)" "$(has "$(run pm "select decide_deadline_change($DA,'approve');")" "own_project")/$(has "$(run pm "select decide_deadline_change($DA,'reject');")" "own_project")" "1/1"
eq "recorder (pma, not the owner): own_change" "$(has "$(run pma "select decide_deadline_change($DA,'approve');")" "own_change")" 1
eq "admin is not exempt from own_change (DB recorded by admin)" "$(has "$(run admin "select decide_deadline_change($DB,'acknowledge');")" "own_change")" 1
eq "acknowledge on an EXCUSABLE row: wrong_pairing" "$(has "$(run pmb "select decide_deadline_change($DA,'acknowledge');")" "wrong_pairing")" 1
eq "unknown decision value: wrong_pairing" "$(has "$(run pmb "select decide_deadline_change($DA,'maybe');")" "wrong_pairing")" 1
eq "approve on an 'internal' row: wrong_pairing" "$(has "$(run pmb "select decide_deadline_change($DB,'approve');")" "wrong_pairing")" 1
eq "approve on a LATE-logged client_delay: wrong_pairing" "$(has "$(run pmb "select decide_deadline_change($DC,'approve');")" "wrong_pairing")" 1
eq "row with no reason: not_decidable" "$(has "$(run pmb "select decide_deadline_change($DD,'acknowledge');")" "not_decidable")" 1
eq "baseline_correction row: not_decidable" "$(has "$(run pmb "select decide_deadline_change($DE,'acknowledge');")" "not_decidable")" 1
eq "unknown id: not_found" "$(has "$(run pmb "select decide_deadline_change(999999,'approve');")" "not_found")" 1
eq "nothing was decided by the refusals" "$(P -c "select count(*) from deadline_changes where decision is not null")" 0
eq "a pm with performance.approve_exception flipped to none is refused (config applies)" "$(P -c "update role_permissions set scope='none' where role='pm' and action='performance.approve_exception' returning role")/$(has "$(run pmb "select decide_deadline_change($DF,'reject');")" "not_permitted")" "pm/1"
P -c "update role_permissions set scope='all' where role='pm' and action='performance.approve_exception'" >/dev/null
eq "another pm (not owner, not recorder) approves DA: decision, note, approved_by, approved_at written" "$(run pmb "select decide_deadline_change($DA,'approve','agreed with client');")/$(P -c "select count(*) from deadline_changes where id=$DA and decision='approve' and decision_note='agreed with client' and approved_by='$(uid_of b)' and approved_at is not null")" "ok/1"
eq "decision is final: admin approve / reject afterwards -> already_decided" "$(has "$(run admin "select decide_deadline_change($DA,'approve');")" "already_decided")/$(has "$(run admin "select decide_deadline_change($DA,'reject');")" "already_decided")" "1/1"
eq "acknowledge internal (pmb), acknowledge late client_delay (admin), reject an excusable row (pmb)" "$(run pmb "select decide_deadline_change($DB,'acknowledge');")/$(run admin "select decide_deadline_change($DC,'acknowledge','late');")/$(run pmb "select decide_deadline_change($DF,'reject','no');")" "ok/ok/ok"
eq "decisions stored: DB acknowledge, DC acknowledge, DF reject" "$(P -c "select string_agg(decision, ',' order by id) from deadline_changes where id in ($DB,$DC,$DF)")" "acknowledge,acknowledge,reject"
# test data and no-project rows
run service_role "update tasks set due_date='2027-01-20' where id='$T4';" >/dev/null
run service_role "insert into tasks (id, project_id, title, status, due_date) values ('a0000000-0000-0000-0000-000000000015','$PRJ','T15 deleted later','open','2027-06-01');" >/dev/null
run service_role "update tasks set due_date='2027-06-20' where id='a0000000-0000-0000-0000-000000000015';" >/dev/null
DT=$(did $T4 "reason is null"); DN=$(did a0000000-0000-0000-0000-000000000015 "reason is null")
eq "test-data task row: a pm cannot add a reason (not_found)" "$(has "$(run pm "select add_deadline_reason($DT,'client_delay');")" "not_found")" 1
eq "  ... the Test User super_admin can" "$(run tuadmin "select add_deadline_reason($DT,'client_delay','test');")" ok
eq "  ... admin (not a Test User) cannot decide it (not_found), Test User can" "$(has "$(run admin "select decide_deadline_change($DT,'approve');")" "not_found")/$(run tuadmin "select decide_deadline_change($DT,'approve');")" "1/ok"
run admin "select add_deadline_reason($DN,'scope_change');" >/dev/null
run service_role "delete from tasks where id='a0000000-0000-0000-0000-000000000015';" >/dev/null
eq "row whose entity no longer exists (no project to attribute it to): pm not_permitted, admin ok (admin only)" "$(has "$(run pmb "select decide_deadline_change($DN,'acknowledge');")" "not_permitted")/$(run admin "select decide_deadline_change($DN,'acknowledge');")" "1/ok"

echo "== add_deadline_reason"
eq "pm adds a reason to a no-reason row (DD): reason + reason_set_at now()" "$(run pma "select add_deadline_reason($DD,'internal','added later',null);")/$(P -c "select count(*) from deadline_changes where id=$DD and reason='internal' and note='added later' and reason_set_at > now() - interval '1 minute'")" "ok/1"
eq "  ... a second add: reason_already_set" "$(has "$(run pma "select add_deadline_reason($DD,'client_delay');")" "reason_already_set")" 1
eq "  ... the late-added reason can then be decided (acknowledge)" "$(run pmb "select decide_deadline_change($DD,'acknowledge');")" ok
eq "decided row: already_decided" "$(has "$(run pma "select add_deadline_reason($DA,'internal');")" "already_decided")" 1
eq "developer / hr / client: not_permitted" "$(for r in developer hr client; do has "$(run $r "select add_deadline_reason($DD,'internal');")" "not_permitted"; done | tr -d '\n')" "111"
eq "invalid reasons (baseline_correction, bogus)" "$(has "$(run pma "select add_deadline_reason($DD,'baseline_correction');")" "invalid_reason")/$(has "$(run pma "select add_deadline_reason($DD,'bogus');")" "invalid_reason")" "1/1"
eq "unknown id: not_found" "$(has "$(run pma "select add_deadline_reason(999999,'internal');")" "not_found")" 1

echo "== RLS matrix on deadline_changes + no write path"
run service_role "update tickets set due_date='2027-02-09' where id='$K2';" >/dev/null
run service_role "update project_phases set due_date='2027-05-09' where id='$PMT';" >/dev/null
TEST_IDS="'$T4','$K2','$PMT'"; GONE=a0000000-0000-0000-0000-000000000015   # T15 was deleted: its rows are visible to service_role only
TOTAL=$(P -c "select count(*) from deadline_changes"); ALLV=$(P -c "select count(*) from deadline_changes where entity_id<>'$GONE'"); REALN=$(P -c "select count(*) from deadline_changes where entity_id not in ($TEST_IDS,'$GONE')")
echo "rows: total $TOTAL, real $REALN (incl. task / ticket / project_phase rows), test-data $((TOTAL-REALN))"
eq "test-data rows exist (task, ticket, phase)" "$(P -c "select count(distinct entity_type) from deadline_changes where entity_id in ($TEST_IDS)")" 3
eq "service_role sees all" "$(SEL service_role "select count(*) from deadline_changes;")" "$TOTAL"
for r in admin super_admin pm pma; do
  eq "$r: sees every real row, NO test-data row" "$(SEL $r "select count(*) from deadline_changes;")/$(SEL $r "select count(*) from deadline_changes where entity_id in ($TEST_IDS);")" "$REALN/0"
done
eq "developer: sees the real task / ticket / phase rows, no test-data row" "$(SEL developer "select count(*) from deadline_changes;")/$(SEL developer "select count(*) from deadline_changes where entity_id in ($TEST_IDS);")" "$REALN/0"
for r in hr marketing client; do eq "$r: sees nothing (role gate)" "$(SEL $r "select count(*) from deadline_changes;")" 0; done
eq "Test User super_admin: sees every row of existing entities incl. test data" "$(SEL tuadmin "select count(*) from deadline_changes;")" "$ALLV"
eq "anon: no privilege" "$(has "$(SEL anon "select count(*) from deadline_changes;")" "permission denied")" 1
eq "a deleted task's rows are visible to service_role only (policy follows the row)" "$(P -c "begin; delete from tasks where id='$T12'; set local role authenticated; select set_config('test.uid','$(uid_of 3)',true); select count(*) from deadline_changes where entity_id='$T12'; rollback;" | tail -1)/$(dc $T12)" "0/3"
eq "flagging the real customer as test hides every row from a pm" "$(P -c "begin; update customers set is_test=true where customer_id='C1'; update projects set is_test=true where id='$PRJ'; set local role authenticated; select set_config('test.uid','$(uid_of 3)',true); select count(*) from deadline_changes where entity_id not in ($TEST_IDS) and entity_type='task'; rollback;" | tail -1)" 0
eq "authenticated cannot INSERT" "$(has "$(run admin "insert into deadline_changes (entity_type, entity_id) values ('task','$T1');")" "permission denied")" 1
eq "authenticated cannot UPDATE (not even a decision)" "$(has "$(run pmb "update deadline_changes set decision='approve' where id=$DD;")" "permission denied")/$(has "$(run admin "update deadline_changes set decision='approve';")" "permission denied")" "1/1"
eq "authenticated cannot DELETE / TRUNCATE" "$(has "$(run admin "delete from deadline_changes;")" "permission denied")/$(has "$(run admin "truncate deadline_changes;")" "permission denied")" "1/1"
eq "ACL: authenticated SELECT only; anon nothing; service_role ALL" "$(P -c "select (select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name='deadline_changes' and grantee='authenticated')||'|'||(select count(*) from information_schema.role_table_grants where table_name='deadline_changes' and grantee='anon')||'|'||(select count(*) from information_schema.role_table_grants where table_name='deadline_changes' and grantee='service_role' and privilege_type in ('INSERT','UPDATE','DELETE','SELECT'))")" "SELECT|0|4"
eq "RLS enabled, exactly one policy, a SELECT policy" "$(P -c "select relrowsecurity::text from pg_class where relname='deadline_changes'")/$(P -c "select count(*)||':'||min(cmd) from pg_policies where tablename='deadline_changes'")" "true/1:SELECT"
echo "== guard trigger (direct writers: service_role)"
T12ROW=$(did $T12 "reason is null")
eq "decided row is final even for the service role" "$(has "$(run service_role "update deadline_changes set decision_note='x' where id=$DA;")" "is final")" 1
eq "identity columns are immutable (new_date)" "$(has "$(run service_role "update deadline_changes set new_date='2030-01-01' where id=$T12ROW;")" "immutable")" 1
eq "a row with a reason cannot get a different reason" "$(has "$(run service_role "update deadline_changes set reason='client_delay' where id=$DE;")" "only be added")" 1
eq "a no-reason undecided row can still be annotated by the service role" "$(run service_role "update deadline_changes set reason='internal', reason_set_at=now() where id=$T12ROW;")" ok

echo "== ACLs on every function"
for fn in set_baseline_due_date log_deadline_change set_due_date correct_baseline decide_deadline_change add_deadline_reason deadline_changes_guard_update; do
  eq "$fn: no PUBLIC, no anon; authenticated + service_role execute" "$(P -c "select ((proacl::text ~ '(^\{|,)=X') or has_function_privilege('anon', oid, 'execute'))::text||'/'||(has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute'))::text from pg_proc where proname='$fn'")" "false/true"
done
eq "SECURITY DEFINER: log / correct / decide / add = true; set_due_date, set_baseline, guard = false" "$(P -c "select string_agg(proname||'='||prosecdef::text, ',' order by proname) from pg_proc where proname in ('log_deadline_change','correct_baseline','decide_deadline_change','add_deadline_reason','set_due_date','set_baseline_due_date','deadline_changes_guard_update')")" "add_deadline_reason=true,correct_baseline=true,deadline_changes_guard_update=false,decide_deadline_change=true,log_deadline_change=true,set_baseline_due_date=false,set_due_date=false"
eq "anon cannot call the RPCs" "$(has "$(P -c "begin; set local role anon; select set_due_date('task','$T2','2027-02-02'); rollback;" 2>&1)" "permission denied")" 1

echo "== coexistence: 211/214/216 guards, 217 status events, 212 phase triggers"
eq "task closed + due_date changed in ONE update: completed_on stamped (217), status event (217), deadline row (512), baseline kept" "$(run service_role "update tasks set status='closed', due_date='2027-08-01' where id='$T14';")/$(col "tasks where id='$T14'" "(completed_on is not null)::text||'|'||baseline_due_date")/$(P -c "select count(*) from status_events where entity_id='$T14' and to_status='closed'")/$(dcx $T14 "new_date='2027-08-01'")" "ok/true|2027-08-01/1/1"
eq "developer assignee: ready_for_qa still allowed by the guard after 219 (baseline trigger fires after it)" "$(run developer "update tasks set status='ready_for_qa' where id='$T1';")/$(col "tasks where id='$T1'" "status")" "ok/ready_for_qa"
eq "phase: status change + due date together: 217 event, 512 row, and 212's onboarding trigger still runs" "$(run service_role "update project_phases set status='completed', due_date='2027-04-30' where id='$PMA';")/$(P -c "select count(*) from status_events where entity_id='$PMA' and to_status='completed'")/$(dcx $PMA "new_date='2027-04-30'")" "ok/1/1"
eq "ticket status change + date together (216 guard + 217 + 512), pm session" "$(run pm "update tickets set status='in_progress', due_date='2027-07-31' where id='$K3';")/$(P -c "select count(*) from status_events where entity_id='$K3' and to_status='in_progress'")/$(dcx $K3 "new_date='2027-07-31'")" "ok/1/1"

echo "== EXPLAIN: pm select over ~3000 extra rows (rolled back)"
P -v ON_ERROR_STOP=1 -c "begin;
insert into deadline_changes (entity_type, entity_id, old_date, new_date, recorded_at)
  select 'task', ('a0000000-0000-0000-0000-0000000000'||lpad((1 + g % 9)::text,2,'0'))::uuid, '2027-01-01', '2027-01-02', now() - (g || ' minutes')::interval from generate_series(1,3000) g;
analyze deadline_changes; analyze tasks;
select 'rows: '||count(*) from deadline_changes;
set local role authenticated; select set_config('test.uid','$(uid_of 3)',true);
explain (analyze, costs off, timing off) select count(*) from deadline_changes;
explain (analyze, costs off, timing off) select * from deadline_changes where entity_type='task' and entity_id='$T1' order by recorded_at;
rollback;" 2>&1 | grep -E "^rows|^(Aggregate|Index Scan|Seq Scan|Bitmap)|Execution Time|^  ->  (Seq|Index)"

echo "== idempotent re-apply"
SNAP="$(P -c "select count(*) from deadline_changes")/$(P -c "select md5(string_agg(id::text||coalesce(baseline_due_date::text,''), ',' order by id)) from tasks")/$(P -c "select count(*) from role_permissions where action='performance.approve_exception'")/$(P -c "select count(*) from pg_trigger where tgname ~ '_(set_baseline_due_date|deadline_log)$'")"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "219 re-apply is clean" || bad "219 re-apply failed"
eq "re-apply changes nothing (rows, baselines, seed rows, triggers)" "$(P -c "select count(*) from deadline_changes")/$(P -c "select md5(string_agg(id::text||coalesce(baseline_due_date::text,''), ',' order by id)) from tasks")/$(P -c "select count(*) from role_permissions where action='performance.approve_exception'")/$(P -c "select count(*) from pg_trigger where tgname ~ '_(set_baseline_due_date|deadline_log)$'")" "$SNAP"
eq "re-apply kept an operator-changed seed value (pm scope) — on conflict do nothing" "$(P -c "update role_permissions set scope='own' where role='pm' and action='performance.approve_exception' returning role")/$( P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; P -c "select scope from role_permissions where role='pm' and action='performance.approve_exception'")" "pm/own"
P -c "update role_permissions set scope='all' where role='pm' and action='performance.approve_exception'" >/dev/null

echo "== rollback block (verbatim from the 219 header)"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$MIG" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|Rollback|--)' > "$S/rollback219.sql"
echo "rollback statements: $(grep -c . "$S/rollback219.sql")"
P -v ON_ERROR_STOP=1 -f "$S/rollback219.sql" >/dev/null 2>"$S/errrb219.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb219.txt")"
eq "no 219 object left (triggers, functions, table, columns, seed rows)" "$(P -c "select count(*) from pg_trigger where tgname ~ '_(set_baseline_due_date|deadline_log)$|deadline_changes_guard'")/$(P -c "select count(*) from pg_proc where proname in ('set_baseline_due_date','log_deadline_change','set_due_date','correct_baseline','decide_deadline_change','add_deadline_reason','deadline_changes_guard_update')")/$(P -c "select coalesce(to_regclass('public.deadline_changes')::text,'none')")/$(P -c "select count(*) from information_schema.columns where table_name in ('tasks','tickets','project_phases') and column_name='baseline_due_date'")/$(P -c "select count(*) from role_permissions where action='performance.approve_exception'")" "0/0/none/0/0"
eq "guards, 217 and 212 triggers survive the rollback" "$(P -c "select count(*) from pg_trigger where tgname in ('tasks_guard_update','tickets_guard_update','tasks_stamp_completed_on','project_phases_recompute_onboarding_status_iu','project_phases_recompute_onboarding_status_d')")" 5
eq "after rollback a plain due_date update works as before (no log, no baseline)" "$(run service_role "update tasks set due_date='2028-01-01' where id='$T1';")/$(col "tasks where id='$T1'" "due_date")" "ok/2028-01-01"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "re-apply after rollback is clean" || bad "re-apply after rollback failed"
eq "  ... and the back-fill ran again (baselines = due dates, programme phases skipped)" "$(P -c "select (select count(*) from tasks where due_date is not null and baseline_due_date is distinct from due_date)||'/'||(select count(*) from project_phases where source='programme' and baseline_due_date is not null)")" "0/0"

echo "== prerequisites raise"
for pair in "my_permission(text)|196" "is_test_project(uuid)|181" "get_my_is_test_user()|181" "tasks_guard_update()|214" "tickets_guard_update()|216"; do
  fn=${pair%%|*}; n=${pair##*|}
  OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; drop function public.${fn} cascade;
\i $MIG
rollback;
SQL
)
  eq "219 raises without $fn (migration $n)" "$(echo "$OUT" | grep -c "Migration 219 needs migration")" 1
done
OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; alter table project_members rename column is_owner to is_owner_x;
\i $MIG
rollback;
SQL
)
eq "219 raises without project_members.is_owner (migration 074)" "$(echo "$OUT" | grep -c "Migration 219 needs migration 074")" 1

echo; [ $FAIL = 0 ] && echo "ALL CHECKS PASSED" || { echo "FAILURES"; exit 1; }
