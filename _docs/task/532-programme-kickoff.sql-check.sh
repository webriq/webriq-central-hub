#!/usr/bin/env bash
# Task 532 — programme baselines at kickoff confirmation + one reason per kickoff change (migration 221) on a throwaway local Postgres
# (loopback TCP, no unix socket) built from the REAL migration chain (everything except 221, so 219 is part of the chain; extension-
# dependent migrations fail and are skipped); 221 is applied by the script.
# Proves: the R2 back-fill (confirmed = started, baselines = due dates, test / deleted included, undated + manual untouched, nothing
# logged), trigger order (printed), programme-row baseline / log rules, kickoff_confirmed_at guard, role gates of both RPCs (Test User
# acts as pm on test data only), the first confirmation (zero log rows, baselines = confirmed dates), later kickoff changes on a
# 6-phase / 27-deliverable programme (33 rows, one reason, one transaction), both reason-flag states, the schedule rules (later needs a
# reason; earlier / day_start-only do not), a bad patch id rolling everything back, correct_baseline on programme rows, decide on a
# deliverable row, RLS / ACLs, idempotency, the verbatim rollback (pg_get_functiondef equal to 219's) and the prerequisite raises.
# MIGDIR=<dir> uses another migrations dir (e.g. one that also holds 218); SKIP218=1 skips 218 when present.
# Usage: bash _docs/task/532-programme-kickoff.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="${MIGDIR:-$D/supabase/migrations}"; PORT=54533; FAIL=0
trap '$B/pg_ctl -D "$S/pg532" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg532" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg532" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg532.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# ── 1. Supabase stand-ins + the real chain (221 held back) ──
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
  case "$(basename "$f")" in 221_*) continue;; 218_*) [ -n "${SKIP218:-}" ] && continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly (everything except 221; 218 $([ -n "${SKIP218:-}" ] && echo skipped || echo 'as present in the dir')), skipped (extension-dependent):$skipped"
for m in 074 109 160 181 196 212 217 219; do
  case " $skipped " in *" $m "*) bad "real chain: migration $m was skipped";; *) ok "real chain: migration $m applied";; esac
done

# ── 2. harness + seed ── users: 1 admin, 2 super_admin, 3 pm (owner of P1/P2), 4 developer, 5 hr, 6 marketing, 7 client, 8 pm (other),
#    9 Test User marketing, a Test User super_admin
uid_of() { echo "00000000-0000-0000-0000-00000000000$1"; }
id_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; hr) echo 5;; marketing) echo 6;; client) echo 7;; pm2) echo 8;; tumkt) echo 9;; tuadmin) echo a;; esac; }
pre_of() { case $1 in service_role) echo "set local role service_role;";; postgres) echo "";; anon) echo "set local role anon;";; *) echo "set local role authenticated; select set_config('test.uid','$(uid_of "$(id_of "$1")")',true);";; esac; }
run() {  # run <who> <sql>: commits; prints "ok" or the first error line
  local who=$1 sql=$2 pre; pre=$(pre_of "$who")
  local out; out=$(P -v ON_ERROR_STOP=1 2>&1 >/dev/null <<SQL
begin; $pre
$sql
commit;
SQL
) && echo ok || { echo "$out" | head -1; }
}
callj() {  # callj <who> <sql returning one text value>: prints the value or the first ERROR line
  local who=$1 sql=$2 pre; pre=$(pre_of "$who")
  local out; out=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; $pre
$sql
commit;
SQL
)
  if echo "$out" | grep -q '^ERROR'; then echo "$out" | grep -m1 '^ERROR'; else echo "$out" | tail -1; fi
}
SEL() { local who=$1 sql=$2; P -c "begin; $(pre_of "$who") $sql rollback;" 2>&1 | tail -1; }
has() { echo "$1" | grep -c "$2"; }
col() { P -c "select $2 from $1"; }
dcn() { P -c "select count(*) from deadline_changes where entity_type='$1' and entity_id in (select id from $2 where project_id='$3')"; }
PH() { echo "project_phases"; }
P1=11111111-1111-1111-1111-111111111111; PT=22222222-2222-2222-2222-222222222222; P2=33333333-3333-3333-3333-333333333333
P4=44444444-4444-4444-4444-444444444444; P5=55555555-5555-5555-5555-555555555555; P6=66666666-6666-6666-6666-666666666666; P3=77777777-7777-7777-7777-777777777777
# KICK <project> <ymd> <reason-literal> [require]: text "phases/deliverables/first"
KICK() { echo "select r->>'phases_moved'||'/'||(r->>'deliverables_moved')||'/'||coalesce(r->>'first_confirmation','-') from (select public.apply_programme_kickoff('$1'::uuid, '$2 00:00+00'::timestamptz, '$2'::date, chk.patches('$1'::uuid,'$2'::date), $3, null, ${4:-true}) r) q;"; }

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create schema chk;
create function chk.seed(p uuid, started date, nph int, ndel int, dated boolean) returns void language plpgsql as $f$
declare k int; pid uuid; ds int; de int; dde int;
begin
  for k in 1..nph loop
    insert into project_phases (project_id, name, source, phase_number, position, status, day_start, day_end, start_date, due_date)
      values (p, 'Phase '||k, 'programme', k, k, case when k=1 then 'active' else 'planned' end, (k-1)*10+1, k*10,
              case when dated then started + (k-1)*10 end, case when dated then started + k*10 - 1 end);
  end loop;
  for k in 1..ndel loop
    select id, day_start into pid, ds from project_phases where project_id=p and source='programme' and phase_number = 1 + (k % nph);
    dde := ds + 2 + (k % 5);
    insert into project_deliverables (project_id, phase_id, name, source, deliverable_key, position, status, day_start, day_end, start_date, due_date)
      values (p, pid, 'D'||k, 'programme', 'k'||k, k, 'pending', ds, dde, case when dated then started + ds - 1 end, case when dated then started + dde - 1 end);
  end loop;
end $f$;
-- patches exactly as materialiseDates would emit them: only rows whose dates change
grant usage on schema chk to public;
create function chk.patches(p uuid, started date) returns jsonb language sql security definer as $f$
select jsonb_build_object(
  'phases', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'start_date', started + day_start - 1, 'due_date', started + day_end - 1))
                      from project_phases where project_id = p and source = 'programme'
                        and (start_date is distinct from started + day_start - 1 or due_date is distinct from started + day_end - 1)), '[]'::jsonb),
  'deliverables', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'start_date', started + day_start - 1, 'due_date', started + day_end - 1))
                      from project_deliverables where project_id = p and source = 'programme'
                        and (start_date is distinct from started + day_start - 1 or due_date is distinct from started + day_end - 1)), '[]'::jsonb))
$f$;
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9','a']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client'),('8','pm'),('9','marketing'),('a','super_admin')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
begin; set local role service_role;
update profiles set is_test_user = true where id in ('00000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-00000000000a');
commit;
-- running programmes BEFORE 221 (R2 back-fill targets): P1 real, PT test, P4 deleted; P5 started but no programme rows; P6 programme rows, not started
insert into projects (id, customer_id, name, project_type, status, uses_customer_phases_engine, programme_started_at, is_test) values
 ('11111111-1111-1111-1111-111111111111','C1','P1 running','Content Site','active', true, '2027-01-04 00:00+00', false),
 ('22222222-2222-2222-2222-222222222222','CT','PT test running','Content Site','active', true, '2027-01-04 00:00+00', true),
 ('44444444-4444-4444-4444-444444444444','C1','P4 deleted','Content Site','deleted', true, '2027-01-04 00:00+00', false),
 ('55555555-5555-5555-5555-555555555555','C1','P5 started no rows','Content Site','active', true, '2027-01-04 00:00+00', false),
 ('66666666-6666-6666-6666-666666666666','C1','P6 not started','Content Site','active', true, null, false);
select chk.seed('11111111-1111-1111-1111-111111111111', '2027-01-04', 6, 27, true);
select chk.seed('22222222-2222-2222-2222-222222222222', '2027-01-04', 2, 3, true);
select chk.seed('44444444-4444-4444-4444-444444444444', '2027-01-04', 3, 5, true);
select chk.seed('66666666-6666-6666-6666-666666666666', '2027-01-04', 2, 4, false);
-- a skipped (undated) programme phase and a manual deliverable WITH a date on P1
update project_phases set status='skipped', start_date=null, due_date=null where project_id='11111111-1111-1111-1111-111111111111' and phase_number=6;
insert into project_deliverables (project_id, name, source, position, status, start_date, due_date) values ('11111111-1111-1111-1111-111111111111','Manual one','manual',99,'pending','2027-02-01','2027-02-10');
insert into project_members (project_id, user_id, is_owner) values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000003', true);
SQL
eq "seed: programme phases / programme deliverables across P1, PT, P4, P6 (6+2+3+2, 27+3+5+4)" "$(col "project_phases where source='programme'" "count(*)")/$(col "project_deliverables where source='programme'" "count(*)")" "13/39"
eq "before 221: no kickoff_confirmed_at column, no deliverable baseline column" "$(P -c "select count(*) from information_schema.columns where (table_name='projects' and column_name='kickoff_confirmed_at') or (table_name='project_deliverables' and column_name='baseline_due_date')")" 0
DEFS="select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.proname)) from pg_proc p where p.proname in ('set_baseline_due_date','log_deadline_change','correct_baseline','decide_deadline_change') and p.pronamespace='public'::regnamespace"
DEF219=$(P -c "$DEFS")
BASE219=$(P -c "select count(*) from deadline_changes")
eq "219 state: programme phases have no baseline (219 skips them), P1's due dates are set" "$(col "project_phases where source='programme' and project_id='$P1'" "count(*) filter (where baseline_due_date is not null)||'/'||count(*) filter (where due_date is not null)")" "0/5"

echo "== apply 221 (R2 back-fill)"
P -v ON_ERROR_STOP=1 -f "$M/221_programme_kickoff_baseline.sql" >/dev/null 2>"$S/err221.txt" && ok "221 applies" || bad "221 failed: $(head -3 "$S/err221.txt")"
DEF221=$(P -c "$DEFS")
eq "221 replaced the four 219 functions (definitions differ)" "$([ "$DEF219" != "$DEF221" ] && echo differ)" differ
eq "back-fill: kickoff_confirmed_at = programme_started_at for P1, PT (test), P4 (deleted)" "$(P -c "select count(*) from projects where id in ('$P1','$PT','$P4') and kickoff_confirmed_at = programme_started_at")" 3
eq "  ... P5 (no programme rows) and P6 (not started) stay unconfirmed" "$(P -c "select count(*) from projects where id in ('$P5','$P6') and kickoff_confirmed_at is not null")" 0
eq "back-fill: every dated programme phase / deliverable of a confirmed programme has baseline = due_date" "$(P -c "select (select count(*) from project_phases p join projects j on j.id=p.project_id where p.source='programme' and j.kickoff_confirmed_at is not null and p.due_date is not null and p.baseline_due_date is distinct from p.due_date)||'/'||(select count(*) from project_deliverables d join projects j on j.id=d.project_id where d.source='programme' and j.kickoff_confirmed_at is not null and d.due_date is not null and d.baseline_due_date is distinct from d.due_date)")" "0/0"
eq "  ... counts: phases with a baseline (5+2+3) / deliverables (27+3+5)" "$(P -c "select (select count(*) from project_phases where baseline_due_date is not null and source='programme')||'/'||(select count(*) from project_deliverables where baseline_due_date is not null and source='programme')")" "10/35"
eq "  ... the skipped (undated) phase and P6's undated rows keep a null baseline; the manual deliverable has none" "$(P -c "select (select count(*) from project_phases where source='programme' and due_date is null and baseline_due_date is not null)||'/'||(select count(*) from project_deliverables where source='manual' and baseline_due_date is not null)")" "0/0"
eq "  ... the back-fill wrote no deadline_changes rows" "$(P -c "select count(*) from deadline_changes")" "$BASE219"
P -v ON_ERROR_STOP=1 -f "$M/221_programme_kickoff_baseline.sql" >/dev/null 2>&1 && ok "221 re-apply is clean (idempotent)" || bad "221 re-apply failed"
eq "  ... re-apply leaves the 221 function texts and the data alone" "$(P -c "$DEFS")/$(P -c "select count(*) from deadline_changes")" "$DEF221/$BASE219"

echo "== trigger order (printed from pg_trigger)"
trg() { P -c "select string_agg(tgname, ' -> ' order by tgname) from pg_trigger where tgrelid='public.$1'::regclass and not tgisinternal and (tgtype & 2)=$2"; }
echo "project_deliverables BEFORE: $(trg project_deliverables 2)"
echo "project_deliverables AFTER:  $(trg project_deliverables 0)"
echo "project_phases BEFORE:       $(trg project_phases 2)"
echo "project_phases AFTER:        $(trg project_phases 0)"
echo "projects BEFORE:             $(trg projects 2)"
echo "projects AFTER:              $(trg projects 0)"
eq "deliverables BEFORE: protect_general -> set_baseline_due_date" "$(trg project_deliverables 2)" "project_deliverables_protect_general -> project_deliverables_set_baseline_due_date"
eq "deliverables AFTER: deadline_log fires before 217's status events" "$(trg project_deliverables 0)" "project_deliverables_deadline_log -> project_deliverables_status_event_ins -> project_deliverables_status_event_upd"
eq "projects BEFORE: projects_guard_update -> projects_kickoff_confirmed_guard" "$(P -c "select string_agg(tgname, ' -> ' order by tgname) from pg_trigger where tgrelid='public.projects'::regclass and not tgisinternal and (tgtype & 2)=2 and tgname in ('projects_guard_update','projects_kickoff_confirmed_guard')")" "projects_guard_update -> projects_kickoff_confirmed_guard"
eq "212's recompute pair and 217's phase status events still attached; projects_recompute_onboarding_status (109) still attached" "$(P -c "select count(*) from pg_trigger where tgname in ('project_phases_recompute_onboarding_status_iu','project_phases_recompute_onboarding_status_d','project_phases_status_event_upd','project_deliverables_status_event_upd','projects_recompute_onboarding_status')")" 5

echo "== programme-row triggers (service role = every writer that is not the RPC)"
PH1=$(P -c "select id from project_phases where project_id='$P1' and phase_number=2"); D1=$(P -c "select id from project_deliverables where project_id='$P1' and source='programme' order by position limit 1")
eq "baseline of a programme phase / deliverable cannot be changed by a plain update (reverted)" "$(run service_role "update project_phases set baseline_due_date='2030-01-01' where id='$PH1'; update project_deliverables set baseline_due_date='2030-01-01' where id='$D1';")/$(col "project_phases where id='$PH1'" "baseline_due_date")/$(col "project_deliverables where id='$D1'" "baseline_due_date")" "ok/2027-01-23/2027-01-17"
eq "a plain due_date move of a CONFIRMED programme phase (e.g. milestones PATCH) is logged: reason null, baseline kept" "$(run service_role "update project_phases set due_date=due_date + 3 where id='$PH1';")/$(P -c "select count(*) from deadline_changes where entity_type='project_phase' and entity_id='$PH1' and reason is null and old_date='2027-01-23' and new_date='2027-01-26'")/$(col "project_phases where id='$PH1'" "baseline_due_date")" "ok/1/2027-01-23"
eq "same for a programme deliverable: logged as project_deliverable" "$(run service_role "update project_deliverables set due_date=due_date + 2 where id='$D1';")/$(P -c "select count(*) from deadline_changes where entity_type='project_deliverable' and entity_id='$D1' and reason is null")/$(col "project_deliverables where id='$D1'" "baseline_due_date")" "ok/1/2027-01-17"
eq "manual deliverable date change: no log row, no baseline" "$(run service_role "update project_deliverables set due_date='2027-02-20' where source='manual' and project_id='$P1';")/$(P -c "select count(*) from deadline_changes where entity_type='project_deliverable' and entity_id in (select id from project_deliverables where source='manual')")/$(col "project_deliverables where source='manual' and project_id='$P1'" "coalesce(baseline_due_date::text,'null')")" "ok/0/null"
eq "UNCONFIRMED programme (P6, started null): a date move logs nothing and sets no baseline" "$(run service_role "update project_phases set due_date='2027-03-01' where project_id='$P6' and phase_number=1; update project_deliverables set due_date='2027-03-01' where project_id='$P6' and position=1;")/$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_phases where project_id='$P6' union select id from project_deliverables where project_id='$P6')")/$(col "project_phases where project_id='$P6' and phase_number=1" "coalesce(baseline_due_date::text,'null')")" "ok/0/null"
eq "a programme deliverable INSERTED after confirmation takes baseline = due_date (a first date is a baseline, not a change)" "$(run service_role "insert into project_deliverables (project_id, phase_id, name, source, deliverable_key, position, status, day_start, day_end, start_date, due_date) values ('$P1','$PH1','Late add','programme','kz',200,'pending',11,14,'2027-01-14','2027-01-17');")/$(col "project_deliverables where deliverable_key='kz' and project_id='$P1'" "baseline_due_date")/$(P -c "select count(*) from deadline_changes where entity_id=(select id from project_deliverables where deliverable_key='kz' and project_id='$P1')")" "ok/2027-01-17/0"
eq "  ... inserted into an UNCONFIRMED programme (P6): baseline stays null" "$(run service_role "insert into project_deliverables (project_id, phase_id, name, source, deliverable_key, position, status, due_date) select '$P6', id, 'x','programme','kz',200,'pending','2027-03-05' from project_phases where project_id='$P6' and phase_number=1;")/$(col "project_deliverables where deliverable_key='kz' and project_id='$P6'" "coalesce(baseline_due_date::text,'null')")" "ok/null"
eq "a manual deliverable INSERTED with a date gets no baseline" "$(run service_role "insert into project_deliverables (project_id, name, source, position, status, due_date) values ('$P1','Manual two','manual',100,'pending','2027-02-03');")/$(col "project_deliverables where name='Manual two'" "coalesce(baseline_due_date::text,'null')")" "ok/null"

echo "== kickoff_confirmed_at guard"
eq "admin (projects.edit) cannot write kickoff_confirmed_at: reverted" "$(run admin "update projects set kickoff_confirmed_at = null where id='$P1';")/$(col "projects where id='$P1'" "(kickoff_confirmed_at is not null)::text")" "ok/true"
eq "  ... nor forge one on an unconfirmed project" "$(run admin "update projects set kickoff_confirmed_at = now() where id='$P6';")/$(col "projects where id='$P6'" "(kickoff_confirmed_at is null)::text")" "ok/true"
eq "  ... service_role can (and it sticks); restored" "$(run service_role "update projects set kickoff_confirmed_at = now() where id='$P6';")/$(col "projects where id='$P6'" "(kickoff_confirmed_at is not null)::text")/$(run service_role "update projects set kickoff_confirmed_at = null where id='$P6';")" "ok/true/ok"

echo "== programmes created after 221: P2 (the 6-phase / 27-deliverable programme) and P3 (bad-patch rollback) start UNCONFIRMED"
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into projects (id, customer_id, name, project_type, status, uses_customer_phases_engine, programme_started_at, is_test) values
 ('$P2','C1','P2 six-phase','Content Site','active', true, '2027-02-01 00:00+00', false),
 ('$P3','C1','P3 bad patch','Content Site','active', true, '2027-02-01 00:00+00', false);
select chk.seed('$P2', '2027-02-01', 6, 27, true);
select chk.seed('$P3', '2027-02-01', 3, 6, true);
insert into project_members (project_id, user_id, is_owner) values ('$P2','00000000-0000-0000-0000-000000000003', true);
SQL
eq "P2: 6 phases + 27 deliverables, dated, no baseline, no confirmation, nothing logged" "$(col "project_phases where project_id='$P2'" "count(*)")/$(col "project_deliverables where project_id='$P2' and source='programme'" "count(*)")/$(col "project_phases where project_id='$P2'" "count(baseline_due_date)")/$(col "projects where id='$P2'" "(kickoff_confirmed_at is null)::text")/$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "6/27/0/true/0"
eq "plain due_date move on the unconfirmed P2: not logged" "$(run service_role "update project_phases set due_date = due_date where project_id='$P2'; update project_deliverables set due_date = due_date + 1 where project_id='$P2' and position=1;")/$(dcn project_deliverable project_deliverables $P2)" "ok/0"
run service_role "update project_deliverables set due_date = due_date - 1 where project_id='$P2' and position=1;" >/dev/null

echo "== role gates (kickoff: admin / super_admin / pm; schedule: admin / super_admin / marketing)"
for r in developer hr client marketing; do eq "kickoff: $r refused (not_permitted)" "$(has "$(callj $r "$(KICK $P3 2027-02-08 null)")" "not_permitted")" 1; done
eq "kickoff: pm / admin / super_admin pass the gate (P3, dry: bad patch raises later)" "$(for r in pm admin super_admin; do callj $r "select public.apply_programme_kickoff('$P3'::uuid, '2027-02-01 00:00+00'::timestamptz, '2027-02-01'::date, '{}'::jsonb, null, null, true)->>'first_confirmation';"; done | tr '\n' ',')" "true,false,false,"
# P3 was just confirmed by the pm with an empty patch; re-create an unconfirmed copy for the bad-patch cell below
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
update projects set kickoff_confirmed_at = null where id='$P3';
begin; set local app.baseline_correction = 'on';
update project_phases set baseline_due_date = null where project_id='$P3';
update project_deliverables set baseline_due_date = null where project_id='$P3';
commit;
delete from deadline_changes where entity_id in (select id from project_phases where project_id='$P3' union select id from project_deliverables where project_id='$P3');
SQL
for r in developer hr client pm; do eq "schedule: $r refused" "$(has "$(callj $r "select public.apply_programme_dates('$P2'::uuid, '{}'::jsonb)::text;")" "not_permitted")" 1; done
eq "schedule: admin / super_admin / marketing pass the gate" "$(for r in admin super_admin marketing; do callj $r "select public.apply_programme_dates('$P2'::uuid, '{}'::jsonb)->>'phases_moved';"; done | tr '\n' ',')" "0,0,0,"
eq "test data: admin cannot touch the test programme (project_not_found), a Test User super_admin can" "$(has "$(callj admin "$(KICK $PT 2027-01-11 "'internal'")")" "project_not_found")/$(callj tuadmin "$(KICK $PT 2027-01-11 "'internal'")" | cut -d/ -f1)" "1/2"
eq "  ... a Test User with role marketing acts as pm on test data: kickoff allowed; the schedule gate refuses (as the route does)" "$(callj tumkt "$(KICK $PT 2027-01-12 "'internal'")" | cut -d/ -f1)/$(has "$(callj tumkt "select public.apply_programme_dates('$PT'::uuid, '{}'::jsonb)::text;")" "not_permitted")" "2/1"
eq "  ... marketing Test User on a REAL programme is just marketing: kickoff refused" "$(has "$(callj tumkt "$(KICK $P3 2027-02-08 null)")" "not_permitted")" 1
eq "unknown / deleted project: project_not_found" "$(has "$(callj pm "$(KICK 99999999-9999-9999-9999-999999999999 2027-02-08 null)")" "project_not_found")/$(has "$(callj pm "$(KICK $P4 2027-02-08 null)")" "project_not_found")" "1/1"
eq "project whose programme has not started: programme_not_started" "$(has "$(callj pm "select public.apply_programme_kickoff('$P6'::uuid, '2027-03-01 00:00+00'::timestamptz, '2027-03-01'::date, '{}'::jsonb)::text;")" "programme_not_started")" 1
eq "invalid reason refused" "$(has "$(callj pm "$(KICK $P3 2027-02-08 "'bogus'")")" "invalid_reason")" 1
eq "anon cannot call the RPCs" "$(has "$(P -c "begin; set local role anon; select public.apply_programme_dates('$P2'::uuid,'{}'::jsonb); rollback;" 2>&1)" "permission denied")" 1

echo "== bad patch id rolls the WHOLE kickoff back (P3, unconfirmed)"
S3=$(P -c "select programme_started_at from projects where id='$P3'"); A3=$(P -c "select actual_start_date from project_phases where project_id='$P3' and phase_number=1"); SNAP3=$(P -c "select md5(string_agg(coalesce(start_date::text,'')||coalesce(due_date::text,''), ',' order by id)) from (select id,start_date,due_date from project_phases where project_id='$P3' union all select id,start_date,due_date from project_deliverables where project_id='$P3') x")
BAD="select public.apply_programme_kickoff('$P3'::uuid, '2027-02-15 00:00+00'::timestamptz, '2027-02-15'::date, jsonb_set(chk.patches('$P3'::uuid,'2027-02-15'::date), '{deliverables}', (chk.patches('$P3'::uuid,'2027-02-15'::date)->'deliverables') || '[{\"id\":\"00000000-0000-0000-0000-0000000000ff\",\"start_date\":\"2027-02-15\",\"due_date\":\"2027-02-20\"}]'::jsonb), null, null, true)::text;"
eq "patch with an unknown deliverable id: patch_target_not_found" "$(has "$(callj pm "$BAD")" "patch_target_not_found")" 1
eq "  ... a deliverable id of ANOTHER project is refused the same way" "$(has "$(callj pm "select public.apply_programme_kickoff('$P3'::uuid, '2027-02-15 00:00+00'::timestamptz, '2027-02-15'::date, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id', (select id from project_deliverables where project_id='$P2' limit 1), 'start_date','2027-02-15','due_date','2027-02-20'))), null, null, true)::text;")" "patch_target_not_found")" 1
eq "  ... nothing changed: programme_started_at, phase-1 actual start, every date, no confirmation, no baseline, no log row" "$(col "projects where id='$P3'" "(programme_started_at='$S3')::text||'/'||(kickoff_confirmed_at is null)::text")/$(col "project_phases where project_id='$P3' and phase_number=1" "(actual_start_date is not distinct from '${A3:-}'::date)::text")/$(P -c "select md5(string_agg(coalesce(start_date::text,'')||coalesce(due_date::text,''), ',' order by id)) from (select id,start_date,due_date from project_phases where project_id='$P3' union all select id,start_date,due_date from project_deliverables where project_id='$P3') x" | grep -c "^$SNAP3$")/$(col "project_phases where project_id='$P3'" "count(baseline_due_date)")" "true/true/true/1/0"

echo "== FIRST kickoff confirmation (P2): baselines = confirmed dates, zero log rows"
P -c "update projects set onboarding_status='draft' where id='$P2'" >/dev/null
R=$(callj pm "$(KICK $P2 2027-02-08 "'client_delay'")"); echo "  first call (reason given, ignored): $R"
eq "first call moves all 6 phases + 27 deliverables, first_confirmation = true" "$R" "6/27/true"
eq "  ... kickoff_confirmed_at set, programme_started_at = the new kickoff, phase-1 actual_start_date = the kickoff day" "$(col "projects where id='$P2'" "(kickoff_confirmed_at > now() - interval '1 minute')::text||'/'||(programme_started_at='2027-02-08 00:00+00')::text")/$(col "project_phases where project_id='$P2' and phase_number=1" "actual_start_date")" "true/true/2027-02-08"
eq "  ... every programme phase and deliverable: baseline = due_date (the confirmed dates)" "$(col "project_phases where project_id='$P2'" "count(*) filter (where baseline_due_date is not distinct from due_date)")/$(col "project_deliverables where project_id='$P2' and source='programme'" "count(*) filter (where baseline_due_date is not distinct from due_date)")" "6/27"
eq "  ... ZERO deadline_changes rows (the moves before confirmation are not changes), reason or not" "$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" 0
eq "  ... 212 recompute fired inside the RPC (projects.onboarding_status draft -> in_progress via the phase-1 update)" "$(col "projects where id='$P2'" "onboarding_status")" in_progress
eq "  ... settings cleared: a plain move right after logs reason null" "$(run service_role "update project_deliverables set due_date=due_date+1 where project_id='$P2' and position=2;")/$(P -c "select count(*) from deadline_changes where entity_type='project_deliverable' and reason is null and entity_id=(select id from project_deliverables where project_id='$P2' and position=2)")" "ok/1"
run service_role "update project_deliverables set due_date=due_date-1 where project_id='$P2' and position=2;" >/dev/null
P -c "delete from deadline_changes where entity_id in (select id from project_deliverables where project_id='$P2')" >/dev/null 2>&1; BASEP2=$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")
echo "  (cleared the two housekeeping rows above; rows for P2 now: $BASEP2)"

echo "== LATER kickoff change on the confirmed P2 (require_reason TRUE, then the capture-only FALSE)"
S2=$(col "projects where id='$P2'" "programme_started_at"); DUE2=$(P -c "select md5(string_agg(due_date::text, ',' order by id)) from (select id,due_date from project_phases where project_id='$P2' union all select id,due_date from project_deliverables where project_id='$P2') x")
eq "later kickoff, no reason, require TRUE: date_change_required" "$(has "$(callj pm "$(KICK $P2 2027-02-15 null true)")" "date_change_required")" 1
eq "  ... nothing changed (kickoff, dates, log)" "$(col "projects where id='$P2'" "programme_started_at")/$(P -c "select md5(string_agg(due_date::text, ',' order by id)) from (select id,due_date from project_phases where project_id='$P2' union all select id,due_date from project_deliverables where project_id='$P2') x")/$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "$S2/$DUE2/0"
R=$(callj pm "$(KICK $P2 2027-02-15 "'client_delay'")"); echo "  later kickoff +7d with client_delay: $R"
eq "later kickoff with a reason: counts 6 phases / 27 deliverables, first_confirmation false" "$R" "6/27/false"
eq "  ... N rows: 6 project_phase + 27 project_deliverable rows, ALL reason client_delay, recorded_by the pm, reason_set_at set" "$(P -c "select count(*) filter (where entity_type='project_phase')||'/'||count(*) filter (where entity_type='project_deliverable')||'/'||count(*) filter (where reason='client_delay' and recorded_by='$(uid_of 3)' and reason_set_at is not null and decision is null) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "6/27/33"
eq "  ... ONE transaction: a single recorded_at and a single reason_set_at across the 33 rows" "$(P -c "select count(distinct recorded_at)||'/'||count(distinct reason_set_at) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "1/1"
eq "  ... every row moved +7 days (old_date + 7 = new_date) and the baselines did not move" "$(P -c "select count(*) filter (where new_date = old_date + 7)||'/'||(select count(*) from project_phases where project_id='$P2' and baseline_due_date = due_date - 7) from deadline_changes where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "33/6"
eq "  ... programme_started_at and phase-1 actual_start_date follow" "$(col "projects where id='$P2'" "(programme_started_at='2027-02-15 00:00+00')::text")/$(col "project_phases where project_id='$P2' and phase_number=1" "actual_start_date")" "true/2027-02-15"
eq "  ... no 217 status event was written by a pure date move" "$(P -c "select count(*) from status_events where entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2') and to_status not in ('active','planned','pending')")" 0
eq "EARLIER kickoff (-3d), no reason, require TRUE: allowed; 33 more rows with reason null" "$(callj pm "$(KICK $P2 2027-02-12 null true)")/$(P -c "select count(*) from deadline_changes where reason is null and new_date = old_date - 3 and entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "6/27/false/33"
eq "later kickoff, no reason, require FALSE (capture-only): saved, 33 rows with reason null" "$(callj pm "$(KICK $P2 2027-02-20 null false)")/$(P -c "select count(*) from deadline_changes where reason is null and new_date = old_date + 8 and entity_id in (select id from project_phases where project_id='$P2' union select id from project_deliverables where project_id='$P2')")" "6/27/false/33"
eq "same kickoff again (no change): 0 moved, no rows" "$(callj pm "$(KICK $P2 2027-02-20 null true)")" "0/0/false"
eq "212 still fires from a phase status change on a programme row (last phase completed -> onboarding completed) and 217 logs it" "$(run service_role "update project_phases set status='completed' where project_id='$P2' and phase_number=6;")/$(col "projects where id='$P2'" "onboarding_status")/$(P -c "select count(*) from status_events where to_status='completed' and entity_id=(select id from project_phases where project_id='$P2' and phase_number=6)")" "ok/completed/1"
run service_role "update project_phases set status='planned' where project_id='$P2' and phase_number=6;" >/dev/null

echo "== schedule RPC on the confirmed P2 (marketing / admin session)"
DV=$(P -c "select id from project_deliverables where project_id='$P2' and source='programme' and position=5"); DV2=$(P -c "select id from project_deliverables where project_id='$P2' and source='programme' and position=6")
SCH() { echo "select r->>'phases_moved'||'/'||(r->>'deliverables_moved') from (select public.apply_programme_dates('$P2'::uuid, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id','$1','start_date',(select start_date from project_deliverables where id='$1') + $2,'due_date',(select due_date from project_deliverables where id='$1') + $3,'day_start',(select day_start from project_deliverables where id='$1') + $2,'day_end',(select day_end from project_deliverables where id='$1') + $3))), $4, $5, ${6:-true}) r) q;"; }
DUEV=$(col "project_deliverables where id='$DV'" "due_date"); BASEV=$(col "project_deliverables where id='$DV'" "baseline_due_date")
eq "day_end LATER, no reason, require TRUE: date_change_required; nothing changed" "$(has "$(callj marketing "$(SCH $DV 0 2 null null)")" "date_change_required")/$(col "project_deliverables where id='$DV'" "due_date")" "1/$DUEV"
eq "day_end later with scope_change + note: one deliverable row carries it; baseline stays" "$(callj marketing "$(SCH $DV 0 2 "'scope_change'" "'client added a page'")")/$(P -c "select count(*) from deadline_changes where entity_id='$DV' and reason='scope_change' and note='client added a page' and recorded_by='$(uid_of 6)' and new_date=old_date+2")/$(col "project_deliverables where id='$DV'" "baseline_due_date::text")" "0/1/1/$BASEV"
eq "day_end EARLIER, no reason: allowed and logged with reason null" "$(callj admin "$(SCH $DV 0 -1 null null)")/$(P -c "select count(*) from deadline_changes where entity_id='$DV' and reason is null and new_date=old_date-1")" "0/1/1"
BEFOREN=$(P -c "select count(*) from deadline_changes where entity_id='$DV2'"); ST=$(col "project_deliverables where id='$DV2'" "start_date")
eq "day_start ONLY (due date unchanged): no reason needed; start_date and day_start move; no due-date change so no log row" "$(callj marketing "$(SCH $DV2 1 0 null null)")/$(P -c "select count(*) from deadline_changes where entity_id='$DV2'")/$(col "project_deliverables where id='$DV2'" "(start_date=date '$ST'+1)::text")" "0/1/$BEFOREN/true"
eq "require FALSE (capture-only): a later day_end without reason is saved and logged null" "$(callj marketing "$(SCH $DV 0 3 null null false)")/$(P -c "select count(*) from deadline_changes where entity_id='$DV' and reason is null and new_date=old_date+3")" "0/1/1"
NUL0=$(P -c "select count(*) from deadline_changes where entity_id='$DV2' and reason is null")
eq "settings do not leak: apply_programme_dates then a plain update in the SAME transaction -> second row reason null" "$(run marketing "select public.apply_programme_dates('$P2'::uuid, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id','$DV2','start_date',(select start_date from project_deliverables where id='$DV2'),'due_date',(select due_date from project_deliverables where id='$DV2')+1))), 'internal', 'x', true); update project_deliverables set due_date = due_date + 1 where id='$DV2';")/$(P -c "select count(*) filter (where reason='internal')||'/'||(count(*) filter (where reason is null) - $NUL0) from deadline_changes where entity_id='$DV2'")" "ok/1/1"
eq "BEFORE confirmation (P3, unconfirmed): a schedule patch writes no log row and no baseline" "$(callj admin "select public.apply_programme_dates('$P3'::uuid, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id',(select id from project_deliverables where project_id='$P3' limit 1),'start_date','2027-03-01','due_date','2027-03-09','day_start',2,'day_end',9))), null, null, true)->>'deliverables_moved';")/$(P -c "select count(*) from deadline_changes where entity_id in (select id from project_deliverables where project_id='$P3')")/$(col "project_deliverables where project_id='$P3'" "count(baseline_due_date)")" "1/0/0"
eq "a patch for another project's row (P2 row sent to P3): patch_target_not_found" "$(has "$(callj admin "select public.apply_programme_dates('$P3'::uuid, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id','$DV','start_date','2027-03-01','due_date','2027-03-09'))), null, null, true)::text;")" "patch_target_not_found")" 1

echo "== a row that gets its FIRST date after confirmation takes it as baseline (undated confirmed row)"
UND=$(P -c "select id from project_deliverables where project_id='$P2' and source='programme' and position=7")
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
begin; set local app.baseline_correction = 'on';
update project_deliverables set start_date=null, due_date=null, baseline_due_date=null where id='$UND';
commit;
delete from deadline_changes where entity_id='$UND';
SQL
eq "baseline of an undated confirmed row is null; the RPC dates it: baseline = the new due date, no log row for the first date" "$(col "project_deliverables where id='$UND'" "coalesce(baseline_due_date::text,'null')")/$(callj marketing "select public.apply_programme_dates('$P2'::uuid, jsonb_build_object('deliverables', jsonb_build_array(jsonb_build_object('id','$UND','start_date','2027-04-01','due_date','2027-04-05'))), null, null, true)->>'deliverables_moved';")/$(col "project_deliverables where id='$UND'" "baseline_due_date")/$(P -c "select count(*) from deadline_changes where entity_id='$UND' and old_date is null")" "null/1/2027-04-05/0"

echo "== correct_baseline on programme rows"
PHP2=$(P -c "select id from project_phases where project_id='$P2' and phase_number=2"); DP3=$(P -c "select id from project_deliverables where project_id='$P3' limit 1"); MAN=$(P -c "select id from project_deliverables where source='manual' and project_id='$P1' limit 1")
OLDB=$(col "project_deliverables where id='$DV'" "baseline_due_date")
eq "pm corrects a programme DELIVERABLE baseline (confirmed programme): baseline moves, due_date untouched, logged baseline_correction" "$(run pm "select correct_baseline('project_deliverable','$DV','2027-03-31','kickoff typo');")/$(col "project_deliverables where id='$DV'" "baseline_due_date")/$(P -c "select count(*) from deadline_changes where entity_type='project_deliverable' and entity_id='$DV' and reason='baseline_correction' and note='kickoff typo' and old_date='$OLDB' and new_date='2027-03-31' and recorded_by='$(uid_of 3)'")" "ok/2027-03-31/1"
eq "pm corrects a programme PHASE baseline" "$(run pm "select correct_baseline('project_phase','$PHP2','2027-03-15','kickoff typo');")/$(col "project_phases where id='$PHP2'" "baseline_due_date")" "ok/2027-03-15"
eq "plain baseline update on a programme row afterwards is reverted (flag did not leak)" "$(run service_role "update project_deliverables set baseline_due_date='2031-01-01' where id='$DV';")/$(col "project_deliverables where id='$DV'" "baseline_due_date")" "ok/2027-03-31"
eq "UNCONFIRMED programme (P3): kickoff_not_confirmed" "$(has "$(run pm "select correct_baseline('project_deliverable','$DP3','2027-03-31','x');")" "kickoff_not_confirmed")" 1
eq "manual deliverable: invalid_entity_type (no baseline)" "$(has "$(run pm "select correct_baseline('project_deliverable','$MAN','2027-03-31','x');")" "invalid_entity_type")" 1
eq "developer refused; note required; unknown id" "$(has "$(run developer "select correct_baseline('project_phase','$PHP2','2027-03-15','x');")" "not_permitted")/$(has "$(run pm "select correct_baseline('project_phase','$PHP2','2027-03-15',' ');")" "note_required")/$(has "$(run pm "select correct_baseline('project_deliverable','a0000000-0000-0000-0000-0000000000aa','2027-03-15','x');")" "entity_not_found")" "1/1/1"
TPH=$(P -c "select id from project_phases where project_id='$PT' limit 1")
eq "test programme: a pm cannot correct it (entity_not_found), the Test User super_admin can" "$(has "$(run pm "select correct_baseline('project_phase','$TPH','2027-03-15','x');")" "entity_not_found")/$(run tuadmin "select correct_baseline('project_phase','$TPH','2027-03-15','x');")" "1/ok"
eq "519-visible: phase 1 baseline can be corrected too" "$(run admin "select correct_baseline('project_phase',(select id from project_phases where project_id='$P2' and phase_number=1),'2027-03-01','phase 1 fix');")" ok

echo "== decide_deadline_change on programme deliverable rows (baseline read for project_deliverable)"
DVR=$(P -c "select id from deadline_changes where entity_id='$DV' and reason='scope_change' order by id desc limit 1")
eq "the scope_change row (logged by marketing id 6 on 2026-... before the 2027 baseline) is excusable: approve works (needs the deliverable baseline)" "$(has "$(run pm "select decide_deadline_change($DVR,'approve');")" "own_project")/$(run pm2 "select decide_deadline_change($DVR,'approve','ok');")/$(P -c "select decision from deadline_changes where id=$DVR")" "1/ok/approve"
DK=$(P -c "select id from deadline_changes where entity_type='project_deliverable' and reason='client_delay' and entity_id in (select id from project_deliverables where project_id='$P2') order by id limit 1")
eq "a kickoff-logged client_delay row of a deliverable: acknowledge refused if excusable, approve ok (reason_set_at before the baseline day)" "$(has "$(run pm2 "select decide_deadline_change($DK,'acknowledge');")" "wrong_pairing")/$(run pm2 "select decide_deadline_change($DK,'approve');")" "1/ok"
eq "a null-reason programme row is not decidable until a reason is added" "$(has "$(run pm2 "select decide_deadline_change((select id from deadline_changes where entity_id='$DV' and reason is null order by id limit 1),'acknowledge');")" "not_decidable")" 1

echo "== RLS and ACLs"
cnt() { SEL "$1" "select count(*) from deadline_changes where entity_type='project_deliverable' $2;"; }
PTIDS="select id from project_deliverables where project_id='$PT'"
TOT=$(P -c "select count(*) from deadline_changes where entity_type='project_deliverable' and entity_id not in ($PTIDS)")
eq "pm sees every programme-deliverable row of real programmes" "$(cnt pm "")" "$TOT"
run service_role "update project_deliverables set due_date = due_date + 1 where project_id='$PT' and position=1;" >/dev/null
eq "  ... and none of the test programme's (admin included); the Test User super_admin sees them" "$(cnt admin "and entity_id in ($PTIDS)")/$(cnt tuadmin "and entity_id in ($PTIDS)")" "0/$(P -c "select count(*) from deadline_changes where entity_id in ($PTIDS)")"
eq "hr / marketing / client read nothing" "$(cnt hr "")/$(cnt marketing "")/$(cnt client "")" "0/0/0"
for fn in programme_kickoff_confirmed programme_effective_role programme_dates_later apply_programme_dates apply_programme_kickoff projects_kickoff_confirmed_guard; do
  eq "$fn: no PUBLIC, no anon; authenticated + service_role execute" "$(P -c "select ((proacl::text ~ '(^\{|,)=X') or has_function_privilege('anon', oid, 'execute'))::text||'/'||(has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute'))::text from pg_proc where proname='$fn'")" "false/true"
done
eq "programme_write_dates (internal worker, skips role checks): service_role only; NOT authenticated, anon or PUBLIC" "$(P -c "select (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute') or (proacl::text ~ '(^\{|,)=X'))::text||'/'||has_function_privilege('service_role', oid, 'execute')::text from pg_proc where proname='programme_write_dates'")" "false/true"
eq "authenticated cannot call programme_write_dates (permission denied)" "$(has "$(run admin "select public.programme_write_dates('$P2'::uuid, '{}'::jsonb, null, null);")" "permission denied")" 1
eq "SECURITY DEFINER: both RPCs, helpers and the worker = true; the guard = false" "$(P -c "select string_agg(proname||'='||prosecdef::text, ',' order by proname) from pg_proc where proname in ('apply_programme_dates','apply_programme_kickoff','programme_write_dates','programme_kickoff_confirmed','programme_effective_role','programme_dates_later','projects_kickoff_confirmed_guard')")" "apply_programme_dates=true,apply_programme_kickoff=true,programme_dates_later=true,programme_effective_role=true,programme_kickoff_confirmed=true,programme_write_dates=true,projects_kickoff_confirmed_guard=false"
eq "the four replaced 219 functions keep their ACL (no PUBLIC / anon; authenticated + service_role)" "$(P -c "select count(*) from pg_proc where proname in ('set_baseline_due_date','log_deadline_change','correct_baseline','decide_deadline_change') and not ((proacl::text ~ '(^\{|,)=X') or has_function_privilege('anon', oid, 'execute')) and has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute')")" 4

echo "== chain without extra: 219 behaviour for tasks / tickets untouched"
eq "task and ticket baselines still behave as in 219 (set once; revert)" "$(run service_role "insert into tasks (id, project_id, title, status, due_date) values ('a0000000-0000-0000-0000-0000000000f1','$P1','t','open','2027-09-01'); update tasks set baseline_due_date='2031-01-01', due_date='2027-09-05' where id='a0000000-0000-0000-0000-0000000000f1';")/$(col "tasks where id='a0000000-0000-0000-0000-0000000000f1'" "baseline_due_date")/$(dcn task tasks $P1)" "ok/2027-09-01/1"

echo "== verbatim rollback (restores 219's exact function texts)"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/221_programme_kickoff_baseline.sql" | sed '1d;$d' | sed -e 's/^-- //' -e 's/^--$//' > "$S/rollback221.sql"
echo "rollback lines: $(grep -c . "$S/rollback221.sql")"
P -v ON_ERROR_STOP=1 -f "$S/rollback221.sql" >/dev/null 2>"$S/errrb221.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb221.txt")"
eq "pg_get_functiondef of the four functions after rollback = their 219 definitions (md5 over all four)" "$(P -c "$DEFS")" "$DEF219"
eq "no 221 object left (functions, triggers, columns)" "$(P -c "select count(*) from pg_proc where proname in ('apply_programme_kickoff','apply_programme_dates','programme_write_dates','programme_dates_later','programme_effective_role','programme_kickoff_confirmed','projects_kickoff_confirmed_guard')")/$(P -c "select count(*) from pg_trigger where tgname in ('project_deliverables_set_baseline_due_date','project_deliverables_deadline_log','projects_kickoff_confirmed_guard')")/$(P -c "select count(*) from information_schema.columns where (table_name='projects' and column_name='kickoff_confirmed_at') or (table_name='project_deliverables' and column_name='baseline_due_date')")" "0/0/0"
eq "219 objects untouched by the rollback (triggers, the table)" "$(P -c "select count(*) from pg_trigger where tgname ~ '_(set_baseline_due_date|deadline_log)$' and tgrelid::regclass::text in ('tasks','tickets','project_phases')")/$(P -c "select coalesce(to_regclass('public.deadline_changes')::text,'none')")" "6/deadline_changes"
NB=$(P -c "select count(*) from deadline_changes where entity_id='$PHP2'")
eq "after rollback a programme phase date move is skipped again (219 behaviour: not logged)" "$(run service_role "update project_phases set due_date=due_date+1 where id='$PHP2';")/$(P -c "select count(*) from deadline_changes where entity_id='$PHP2'")" "ok/$NB"
P -v ON_ERROR_STOP=1 -f "$M/221_programme_kickoff_baseline.sql" >/dev/null 2>&1 && ok "re-apply after rollback is clean" || bad "re-apply after rollback failed"
eq "  ... and it reinstates the 221 function texts" "$(P -c "$DEFS")" "$DEF221"
eq "  ... and the back-fill ran again (confirmed programmes get baselines, nothing logged by it)" "$(P -c "select count(*) from project_deliverables d join projects j on j.id=d.project_id where d.source='programme' and j.kickoff_confirmed_at is not null and d.due_date is not null and d.baseline_due_date is null")" 0

echo "== prerequisites raise"
for fn in "set_baseline_due_date()" "log_deadline_change()" "correct_baseline(text, uuid, date, text)" "decide_deadline_change(bigint, text, text)" "get_my_is_test_user()"; do
  OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; drop function public.${fn} cascade;
\i $M/221_programme_kickoff_baseline.sql
rollback;
SQL
)
  eq "221 raises without $fn" "$(echo "$OUT" | grep -c "Migration 221 needs migration")" 1
done
OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; alter table deadline_changes rename to dc_x;
\i $M/221_programme_kickoff_baseline.sql
rollback;
SQL
)
eq "221 raises without deadline_changes (migration 219)" "$(echo "$OUT" | grep -c "Migration 221 needs migration 219")" 1
eq "the prerequisite messages never mention 218" "$(grep -c "218" "$M/221_programme_kickoff_baseline.sql")" 0

echo; [ $FAIL = 0 ] && echo "ALL CHECKS PASSED" || { echo "FAILURES"; exit 1; }
