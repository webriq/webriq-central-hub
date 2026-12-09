#!/usr/bin/env bash
# Task 597 — migration 234 (per-quarter project list + history log + RLS) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-233 (extension-dependent migrations fail and are skipped). 234 is held back, then applied.
# Proves: both tables + RLS, admin / super_admin write, pm read-only, developer / hr / marketing / client / anon get nothing, the history trigger
# (an update is logged, direct log writes denied), the quarter CHECK, the FK cascade, idempotent re-apply, the verbatim rollback and a re-apply after it.
# Usage: bash _docs/task/597-project-scope.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54597; FAIL=0
MIG="$D/supabase/migrations/234_performance_project_scope.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 234_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg597" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg597" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg597" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg597.log" -w start >/dev/null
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
for f in $(ls "$S"/mig/*.sql | sort); do
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly, skipped (extension-dependent):$skipped"
for m in 026 147 196; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done


U() { echo "00000000-0000-0000-0000-00000000000$1"; }
for n in 1 2 3 4 5 6 7; do P -c "insert into auth.users (id, email) values ('$(U $n)', 'u$n@example.com') on conflict (id) do nothing" >/dev/null 2>&1; done
for pair in 1:admin 2:pm 3:developer 4:client 5:super_admin 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  P -c "insert into profiles (id, role) values ('$(U $n)', '$r') on conflict (id) do update set role = excluded.role" >/dev/null 2>&1 || P -c "update profiles set role='$r' where id='$(U $n)'" >/dev/null 2>&1
done
eq "role seeded: pm" "$(P -c "select role from profiles where id='$(U 2)'")" "pm"
eq "role seeded: super_admin" "$(P -c "select role from profiles where id='$(U 5)'")" "super_admin"
CUST=$(P -c "insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9597', 'Scope test customer') returning customer_id" 2>&1 | head -1)
PID=$(P -c "insert into projects (name, customer_id, project_type) values ('Scope test project', '$CUST', 'Custom App') returning id" 2>&1 | head -1)
if [[ "$PID" =~ ^[0-9a-f-]{36}$ ]]; then ok "seeded a project"; else bad "seed project failed: $PID"; fi
PID2=$(P -c "insert into projects (name, customer_id, project_type) values ('Second project', '$CUST', 'Custom App') returning id" 2>&1 | head -1)

eq "before 234: no tables" "$(P -c "select count(*) from information_schema.tables where table_name like 'performance_project_scope%'")" "0"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "234 applies" || bad "234 apply failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "234 re-applies (idempotent)" || bad "234 re-apply failed"
eq "both tables exist" "$(P -c "select count(*) from information_schema.tables where table_name like 'performance_project_scope%'")" "2"
eq "RLS enabled on both" "$(P -c "select count(*) from pg_class where relname like 'performance_project_scope%' and relkind='r' and relrowsecurity")" "2"

as() { P <<SQL 2>&1
begin; set local role authenticated; set local test.uid = '$(U $1)'; $2; rollback;
SQL
}
asw() { P <<SQL 2>&1
begin; set local role authenticated; set local test.uid = '$(U $1)'; $2; commit;
SQL
}
INS="insert into performance_project_scope (quarter, project_id, counts, set_by, reason) values ('2027-Q1', '$PID', true, '$(U 1)', null) returning counts"
eq "admin can insert a row" "$(asw 1 "$INS" | grep -c '^t$')" "1"
eq "super_admin can insert a row" "$(asw 5 "insert into performance_project_scope (quarter, project_id, counts) values ('2027-Q1', '$PID2', false) returning counts" | grep -c '^f$')" "1"
for pair in 2:pm 3:developer 4:client 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  r1=$(as $n "insert into performance_project_scope (quarter, project_id, counts) values ('2027-Q2', '$PID', true)" | grep -c 'row-level security\|permission denied')
  eq "$r cannot insert" "$r1" "1"
done
eq "pm cannot update" "$(as 2 "update performance_project_scope set counts=false where project_id='$PID' returning 1" | grep -c '^1$')" "0"
eq "pm cannot delete" "$(as 2 "delete from performance_project_scope where project_id='$PID' returning 1" | grep -c '^1$')" "0"
eq "admin reads 2 rows" "$(as 1 "select count(*) from performance_project_scope" | grep -E '^[0-9]+$' | tail -1)" "2"
eq "super_admin reads 2 rows" "$(as 5 "select count(*) from performance_project_scope" | grep -E '^[0-9]+$' | tail -1)" "2"
eq "pm reads 2 rows" "$(as 2 "select count(*) from performance_project_scope" | grep -E '^[0-9]+$' | tail -1)" "2"
for pair in 3:developer 4:client 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  eq "$r reads 0 rows" "$(as $n "select count(*) from performance_project_scope" | grep -E '^[0-9]+$' | tail -1)" "0"
done
eq "anon cannot read" "$(P <<SQL 2>&1 | grep -c 'permission denied'
begin; set local role anon; select count(*) from performance_project_scope; rollback;
SQL
)" "1"

# the history log
eq "the trigger logged both inserts" "$(P -c "select count(*) from performance_project_scope_log")" "2"
asw 1 "update performance_project_scope set counts=false, reason='Customer paused the work', set_by='$(U 1)' where project_id='$PID'" >/dev/null
eq "an update is logged too" "$(P -c "select count(*) from performance_project_scope_log where project_id='$PID'")" "2"
eq "the log keeps the reason" "$(P -c "select reason from performance_project_scope_log where project_id='$PID' and reason is not null")" "Customer paused the work"
eq "the table keeps only the last value" "$(P -c "select counts::text from performance_project_scope where project_id='$PID' and quarter='2027-Q1'")" "false"
eq "pm reads the log" "$(as 2 "select count(*) from performance_project_scope_log" | grep -E '^[0-9]+$' | tail -1)" "3"
eq "developer reads no log rows" "$(as 3 "select count(*) from performance_project_scope_log" | grep -E '^[0-9]+$' | tail -1)" "0"
eq "admin cannot write the log directly" "$(as 1 "insert into performance_project_scope_log (quarter, project_id, counts) values ('2027-Q1', '$PID', true)" | grep -c 'permission denied')" "1"

# constraints
eq "quarter 2027-Q5 rejected" "$(P -c "insert into performance_project_scope (quarter, project_id, counts) values ('2027-Q5', '$PID', true)" 2>&1 | grep -c 'check constraint')" "1"
eq "quarter 2026-11 rejected" "$(P -c "insert into performance_project_scope (quarter, project_id, counts) values ('2026-11', '$PID', true)" 2>&1 | grep -c 'check constraint')" "1"
eq "the December trial key is accepted" "$(P -c "insert into performance_project_scope (quarter, project_id, counts) values ('2026-12-trial', '$PID', true) returning 1" 2>&1 | grep -c '^1$')" "1"
eq "a duplicate (quarter, project) is rejected" "$(P -c "insert into performance_project_scope (quarter, project_id, counts) values ('2027-Q1', '$PID', true)" 2>&1 | grep -c 'duplicate key')" "1"
eq "an unknown project is rejected" "$(P -c "insert into performance_project_scope (quarter, project_id, counts) values ('2027-Q1', '99999999-9999-9999-9999-999999999999', true)" 2>&1 | grep -c 'foreign key')" "1"
P -c "delete from projects where id='$PID2'" >/dev/null 2>&1
eq "deleting a project removes its list rows (the log stays)" "$(P -c "select (select count(*) from performance_project_scope where project_id='$PID2')||'|'||(select count(*) from performance_project_scope_log where project_id='$PID2')")" "0|1"

# Session-client reads the routes rely on (an embed is a join under RLS)
eq "pm reads projects with the customer name under RLS" "$(as 2 "select p.name||'|'||c.company_name from projects p join customers c on c.customer_id = p.customer_id where p.id='$PID'" | grep -c 'Scope test project|Scope test customer')" "1"
eq "admin reads projects with the customer name under RLS" "$(as 1 "select p.name||'|'||c.company_name from projects p join customers c on c.customer_id = p.customer_id where p.id='$PID'" | grep -c 'Scope test project|Scope test customer')" "1"
echo "INFO  pm reads another user's profile name: $(as 2 "select count(*) from profiles where id='$(U 1)'" | grep -E '^[0-9]+$' | tail -1) row(s) (0 = names need adminClient)"

# Rollback, verbatim from the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────/p' "$MIG" | grep '^-- [a-z]' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback statements read from the header" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "4"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
eq "after rollback: no tables, trigger or function" "$(P -c "select (select count(*) from information_schema.tables where table_name like 'performance_project_scope%')+(select count(*) from pg_proc where proname='performance_project_scope_log_row')")" "0"
eq "after rollback: the project survives" "$(P -c "select count(*) from projects where id='$PID'")" "1"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "234 re-applies after the rollback" || bad "re-apply after rollback failed"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "FAILURES"; exit $FAIL
