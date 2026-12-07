#!/bin/bash
# Task 529 — migration 227 (improvements register + scorecard_snapshots) and manual 227b (pg_cron job) on a throwaway local Postgres 17
# (loopback TCP, no unix socket), real chain 001–225 replayed over Supabase stubs. Covers: own-only inserts and is_test from the trigger,
# the read matrix (staff / Test User / client / service_role), no session update or delete, both RPCs and every named error, PUBLIC /
# anon ACLs, the A2 check constraint, the update guard backstop, frozen-snapshot immutability (service_role included, truncate revoked),
# the R18 / frozen constraints, 227b fail-loud + Vault-only command + re-run, 227 re-run and the verbatim rollback.
# Usage: bash _docs/task/529-improvements-snapshots.sql-check.sh <fresh-empty-dir>   (stops the cluster at the end; deletes nothing)
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54627
W="$(cd "$(dirname "$0")/../.." && pwd)"
$B/initdb -D "$R/pg" -U "$(whoami)" >/dev/null || exit 1
$B/pg_ctl -D "$R/pg" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$R/pg.log" -w start >/dev/null || exit 1
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
Q <<'SQL' >/dev/null
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_admin nologin; create role authenticator nologin; create role supabase_auth_admin nologin;
create schema auth; create schema storage; create schema extensions; create schema vault;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now(), email_confirmed_at timestamptz, encrypted_password text, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create publication supabase_realtime;
create schema cron; create table cron.job (jobid serial, jobname text, schedule text, command text);
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
create table vault.secrets (id uuid default gen_random_uuid(), name text, secret text, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(text, text default null, text default null) returns uuid language sql as $$ select gen_random_uuid() $$;
create extension if not exists pg_trgm; create extension if not exists pgcrypto; create extension if not exists "uuid-ossp";
grant usage on schema public, auth, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to public, anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
SQL
cd $W
for f in supabase/migrations/*.sql; do n=$(basename $f | cut -c1-3); [ "$n" \> "225" ] && continue
  out=$(Q -v ON_ERROR_STOP=1 -1 -f $f 2>&1 >/dev/null | grep -i "error" | head -1); [ -n "$out" ] && echo "chain: $(basename $f): $out"; done > $R/chain-errors.txt
echo "chain errors: $(wc -l < $R/chain-errors.txt)"
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54627; cd "$W"
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
FAIL=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; FAIL=1; }
eq() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
has() { if echo "$2" | grep -q -- "$3"; then ok "$1 ($3)"; else bad "$1: got '$2' expected to contain '$3'"; fi; }
as() { local who=$1; shift; { echo "begin;"; if [ "$who" = service_role ] || [ "$who" = anon ]; then echo "set local role $who;"; else echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; fi; echo "$*;"; echo "rollback;"; } | Q 2>&1 | grep -v '^$' | pick; }
# the ERROR line when there is one (psql prints DETAIL / HINT / CONTEXT after it), else the last line
pick() { local o; o=$(cat); if echo "$o" | grep -q 'ERROR:'; then echo "$o" | grep -m1 'ERROR:' | sed 's/^psql:<stdin>:[0-9]*: //'; else echo "$o" | tail -1; fi; }
# like `as` but COMMITS (for state the next steps build on)
asc() { local who=$1; shift; { echo "begin;"; if [ "$who" = service_role ]; then echo "set local role service_role;"; else echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; fi; echo "$*;"; echo "commit;"; } | Q 2>&1 | grep -v '^$' | grep -v '^COMMIT$' | pick; }
U_ADMIN=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a2; U_PM2=00000000-0000-0000-0000-0000000000a4; U_DEV=00000000-0000-0000-0000-0000000000a3
U_HR=00000000-0000-0000-0000-0000000000a5; U_TPM=00000000-0000-0000-0000-0000000000b2; U_TDEV=00000000-0000-0000-0000-0000000000b3; U_CLIENT=00000000-0000-0000-0000-0000000000c1
WIKI=30000000-0000-0000-0000-000000000001
Q -v ON_ERROR_STOP=1 -1 >/dev/null <<SQL || { echo "seed failed"; exit 1; }
insert into auth.users (id, email) values ('$U_ADMIN','a@x'),('$U_PM','p@x'),('$U_PM2','p2@x'),('$U_DEV','d@x'),('$U_HR','h@x'),('$U_TPM','tp@x'),('$U_TDEV','td@x'),('$U_CLIENT','c@x') on conflict do nothing;
insert into profiles (id, role) values ('$U_ADMIN','admin'),('$U_PM','pm'),('$U_PM2','pm'),('$U_DEV','developer'),('$U_HR','hr'),('$U_TPM','pm'),('$U_TDEV','developer'),('$U_CLIENT','client')
  on conflict (id) do update set role = excluded.role;
set session_replication_role = replica; update profiles set is_test_user = (id in ('$U_TPM','$U_TDEV')); reset session_replication_role;
insert into wiki_pages (id, product, title) values ('$WIKI', 'StackShift I', 'How we deploy');
SQL
echo "== before 227"; has "verify_improvement missing before 227" "$(as $U_PM "select verify_improvement(gen_random_uuid(), 'e','b','a',null)")" "No function matches\|does not exist"
echo "== 227b refuses before 227"; has "227b before 227" "$(Q -f supabase/manual/227b_scorecard_snapshot_cron.sql 2>&1)" "apply migration 227"
echo "== apply 227"; out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/227_improvements_and_scorecard_snapshots.sql 2>&1 | grep -i error); eq "227 applies" "${out:-OK}" OK

echo "== improvements: insert (own only, is_test from the trigger)"
I_DEV=$(asc $U_DEV "insert into improvements (title, submitted_by) values ('Dev idea', '$U_DEV') returning id")
I_PM=$(asc $U_PM "insert into improvements (title, status, submitted_by, wiki_page_id) values ('PM live one', 'live', '$U_PM', '$WIKI') returning id")
I_T=$(asc $U_TDEV "insert into improvements (title, status, submitted_by, is_test) values ('Test user idea', 'live', '$U_TDEV', false) returning id")
eq "developer inserts own proposed entry" "$(echo $I_DEV | grep -cE '^[0-9a-f-]{36}$')" 1
eq "pm inserts own live entry, live_at stamped" "$(Q -c "select status, live_at is not null from improvements where id = '$I_PM'")" "live|t"
eq "Test User's row is_test = true although the caller sent false" "$(Q -c "select is_test from improvements where id = '$I_T'")" t
eq "non-test caller sending is_test = true gets false" "$(asc $U_HR "insert into improvements (title, submitted_by, is_test) values ('hr', '$U_HR', true) returning is_test")" f
has "insert for someone else refused (RLS)" "$(as $U_DEV "insert into improvements (title, submitted_by) values ('x', '$U_PM')")" "row-level security"
has "insert as verified refused (RLS)" "$(as $U_DEV "insert into improvements (title, status, submitted_by) values ('x', 'verified', '$U_DEV')")" "row-level security"
has "insert with evidence refused (RLS)" "$(as $U_DEV "insert into improvements (title, submitted_by, evidence) values ('x', '$U_DEV', 'e')")" "row-level security"
has "client cannot insert (RLS)" "$(as $U_CLIENT "insert into improvements (title, submitted_by) values ('x', '$U_CLIENT')")" "row-level security"
has "anon cannot insert" "$(as anon "insert into improvements (title, submitted_by) values ('x', '$U_DEV')")" "permission denied"
echo "== improvements: read"
for u in $U_ADMIN $U_PM $U_DEV $U_HR; do eq "non-test $(Q -c "select role from profiles where id='$u'") reads 3 (test row hidden)" "$(as $u "select count(*) from improvements")" 3; done
eq "Test User pm reads 4" "$(as $U_TPM "select count(*) from improvements")" 4
eq "client reads 0" "$(as $U_CLIENT "select count(*) from improvements")" 0
eq "service_role reads 4" "$(as service_role "select count(*) from improvements")" 4
echo "== improvements: no session update / delete"
has "session update refused" "$(as $U_PM "update improvements set title = 'x' where id = '$I_PM'")" "permission denied"
has "session delete refused" "$(as $U_ADMIN "delete from improvements where id = '$I_PM'")" "permission denied"

echo "== set_improvement_live"
has "another developer cannot set someone's entry live" "$(as $U_TDEV "select set_improvement_live('$I_DEV')")" "not_permitted"
has "hr (not submitter, not pm) cannot" "$(as $U_HR "select set_improvement_live('$I_DEV')")" "not_permitted"
has "client cannot" "$(as $U_CLIENT "select set_improvement_live('$I_DEV')")" "not_permitted"
has "submitter developer can" "$(as $U_DEV "select set_improvement_live('$I_DEV')")" '"status": "live"'
has "pm can (not the submitter)" "$(asc $U_PM2 "select set_improvement_live('$I_DEV')")" '"status": "live"'
has "live → live is a no-op" "$(as $U_DEV "select set_improvement_live('$I_DEV')")" '"status": "live"'
has "test row is not_found for a non-test pm" "$(as $U_PM "select set_improvement_live('$I_T')")" "not_found"
has "unknown id not_found" "$(as $U_PM "select set_improvement_live(gen_random_uuid())")" "not_found"
has "anon cannot execute" "$(as anon "select set_improvement_live('$I_DEV')")" "permission denied"

echo "== verify_improvement"
I_P=$(asc $U_DEV "insert into improvements (title, submitted_by) values ('still proposed', '$U_DEV') returning id")
has "developer without the permission: not_permitted" "$(as $U_TDEV "select verify_improvement('$I_PM', 'used daily', '4h', '1h', '$WIKI')")" "not_permitted"
has "hr without the permission: not_permitted" "$(as $U_HR "select verify_improvement('$I_PM', 'used daily', '4h', '1h', '$WIKI')")" "not_permitted"
has "submitter pm: own_submission" "$(as $U_PM "select verify_improvement('$I_PM', 'used daily', '4h', '1h', '$WIKI')")" "own_submission"
has "a proposed entry: not_live" "$(as $U_PM "select verify_improvement('$I_P', 'used daily', '4h', '1h', '$WIKI')")" "not_live"
OUT=$( { echo "set role authenticated; set request.jwt.claim.sub = '$U_PM'; \\set VERBOSITY verbose"; echo "select verify_improvement('$I_DEV', ' ', null, '1h', null);"; } | Q 2>&1 )
has "missing fields: missing_fields" "$OUT" "missing_fields"
has "  … DETAIL names them (wiki from neither the call nor the entry)" "$OUT" "evidence,metric_before,wiki_page_id"
has "unknown wiki page: wiki_page_not_found" "$(as $U_PM "select verify_improvement('$I_DEV', 'used', '4h', '1h', gen_random_uuid())")" "wiki_page_not_found"
has "test row not_found for a non-test pm" "$(as $U_PM "select verify_improvement('$I_T', 'used', '4h', '1h', '$WIKI')")" "not_found"
has "another pm verifies (wiki taken from the entry)" "$(asc $U_PM2 "select verify_improvement('$I_PM', ' used daily ', '4h', '1h', null)")" '"status": "verified"'
eq "  … row complete, trimmed, verifier set" "$(Q -c "select status, evidence, wiki_page_id = '$WIKI', verified_by = '$U_PM2', verified_at is not null from improvements where id = '$I_PM'")" "verified|used daily|t|t|t"
has "verify again: already_verified" "$(as $U_ADMIN "select verify_improvement('$I_PM', 'x', '1', '2', '$WIKI')")" "already_verified"
has "set live on a verified row: already_verified" "$(as $U_PM "select set_improvement_live('$I_PM')")" "already_verified"
has "admin (always all) verifies the developer's entry" "$(asc $U_ADMIN "select verify_improvement('$I_DEV', 'in use', '10', '2', '$WIKI')")" '"status": "verified"'
has "Test User pm verifies the test row" "$(asc $U_TPM "select verify_improvement('$I_T', 'in use', '10', '2', '$WIKI')")" '"status": "verified"'
has "anon cannot execute verify" "$(as anon "select verify_improvement('$I_PM', 'x', '1', '2', '$WIKI')")" "permission denied"
eq "PUBLIC has no EXECUTE on the two RPCs" "$(Q -c "select count(*) from pg_proc p, aclexplode(p.proacl) a where p.proname in ('set_improvement_live','verify_improvement') and a.grantee = 0")" 0

echo "== A2: check constraint and guard backstops (service_role / superuser)"
has "verified without evidence violates the check" "$(as service_role "insert into improvements (title, status, submitted_by, verified_by, verified_at, wiki_page_id, metric_before, metric_after) values ('x','verified','$U_DEV','$U_PM',now(),'$WIKI','1','2')")" "improvements_verified_complete"
has "verified by the submitter violates the check" "$(as service_role "insert into improvements (title, status, submitted_by, verified_by, verified_at, wiki_page_id, evidence, metric_before, metric_after) values ('x','verified','$U_DEV','$U_DEV',now(),'$WIKI','e','1','2')")" "improvements_verified_complete"
has "service_role cannot edit a verified row" "$(as service_role "update improvements set title = 'y' where id = '$I_PM'")" "already_verified"
has "service_role cannot move submitted_by" "$(as service_role "update improvements set submitted_by = '$U_HR' where id = '$I_P'")" "immutable_column"
has "service_role cannot flip is_test" "$(as service_role "update improvements set is_test = true where id = '$I_P'")" "immutable_column"
eq "service_role may still edit an open row's title" "$(as service_role "update improvements set title = 'renamed' where id = '$I_P' returning title")" renamed
has "a wiki page in use cannot be deleted (on delete restrict)" "$(Q -c "delete from wiki_pages where id = '$WIKI'" 2>&1)" "violates foreign key"
eq "measure count (verified, non-test): 2" "$(Q -c "select count(*) from improvements where status = 'verified' and not is_test")" 2

echo "== scorecard_snapshots"
eq "staff read (empty)" "$(as $U_DEV "select count(*) from scorecard_snapshots")" 0
has "authenticated cannot insert" "$(as $U_ADMIN "insert into scorecard_snapshots (period_type, period, quarter, measure, points) values ('day','2027-01-05','2027-Q1','team',80)")" "permission denied"
eq "service_role inserts a day row" "$(asc service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, complete) values ('day','2027-01-05','2027-Q1','team',80.25,true) returning measure")" team
eq "service_role upserts it (same key)" "$(asc service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, complete) values ('day','2027-01-05','2027-Q1','team',81,true) on conflict (period_type, period, measure) do update set points = excluded.points returning points")" 81
eq "service_role inserts frozen quarter rows" "$(asc service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, good, total, points, complete, frozen) values ('quarter','2027-01-01','2027-Q1','team',null,null,88.5,true,true), ('quarter','2027-01-01','2027-Q1','ontime',18,20,30,null,true) returning 1" | tail -1)" 1
has "frozen row: update refused (service_role)" "$(as service_role "update scorecard_snapshots set points = 99 where frozen and measure = 'team'")" "snapshot_frozen"
has "frozen row: delete refused (service_role)" "$(as service_role "delete from scorecard_snapshots where frozen")" "snapshot_frozen"
has "frozen row: upsert-update refused" "$(as service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, frozen) values ('quarter','2027-01-01','2027-Q1','team',1,true) on conflict (period_type, period, measure) do update set points = excluded.points")" "snapshot_frozen"
asc service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, frozen) values ('quarter','2027-01-01','2027-Q1','team',1,true) on conflict do nothing" >/dev/null
eq "frozen row: ON CONFLICT DO NOTHING keeps it" "$(Q -c "select points from scorecard_snapshots where frozen and measure = 'team'")" 88.5
has "truncate refused for service_role" "$(as service_role "truncate scorecard_snapshots")" "permission denied"
eq "day row can be deleted (O2 cleanup)" "$(as service_role "with d as (delete from scorecard_snapshots where period_type = 'day' returning 1) select count(*) from d")" 1
has "a frozen day row is rejected" "$(as service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, frozen) values ('day','2027-01-06','2027-Q1','team',1,true)")" "scorecard_snapshots_frozen_is_quarter"
has "a trial quarter row is rejected (R18)" "$(as service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points, frozen) values ('quarter','2026-12-01','2026-12-trial','team',1,true)")" "scorecard_snapshots_no_trial_quarter"
eq "trial DAY rows are fine" "$(as service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points) values ('day','2026-12-30','2026-12-trial','team',70) returning quarter")" 2026-12-trial
has "unknown measure rejected" "$(as service_role "insert into scorecard_snapshots (period_type, period, quarter, measure, points) values ('day','2027-01-07','2027-Q1','bogus',1)")" "check constraint"
eq "client reads 0 snapshots" "$(as $U_CLIENT "select count(*) from scorecard_snapshots")" 0
eq "developer reads the frozen rows" "$(as $U_DEV "select count(*) from scorecard_snapshots where frozen")" 2
has "anon cannot read" "$(as anon "select count(*) from scorecard_snapshots")" "permission denied"

echo "== 227b (pg_cron job via Vault)"
has "227b without pg_net: refuses" "$(Q -f supabase/manual/227b_scorecard_snapshot_cron.sql 2>&1)" "pg_net must be enabled"
Q >/dev/null <<'SQL'
create schema if not exists net; create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ select 1::bigint $$;
alter table cron.job add column if not exists jobid_ bigint;
create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
create or replace function cron.alter_job(job_id bigint, schedule text default null, command text default null) returns void language sql as $$ update cron.job set schedule = coalesce($2, schedule), command = coalesce($3, command) where jobid = $1 $$;
SQL
has "227b without the Vault secrets: refuses" "$(Q -f supabase/manual/227b_scorecard_snapshot_cron.sql 2>&1)" "Vault secrets app_base_url and cron_secret_key"
Q -c "insert into vault.secrets (name, secret) values ('app_base_url','https://example.invalid'), ('cron_secret_key','x')" >/dev/null
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/227b_scorecard_snapshot_cron.sql 2>&1 | grep -i error); eq "227b applies" "${out:-OK}" OK
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/227b_scorecard_snapshot_cron.sql 2>&1 | grep -i error); eq "227b re-run" "${out:-OK}" OK
eq "one job at 16:05 UTC, URL and secret from Vault (nothing hard-coded)" "$(Q -c "select count(*), min(schedule), bool_and(command like '%vault.decrypted_secrets where name = ''app_base_url''%' and command like '%/api/cron/scorecard-snapshot%' and command like '%cron_secret_key%') from cron.job where jobname = 'scorecard-daily-snapshot'")" "1|5 16 * * *|t"

echo "== re-run 227 and rollback"
out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/227_improvements_and_scorecard_snapshots.sql 2>&1 | grep -i error); eq "227 re-run (idempotent)" "${out:-OK}" OK
eq "  … data kept (frozen rows, improvements)" "$(Q -c "select (select count(*) from scorecard_snapshots where frozen), (select count(*) from improvements)")" "2|5"
sed -n '/Rollback (verbatim/,/────────$/p' supabase/migrations/227_improvements_and_scorecard_snapshots.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "227 rollback ran" || bad "227 rollback"
eq "rollback removed the tables and functions" "$(Q -c "select to_regclass('public.improvements') is null and to_regclass('public.scorecard_snapshots') is null and to_regprocedure('public.verify_improvement(uuid,text,text,text,uuid)') is null")" t
out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/227_improvements_and_scorecard_snapshots.sql 2>&1 | grep -i error); eq "227 re-applies after rollback" "${out:-OK}" OK
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
$B/pg_ctl -D "$R/pg" -m fast stop >/dev/null
[ $FAIL = 0 ]
