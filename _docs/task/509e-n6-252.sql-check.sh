#!/usr/bin/env bash
# Task 509e N6 — migration 252 (restrictive test-data policy on onboarding_internal_deliverables) on a throwaway local Postgres (loopback TCP) built from
# the REAL chain 001-251 (extension-dependent migrations fail and are skipped). 252 is held back until the baseline is captured.
# Proves: (1) before 252 a non-Test User key holder reads and writes oi rows of a test project (the gap), (2) after 252 they cannot (admin, pm, marketing
# with the key), a Test User can, (3) non-test projects behave exactly as before (read, insert, update, delete per role), (4) service_role bypasses,
# (5) the post-apply check SQL is ALL OK, (6) re-apply is a no-op, (7) the rollback restores the pre-252 state and 252 re-applies.
# Usage: bash _docs/task/509e-n6-252.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54252; FAIL=0
MIG="$D/supabase/migrations/252_oi_test_data_policy.sql"; DOWN="$D/supabase/rollbacks/252_down.sql"; CHECK="$D/_docs/plan/check-migration-252.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 252_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg252" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg252" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg252" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg252.log" -w start >/dev/null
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
for m in 160 181 196 201 221 246 247 248 251; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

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

# ── an oi row per project; a non-test PM-like key holder, a Test User with the key ──
# keys: programme.update_deliverables defaults to marketing (and admin/super_admin/pm hold it through the seeds); U_TST = marketing + Test User.
P -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into onboarding_internal_deliverables (project_id, deliverable_key, status) values ('$PT','kickoff','pending');
SQL
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.t_try(stmt text) returns text language plpgsql as $$
declare n int;
begin
  begin execute stmt; get diagnostics n = row_count; return 'ok:' || n;
  exception when others then return 'err:' || sqlstate; end;
end $$;
grant execute on function public.t_try(text) to authenticated, service_role, anon;
SQL
one() { printf "begin; set local role authenticated; set local test.uid = '%s'; select public.t_try(\$q\$%s\$q\$); rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^(ok|err):"; }
sees() { printf "begin; set local role authenticated; set local test.uid = '%s'; select count(*) from onboarding_internal_deliverables where project_id='%s'; rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^[0-9]+$"; }
# result of an UPDATE / INSERT / DELETE as a user: rows affected (ok:N) or the error class
upd() { one "$1" "update onboarding_internal_deliverables set status='done', updated_at=now() where project_id='$2'"; }
ins() { one "$1" "insert into onboarding_internal_deliverables (project_id, deliverable_key, status) values ('$2','ins_$3','pending')"; }
del() { one "$1" "delete from onboarding_internal_deliverables where project_id='$2'"; }
USERS="admin:$U_ADM super_admin:$U_SAD pm:$U_PM developer:$U_DEV marketing:$U_MKT hr:$U_HR client:$U_CLI test_user_marketing:$U_TST"
matrix() { : > "$1"; for ru in $USERS; do r=${ru%%:*}; u=${ru##*:}; for p in "$P1" "$PT"; do
  echo "$r|$p|read=$(sees "$u" "$p")|upd=$(upd "$u" "$p")|ins=$(ins "$u" "$p" "$r")|del=$(del "$u" "$p")" >> "$1"; done; done; }

matrix "$S/before.txt"
eq "before 252: a non-Test marketing key holder reads the TEST project's oi row (the gap)" "$(/usr/bin/grep '^marketing|'$PT "$S/before.txt" | /usr/bin/grep -c 'read=1|upd=ok:1|ins=ok:1')" "1"
eq "before 252: pm / admin read the test project's oi row too" "$(/usr/bin/grep -E '^(pm|admin)\|'$PT "$S/before.txt" | /usr/bin/grep -c 'read=1')" "2"
eq "before 252: no restrictive policy on oi" "$(P -c "select count(*) from pg_policies where tablename='onboarding_internal_deliverables' and permissive='RESTRICTIVE'")" "0"

P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/apply.err" && ok "252 applies" || bad "252 failed: $(head -3 "$S/apply.err")"
matrix "$S/after.txt"
eq "after 252: marketing (key holder, not Test User) sees 0 oi rows on the test project" "$(/usr/bin/grep '^marketing|'$PT "$S/after.txt" | /usr/bin/grep -c 'read=0|')" "1"
eq "after 252: marketing cannot update, insert or delete on the test project (0 rows / RLS error)" "$(/usr/bin/grep '^marketing|'$PT "$S/after.txt" | /usr/bin/grep -c 'upd=ok:0|ins=err:42501|del=ok:0')" "1"
eq "after 252: admin, super_admin and pm are hidden from the test project's oi too" "$(/usr/bin/grep -E '^(admin|super_admin|pm)\|'$PT "$S/after.txt" | /usr/bin/grep -c 'read=0|upd=ok:0|ins=err:42501|del=ok:0')" "3"
eq "after 252: a Test User with the key reads, updates, inserts and deletes on the test project" "$(/usr/bin/grep '^test_user_marketing|'$PT "$S/after.txt" | /usr/bin/grep -c 'read=1|upd=ok:1|ins=ok:1|del=ok:1')" "1"
eq "after 252: non-test project rows are exactly as before, for every role (diff of the two matrices on the non-test project)" "$(diff <(/usr/bin/grep "|$P1|" "$S/before.txt") <(/usr/bin/grep "|$P1|" "$S/after.txt") | wc -l | tr -d ' ')" "0"
eq "after 252: the non-test project still works for a key holder (marketing read + update)" "$(/usr/bin/grep '^marketing|'$P1 "$S/after.txt" | /usr/bin/grep -c 'read=1|upd=ok:1')" "1"
eq "after 252: roles without the key still cannot write on the non-test project (developer, hr, client)" "$(/usr/bin/grep -E '^(developer|hr|client)\|'$P1 "$S/after.txt" | /usr/bin/grep -c 'upd=ok:0')" "3"
eq "service_role still reads and writes the test project's oi row" "$(printf "begin; set local role service_role; select public.t_try(\$q\$update onboarding_internal_deliverables set status='done' where project_id='$PT'\$q\$); rollback;\n" | P 2>&1 | /usr/bin/grep -E '^(ok|err):')" "ok:1"
eq "service_role still sees both oi rows" "$(printf "begin; set local role service_role; select count(*) from onboarding_internal_deliverables; rollback;\n" | P 2>&1 | /usr/bin/grep -E '^[0-9]+$')" "2"

CHK=$(P -f "$CHECK" | /usr/bin/grep -E "^99\|"); eq "post-apply check SQL" "$CHK" "99|ALL OK|t|"
P -c "alter table onboarding_internal_deliverables disable row level security" >/dev/null
eq "post-apply check goes red when RLS is off (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)" "f"
P -c "alter table onboarding_internal_deliverables enable row level security" >/dev/null
P -c "alter policy onboarding_internal_deliverables_test_hidden on onboarding_internal_deliverables using (true)" >/dev/null
eq "post-apply check goes red when the policy is weakened (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)" "f"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
SNAP1=$(P -c "select md5(string_agg(policyname||cmd||permissive||coalesce(qual,'')||coalesce(with_check,''), '|' order by policyname)) from pg_policies where tablename='onboarding_internal_deliverables'")
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "re-apply succeeds" || bad "re-apply failed"
eq "re-apply is a no-op (policy set unchanged)" "$(P -c "select md5(string_agg(policyname||cmd||permissive||coalesce(qual,'')||coalesce(with_check,''), '|' order by policyname)) from pg_policies where tablename='onboarding_internal_deliverables'")" "$SNAP1"
eq "post-apply check is ALL OK again after the re-apply" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|')" "99|ALL OK|t|"

P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
matrix "$S/rolled.txt"
eq "rollback: the oi matrix equals the pre-252 matrix" "$(diff "$S/before.txt" "$S/rolled.txt" | wc -l | tr -d ' ')" "0"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback is idempotent" || bad "second rollback failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "252 re-applies after the rollback" || bad "re-apply after rollback failed"

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
