#!/usr/bin/env bash
# Migration 253 (test-data hiding on project_phases, project_deliverables, phase_programme_state) on a throwaway local Postgres (loopback TCP) built from the REAL
# chain 001-252 (extension-dependent migrations are skipped); 253 is held back until the baseline is captured, then the REAL file is applied.
# Proves: (A) the gap before 253 (role x operation matrix on a test and a non-test project), (B) it does not depend on the default key seeds, (C) after 253 no non-Test
# role sees or changes a test-project row, Test Users and the non-test project are byte-identical to before, service_role is unaffected, the milestones / tasklists compat
# views and move_task() behave the same on non-test data, the 251 guards and apply_programme_dates still work for a Test User, re-apply is a no-op (same md5), the
# post-apply check is ALL OK and goes red when a policy is weakened, the rollback restores the pre-253 matrix and 253 re-applies.
# Usage: bash _docs/task/253.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54254; FAIL=0
MIG="$D/supabase/migrations/253_phases_deliverables_state_test_hidden.sql"; DOWN="$D/supabase/rollbacks/253_down.sql"; CHECK="$D/_docs/plan/check-migration-253.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 253_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg253" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg253" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg253" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg253.log" -w start >/dev/null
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
for m in 160 181 196 201 221 246 247 248 251 252; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

# ── users, a project, programme + manual rows, a test project ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_SAD=00000000-0000-0000-0000-0000000000a2; U_PM=00000000-0000-0000-0000-0000000000a3; U_DEV=00000000-0000-0000-0000-0000000000a4
U_MKT=00000000-0000-0000-0000-0000000000a5; U_HR=00000000-0000-0000-0000-0000000000a6; U_CLI=00000000-0000-0000-0000-0000000000a7; U_TST=00000000-0000-0000-0000-0000000000a8
U_TPM=00000000-0000-0000-0000-0000000000aa; U_NUL=00000000-0000-0000-0000-0000000000ff; U_UNK=00000000-0000-0000-0000-0000000000a9
P1=11111111-0000-0000-0000-000000000001; PT=11111111-0000-0000-0000-000000000002; PT2=11111111-0000-0000-0000-000000000003
PH1=aaaaaaaa-0000-0000-0000-000000000001; PH2=aaaaaaaa-0000-0000-0000-000000000002; PH3=aaaaaaaa-0000-0000-0000-000000000003; PHM=aaaaaaaa-0000-0000-0000-000000000004; PHT=aaaaaaaa-0000-0000-0000-000000000005
DV1=bbbbbbbb-0000-0000-0000-000000000001; DVM=bbbbbbbb-0000-0000-0000-000000000002; DVT=bbbbbbbb-0000-0000-0000-000000000003
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/seed.err" <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_SAD','sad@x'),('$U_PM','pm@x'),('$U_DEV','dev@x'),('$U_MKT','mkt@x'),('$U_HR','hr@x'),('$U_CLI','cli@x'),('$U_TST','tst@x'),('$U_UNK','unk@x'),('$U_TPM','tpm@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='super_admin' where id='$U_SAD'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id='$U_DEV';
update profiles set role='marketing' where id in ('$U_MKT','$U_TST'); update profiles set role='hr' where id='$U_HR'; update profiles set role='client' where id='$U_CLI'; update profiles set role='pm' where id='$U_TPM';
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9201','Co');
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9201','Site','Content Site','active');
insert into projects (id, customer_id, name, project_type, status, is_test) values ('$PT','WRQ-CLIENT-9201','Test Site','Content Site','active', true),('$PT2','WRQ-CLIENT-9201','Test Site 2','Content Site','active', true);
insert into project_phases (id, project_id, name, source, phase_number, status) values
  ('$PH1','$P1','Phase 1','programme',1,'planned'),('$PH2','$P1','Phase 2','programme',2,'planned'),('$PH3','$P1','Phase 3','programme',3,'planned'),('$PH1'::uuid,'$P1','x','programme',1,'planned') on conflict do nothing;
insert into project_phases (id, project_id, name, source) values ('$PHM','$P1','Manual phase','manual');
insert into project_phases (id, project_id, name, source, phase_number, status) values ('$PHT','$PT','Test phase','programme',2,'planned');
insert into project_deliverables (id, project_id, name, source, phase_id, deliverable_key) values ('$DV1','$P1','Deliverable 1','programme','$PH2','dk1'),('$DVT','$PT','Test deliverable','programme','$PHT','dkt');
insert into project_deliverables (id, project_id, name, source, phase_id) values ('$DVM','$P1','Manual list','manual','$PHM');
insert into phase_programme_state (phase_id, wizard_data) values ('$PH1','{}'::jsonb),('$PHT','{}'::jsonb);
insert into onboarding_internal_deliverables (project_id, deliverable_key, status) values ('$P1','kickoff','pending');
SQL
P -c "begin; set local role service_role; update profiles set is_test_user=true where id in ('$U_TST','$U_TPM'); commit;" >/dev/null 2>>"$S/seed.err"
[ -s "$S/seed.err" ] && { bad "seed failed: $(head -3 "$S/seed.err")"; }
eq "seed: 5 programme phases + 1 manual (test project 1)" "$(P -c "select count(*) filter (where source='programme') || '/' || count(*) filter (where source='manual') from project_phases")" "4/1"
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<SQL && echo "NOTE role 'intern' accepted by profiles.role" || echo "NOTE profiles.role refuses an unknown role: the unknown-role cell is covered by the tsx check"
update profiles set role='intern' where id='$U_UNK';
SQL
# the NULL role: a user with NO profiles row ($U_NUL); get_my_role() = NULL


P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.t_try(stmt text) returns text language plpgsql as $$
declare n int;
begin
  begin execute stmt; get diagnostics n = row_count; return 'ok:' || n;
  exception when others then return 'err:' || sqlstate; end;
end $$;
grant execute on function public.t_try(text) to authenticated, service_role, anon;
SQL
# extra rows: a MANUAL phase and a MANUAL deliverable on the test project (P1 already has PHM / DVM)
PHTM=aaaaaaaa-0000-0000-0000-000000000006; DVTM=bbbbbbbb-0000-0000-0000-000000000004
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into project_phases (id, project_id, name, source) values ('$PHTM','$PT','Manual test phase','manual');
insert into project_deliverables (id, project_id, name, source, phase_id) values ('$DVTM','$PT','Manual test list','manual','$PHTM');
SQL
# per project: programme phase / manual phase / programme deliverable / manual deliverable / pps row (programme phase) / manual phase (for INSERT of a pps row)
proj() { case "$1" in P1) PRP=$PH2; MP=$PHM; DP=$DV1; DM=$DVM; PPS=$PH1; PID=$P1;; PT) PRP=$PHT; MP=$PHTM; DP=$DVT; DM=$DVTM; PPS=$PHT; PID=$PT;; esac; }
asu() { printf "begin; set local role authenticated; set local test.uid = '%s'; %s rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^(ok|err|[0-9]+$)"; }
cnt() { asu "$1" "select count(*) from $2 where $3;"; }
tr_() { asu "$1" "select public.t_try(\$q\$$2\$q\$);"; }
# explicit cell definitions (name | sql with %P% project id, %PRP% programme phase, %MP% manual phase, %DP% programme deliverable, %DM% manual deliverable, %PPS% pps phase)
CELLS=(
 "upd_ph_prog|update project_phases set status='active' where id='%PRP%'"
 "upd_ph_man|update project_phases set name='x' where id='%MP%'"
 "ins_ph_man|insert into project_phases (project_id, name, source) values ('%P%','n','manual')"
 "ins_ph_prog|insert into project_phases (project_id, name, source, phase_number, status) values ('%P%','n','programme',9,'planned')"
 "del_ph_man|delete from project_phases where id='%MP%'"
 "upd_dv_prog|update project_deliverables set status='done' where id='%DP%'"
 "upd_dv_man|update project_deliverables set name='x' where id='%DM%'"
 "ins_dv_man|insert into project_deliverables (project_id, name, source, phase_id) values ('%P%','n','manual','%MP%')"
 "del_dv_man|delete from project_deliverables where id='%DM%'"
 "upd_pps|update phase_programme_state set wizard_data='{\"a\":1}'::jsonb where phase_id='%PPS%'"
 "ins_pps|insert into phase_programme_state (phase_id, wizard_data) values ('%MP%','{}'::jsonb)"
 "del_pps|delete from phase_programme_state where phase_id='%PPS%'"
)
cellsline() { # $1 uid, $2 P1|PT
  proj "$2"; u=$1
  printf "sel_ph=%s sel_dv=%s sel_pps=%s" "$(cnt "$u" project_phases "project_id='$PID'")" "$(cnt "$u" project_deliverables "project_id='$PID'")" "$(cnt "$u" phase_programme_state "phase_id='$PPS'")"
  for c in "${CELLS[@]}"; do n=${c%%|*}; s=${c#*|}; s=${s//%PRP%/$PRP}; s=${s//%MP%/$MP}; s=${s//%DP%/$DP}; s=${s//%DM%/$DM}; s=${s//%PPS%/$PPS}; s=${s//%P%/$PID}
    printf " %s=%s" "$n" "$(tr_ "$u" "$s")"; done; echo
}
USERS="admin:$U_ADM super_admin:$U_SAD pm:$U_PM developer:$U_DEV marketing:$U_MKT hr:$U_HR client:$U_CLI test_user_marketing:$U_TST test_user_pm:$U_TPM"
matrix() { : > "$1"; for ru in $USERS; do r=${ru%%:*}; u=${ru##*:}; for p in P1 PT; do echo "$r|$p|$(cellsline "$u" "$p")" >> "$1"; done; done; }
# a non-Test user "touches" a test-project row when any read count > 0 or any write reports ok:N with N>0
gaps() { # $1 matrix file -> roles (non-Test users) that can see or change something on PT
  /usr/bin/grep '|PT|' "$1" | /usr/bin/grep -v '^test_user' | while IFS='|' read -r r p rest; do
    if echo "$rest" | /usr/bin/grep -Eq 'sel_[a-z]+=[1-9]|=ok:[1-9]'; then echo "$r"; fi; done | tr '\n' ' '; }
touched() { /usr/bin/grep "^$1|PT|" "$2" | /usr/bin/grep -oE '(sel_[a-z]+=[1-9]|[a-z_]+=ok:[1-9])' | tr '\n' ' '; }

echo; echo "== PASS A: defaults (migrations 001-252 as shipped)"
matrix "$S/A.txt"
echo "non-Test roles that can see or change a TEST-project row: $(gaps "$S/A.txt")"
for r in admin super_admin pm developer marketing hr client; do echo "  $r: $(touched $r "$S/A.txt")"; done
echo "  Test Users (expected full access): test_user_marketing: $(touched test_user_marketing "$S/A.txt")"
echo "  test_user_pm: $(touched test_user_pm "$S/A.txt")"
echo "  (non-test project P1 for comparison) marketing: $(/usr/bin/grep '^marketing|P1|' "$S/A.txt" | /usr/bin/grep -oE '(sel_[a-z]+=[1-9]|[a-z_]+=ok:[1-9])' | tr '\n' ' ')"
eq "A: marketing reads project_phases / project_deliverables / phase_programme_state rows of the TEST project" "$(/usr/bin/grep -c '^marketing|PT|sel_ph=[1-9] sel_dv=[1-9] sel_pps=[1-9]' "$S/A.txt")" "1"
eq "A: admin, super_admin, pm and developer read the TEST project's phases and deliverables (SELECT is role-based only)" "$(/usr/bin/grep -E '^(admin|super_admin|pm|developer)\|PT\|sel_ph=[1-9] sel_dv=[1-9]' "$S/A.txt" | wc -l | tr -d ' ')" "4"
eq "A: hr and client read nothing (no SELECT policy for them), test or not" "$(/usr/bin/grep -E '^(hr|client)\|' "$S/A.txt" | /usr/bin/grep -c 'sel_ph=0 sel_dv=0 sel_pps=0')" "4"
eq "A: marketing writes a TEST-project programme deliverable and wizard state (keys held by default)" "$(/usr/bin/grep '^marketing|PT|' "$S/A.txt" | /usr/bin/grep -c 'upd_dv_prog=ok:1.*upd_pps=ok:1')" "1"
eq "A: pm writes the TEST project's MANUAL phase and deliverable (projects.manage_milestones / manage_tasklists)" "$(/usr/bin/grep '^pm|PT|' "$S/A.txt" | /usr/bin/grep -c 'upd_ph_man=ok:1.*upd_dv_man=ok:1')" "1"

echo; echo "== PASS B: worst case — every role granted every programme + milestone/tasklist key (shows the gap does not depend on the default seeds)"
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/keys.err" <<'SQL'
alter table role_permissions disable trigger user;
update role_permissions set scope='all' where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data','projects.manage_milestones','projects.manage_tasklists') and role in ('pm','developer','marketing','hr','client');
alter table role_permissions enable trigger user;
SQL
[ -s "$S/keys.err" ] && echo "NOTE key flip: $(head -2 "$S/keys.err")"
matrix "$S/B.txt"
echo "non-Test roles that can see or change a TEST-project row: $(gaps "$S/B.txt")"
for r in pm developer marketing hr client; do echo "  $r: $(touched $r "$S/B.txt")"; done
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
alter table role_permissions disable trigger user;
update role_permissions set scope='none' where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data','projects.manage_milestones','projects.manage_tasklists') and role in ('developer','hr','client');
update role_permissions set scope='none' where action in ('programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data') and role='pm';
update role_permissions set scope='none' where action in ('projects.manage_milestones','projects.manage_tasklists') and role='marketing';
alter table role_permissions enable trigger user;
SQL

# baseline for the before/after comparison: the matrix after the key flips were put back (must equal pass A)
matrix "$S/A2.txt"
eq "baseline: restoring the keys after pass B gives back the pass-A matrix" "$(diff "$S/A.txt" "$S/A2.txt" | wc -l | tr -d ' ')" "0"

# ── extra before/after probes: compat views, move_task, apply_programme_dates, the 251 guard bypass ──
T1=cccccccc-0000-0000-0000-000000000001
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/task.err" <<SQL
insert into tasks (id, project_id, title, deliverable_id) values ('$T1','$P1','probe task','$DVM');
SQL
[ -s "$S/task.err" ] && bad "task seed failed: $(head -2 "$S/task.err")"
probes() { # $1 = output file
  : > "$1"
  for ru in "pm:$U_PM" "marketing:$U_MKT" "developer:$U_DEV" "admin:$U_ADM" "test_user_marketing:$U_TST" "test_user_pm:$U_TPM"; do r=${ru%%:*}; u=${ru##*:}
    echo "$r|views|P1 milestones=$(cnt "$u" milestones "project_id='$P1'") tasklists=$(cnt "$u" tasklists "project_id='$P1'") | PT milestones=$(cnt "$u" milestones "project_id='$PT'") tasklists=$(cnt "$u" tasklists "project_id='$PT'")" >> "$1"
    echo "$r|rpc_dates_P1|$(asu "$u" "select public.t_try(\$q\$select apply_programme_dates('$P1'::uuid, '{}'::jsonb, null, null, true)\$q\$);")" >> "$1"
    echo "$r|rpc_dates_PT|$(asu "$u" "select public.t_try(\$q\$select apply_programme_dates('$PT'::uuid, '{}'::jsonb, null, null, true)\$q\$);")" >> "$1"
    echo "$r|guard_bypass_programme_name_PT|$(tr_ "$u" "update project_phases set name='bypass' where id='$PHT'")" >> "$1"
    echo "$r|guard_bypass_programme_name_P1|$(tr_ "$u" "update project_phases set name='bypass' where id='$PH2'")" >> "$1"
    echo "$r|guard_bypass_deliv_PT|$(tr_ "$u" "update project_deliverables set name='bypass' where id='$DVT'")" >> "$1"
  done
  echo "service_role|move_task_P1|$(printf "begin; set local role service_role; select public.t_try(\$q\$select * from move_task('$T1','$DVM',null,null,null)\$q\$); select deliverable_id::text from tasks where id='$T1'; rollback;\n" | P 2>&1 | /usr/bin/grep -E "^(ok|err|[0-9a-f-]{36})" | tr '\n' ' ')" >> "$1"
  echo "service_role|svc_rows|$(printf "begin; set local role service_role; select (select count(*) from project_phases)||'/'||(select count(*) from project_deliverables)||'/'||(select count(*) from phase_programme_state)||'/'||(select count(*) from milestones)||'/'||(select count(*) from tasklists); rollback;\n" | P 2>&1 | /usr/bin/grep -E '^[0-9]+/')" >> "$1"
}
# pm gets programme.reschedule for the probes only (default is none), so apply_programme_dates is allowed for pm and for a Test User acting as pm; restored after the second probe run
P -c "alter table role_permissions disable trigger user; update role_permissions set scope='all' where role='pm' and action='programme.reschedule'; alter table role_permissions enable trigger user" >/dev/null
probes "$S/probe_before.txt"
P -c "alter table role_permissions disable trigger user; update role_permissions set scope='none' where role='pm' and action='programme.reschedule'; alter table role_permissions enable trigger user" >/dev/null
echo "-- probes before 253:"; /usr/bin/grep -E "^(pm|test_user_pm|service_role)\|" "$S/probe_before.txt" | cut -c1-200
snapp() { P -c "select md5(coalesce((select string_agg(tablename||policyname||cmd||permissive||coalesce(qual,'')||coalesce(with_check,''), '|' order by tablename, policyname) from pg_policies where schemaname='public' and tablename in ('project_phases','project_deliverables','phase_programme_state')),'') || coalesce((select pg_get_functiondef(p.oid) from pg_proc p where proname='is_test_phase'),'-'))"; }
SNAP0=$(snapp)

echo; echo "== PASS C: the REAL migration 253"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/apply.err" && ok "253 applies" || bad "253 failed: $(head -3 "$S/apply.err")"
matrix "$S/C.txt"
echo "non-Test roles that can see or change a TEST-project row: [$(gaps "$S/C.txt")]"
eq "C: no non-Test role (admin, super_admin, pm, developer, marketing, hr, client) sees or changes anything on the test project" "$(gaps "$S/C.txt" | tr -d ' ')" ""
eq "C: Test Users: their test-project cells are byte-identical to before 253" "$(diff <(/usr/bin/grep '^test_user.*|PT|' "$S/A2.txt") <(/usr/bin/grep '^test_user.*|PT|' "$S/C.txt") | wc -l | tr -d ' ')" "0"
eq "C: the NON-test project is byte-identical to before 253 for every role and cell" "$(diff <(/usr/bin/grep '|P1|' "$S/A2.txt") <(/usr/bin/grep '|P1|' "$S/C.txt") | wc -l | tr -d ' ')" "0"
eq "C: Test User cells are non-empty and full-access (sanity: they still read 2/2/1 and write)" "$(/usr/bin/grep -c '^test_user.*|PT|sel_ph=2 sel_dv=2 sel_pps=1 upd_ph_prog=ok:1' "$S/C.txt")" "2"
eq "C: service_role reads and writes the test project's rows" "$(printf "begin; set local role service_role; select public.t_try(\$q\$update project_phases set name='y' where id='$PHT'\$q\$), public.t_try(\$q\$update phase_programme_state set wizard_data='{\"b\":1}'::jsonb where phase_id='$PHT'\$q\$), public.t_try(\$q\$update project_deliverables set name='y' where id='$DVT'\$q\$); rollback;\n" | P 2>&1 | /usr/bin/grep -E '^ok')" "ok:1|ok:1|ok:1"
P -c "alter table role_permissions disable trigger user; update role_permissions set scope='all' where role='pm' and action='programme.reschedule'; alter table role_permissions enable trigger user" >/dev/null
probes "$S/probe_after.txt"
P -c "alter table role_permissions disable trigger user; update role_permissions set scope='none' where role='pm' and action='programme.reschedule'; alter table role_permissions enable trigger user" >/dev/null
eq "C: compat views milestones / tasklists, apply_programme_dates and the 251 guard bypass: Test Users and non-test data identical before and after (only the test-project view counts of non-Test users change)" \
  "$(diff <(/usr/bin/grep -vE '^(pm|marketing|developer|admin)\|(views|rpc_dates_PT|guard_bypass_programme_name_PT|guard_bypass_deliv_PT)\|' "$S/probe_before.txt") <(/usr/bin/grep -vE '^(pm|marketing|developer|admin)\|(views|rpc_dates_PT|guard_bypass_programme_name_PT|guard_bypass_deliv_PT)\|' "$S/probe_after.txt") | wc -l | tr -d ' ')" "0"
eq "C: non-Test users: P1 milestones/tasklists view counts unchanged" "$(diff <(/usr/bin/grep -E '^(pm|marketing|developer|admin)\|views\|' "$S/probe_before.txt" | sed 's/ | PT.*//') <(/usr/bin/grep -E '^(pm|marketing|developer|admin)\|views\|' "$S/probe_after.txt" | sed 's/ | PT.*//') | wc -l | tr -d ' ')" "0"
eq "C: non-Test users: the views show 0 test-project rows after 253 (and showed >0 before)" "$(/usr/bin/grep -E '^(pm|marketing|developer|admin)\|views\|' "$S/probe_after.txt" | /usr/bin/grep -c 'PT milestones=0 tasklists=0')/$(/usr/bin/grep -E '^(pm|marketing|developer|admin)\|views\|' "$S/probe_before.txt" | /usr/bin/grep -vc 'PT milestones=0 tasklists=0')" "4/4"
eq "C: Test Users see the test project's milestones/tasklists through the views" "$(/usr/bin/grep -E '^test_user.*\|views\|' "$S/probe_after.txt" | /usr/bin/grep -vc 'PT milestones=0 tasklists=0')" "2"
eq "C: move_task() (service_role, SECURITY DEFINER) behaves the same" "$(/usr/bin/grep '^service_role|move_task_P1|' "$S/probe_before.txt")" "$(/usr/bin/grep '^service_role|move_task_P1|' "$S/probe_after.txt")"
echo "   move_task result: $(/usr/bin/grep '^service_role|move_task_P1|' "$S/probe_after.txt")"
echo "   apply_programme_dates, Test User on the test project: $(/usr/bin/grep '^test_user_pm|rpc_dates_PT|' "$S/probe_after.txt")"
echo "   guard bypass, Test User on the test project: $(/usr/bin/grep '^test_user_marketing|guard_bypass_programme_name_PT|' "$S/probe_after.txt") ; non-Test marketing on a real project: $(/usr/bin/grep '^marketing|guard_bypass_programme_name_P1|' "$S/probe_after.txt")"
eq "C: apply_programme_dates is still callable by a Test User on a test project (a result, not not_permitted)" "$(/usr/bin/grep '^test_user_pm|rpc_dates_PT|' "$S/probe_after.txt" | cut -d'|' -f3)" "ok:1"
eq "C: the 251 guard still lets a Test User change a guarded column on a test project" "$(/usr/bin/grep '^test_user_marketing|guard_bypass_programme_name_PT|' "$S/probe_after.txt" | cut -d'|' -f3)" "ok:1"
eq "C: the 251 guard result for a non-Test user on a real project is unchanged by 253" "$(/usr/bin/grep '^marketing|guard_bypass_programme_name_P1|' "$S/probe_before.txt")" "$(/usr/bin/grep '^marketing|guard_bypass_programme_name_P1|' "$S/probe_after.txt")"
eq "C: is_test_phase() is not executable by anon / public, is by authenticated" "$(P -c "select (not has_function_privilege('anon','public.is_test_phase(uuid)','EXECUTE'))::text || (has_function_privilege('authenticated','public.is_test_phase(uuid)','EXECUTE'))::text")" "truetrue"

CHK=$(P -f "$CHECK" | /usr/bin/grep -E "^99\|"); eq "post-apply check SQL" "$CHK" "99|ALL OK|t|"
P -c "alter policy project_deliverables_test_hidden on project_deliverables using (true)" >/dev/null
eq "post-apply check goes red when a policy is weakened (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)" "f"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "post-apply check row 9 is true with the real helper (test phase PHT -> true, real phases -> false)" "$(P -f "$CHECK" | /usr/bin/grep -E '^9\|' | cut -d'|' -f3)" "t"
P -c "create or replace function public.is_test_phase(p_phase_id uuid) returns boolean language sql stable security definer set search_path = public as \$\$ select coalesce(null::boolean, false) \$\$" >/dev/null
eq "post-apply check goes red when the helper always returns false (negative test; the old pattern row 6 alone would still pass)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)/$(P -f "$CHECK" | /usr/bin/grep -E '^9\|' | cut -d'|' -f3)" "f/f"
P -c "create or replace function public.is_test_phase(p_phase_id uuid) returns boolean language sql stable security definer set search_path = public as \$\$ select coalesce((select true), false) \$\$" >/dev/null
eq "post-apply check goes red when the helper always returns true (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^9\|' | cut -d'|' -f3)" "f"
P -c "revoke execute on function public.is_test_phase(uuid) from authenticated" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
SNAP1=$(snapp)
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "re-apply succeeds" || bad "re-apply failed"
eq "re-apply is a no-op (policies + function, same md5)" "$(snapp)" "$SNAP1"
eq "post-apply check is ALL OK again after the re-apply (it also repaired the weakened policy)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|')" "99|ALL OK|t|"
matrix "$S/C2.txt"
eq "after the re-apply the matrix equals pass C" "$(diff "$S/C.txt" "$S/C2.txt" | wc -l | tr -d ' ')" "0"

P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
matrix "$S/R.txt"
eq "rollback: the matrix equals the pre-253 matrix" "$(diff "$S/A2.txt" "$S/R.txt" | wc -l | tr -d ' ')" "0"
eq "rollback: the policies and the helper are gone (md5 equals the pre-253 snapshot)" "$(snapp)" "$SNAP0"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback is idempotent" || bad "second rollback failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "253 re-applies after the rollback" || bad "re-apply after rollback failed"
eq "post-apply check ALL OK after rollback + re-apply" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|')" "99|ALL OK|t|"

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
