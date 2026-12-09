#!/usr/bin/env bash
# Task 601 — migration 237 (per-ticket trial override + history log + RLS) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-236 (236 = hr_2027_readiness) (extension-dependent migrations fail and are skipped). 237 is held back, then applied.
# Proves: both tables + RLS, admin / super_admin write, pm read-only, developer / hr / marketing / client / anon get nothing, the history trigger
# (a set, a change and a clear are logged, direct log writes denied), the reason and quarter CHECKs, the FK cascade, idempotent re-apply, the verbatim
# rollback and a re-apply after it.
# Usage: bash _docs/task/601-ticket-override.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54601; FAIL=0
MIG="$D/supabase/migrations/237_performance_ticket_override.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 237_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg601" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg601" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg601" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg601.log" -w start >/dev/null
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
for m in 026 147 196 233; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done



U() { echo "00000000-0000-0000-0000-00000000000$1"; }
for n in 1 2 3 4 5 6 7; do P -c "insert into auth.users (id, email) values ('$(U $n)', 'u$n@example.com') on conflict (id) do nothing" >/dev/null 2>&1; done
for pair in 1:admin 2:pm 3:developer 4:client 5:super_admin 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  P -c "insert into profiles (id, role) values ('$(U $n)', '$r') on conflict (id) do update set role = excluded.role" >/dev/null 2>&1 || P -c "update profiles set role='$r' where id='$(U $n)'" >/dev/null 2>&1
done
eq "role seeded: pm" "$(P -c "select role from profiles where id='$(U 2)'")" "pm"
T1=$(P -c "insert into inbox (subject, status, channel) values ('Ticket one', 'closed', 'email') returning id" 2>&1 | head -1)
T2=$(P -c "insert into inbox (subject, status, channel) values ('Ticket two', 'open', 'email') returning id" 2>&1 | head -1)
if [[ "$T1" =~ ^[0-9a-f-]{36}$ ]]; then ok "seeded two tickets"; else bad "seed ticket failed: $T1"; fi

eq "before 237: no tables" "$(P -c "select count(*) from information_schema.tables where table_name like 'performance_ticket_override%'")" "0"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "237 applies" || bad "237 apply failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "237 re-applies (idempotent)" || bad "237 re-apply failed"
eq "both tables exist" "$(P -c "select count(*) from information_schema.tables where table_name like 'performance_ticket_override%'")" "2"
eq "RLS enabled on both" "$(P -c "select count(*) from pg_class where relname like 'performance_ticket_override%' and relkind='r' and relrowsecurity")" "2"

as() { P <<SQL 2>&1
begin; set local role authenticated; set local test.uid = '$(U $1)'; $2; rollback;
SQL
}
asw() { P <<SQL 2>&1
begin; set local role authenticated; set local test.uid = '$(U $1)'; $2; commit;
SQL
}
REASON="Trial month: the team was not aware yet"
INS="insert into performance_ticket_override (inbox_id, quarter, reason, set_by) values ('$T1', '2026-12-trial', '$REASON', '$(U 1)') returning quarter"
eq "admin can set an override" "$(asw 1 "$INS" | grep -c '^2026-12-trial$')" "1"
eq "super_admin can set an override" "$(asw 5 "insert into performance_ticket_override (inbox_id, quarter, reason, set_by) values ('$T2', '2026-12-trial', '$REASON', '$(U 5)') returning quarter" | grep -c '^2026-12-trial$')" "1"
for pair in 2:pm 3:developer 4:client 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  P -c "delete from performance_ticket_override where inbox_id='$T2'" >/dev/null 2>&1
  r1=$(as $n "insert into performance_ticket_override (inbox_id, quarter, reason) values ('$T2', '2026-12-trial', '$REASON')" | grep -c 'row-level security\|permission denied')
  eq "$r cannot set an override" "$r1" "1"
  P -c "insert into performance_ticket_override (inbox_id, quarter, reason, set_by) values ('$T2', '2026-12-trial', '$REASON', '$(U 5)') on conflict do nothing" >/dev/null 2>&1
done
eq "pm cannot update" "$(as 2 "update performance_ticket_override set reason='Changed by a PM here' where inbox_id='$T1' returning 1" | grep -c '^1$')" "0"
eq "pm cannot delete" "$(as 2 "delete from performance_ticket_override where inbox_id='$T1' returning 1" | grep -c '^1$')" "0"
eq "admin reads 2 rows" "$(as 1 "select count(*) from performance_ticket_override" | grep -E '^[0-9]+$' | tail -1)" "2"
eq "pm reads 2 rows" "$(as 2 "select count(*) from performance_ticket_override" | grep -E '^[0-9]+$' | tail -1)" "2"
for pair in 3:developer 4:client 6:hr 7:marketing; do
  n=${pair%%:*}; r=${pair##*:}
  eq "$r reads 0 rows" "$(as $n "select count(*) from performance_ticket_override" | grep -E '^[0-9]+$' | tail -1)" "0"
done
eq "anon cannot read" "$(P <<SQL 2>&1 | grep -c 'permission denied'
begin; set local role anon; select count(*) from performance_ticket_override; rollback;
SQL
)" "1"

# the history log
eq "the trigger logged ticket one's set" "$(P -c "select count(*) from performance_ticket_override_log where inbox_id='$T1' and action='set'")" "1"
eq "the trigger logged ticket two's set" "$(P -c "select count(*) from performance_ticket_override_log where inbox_id='$T2' and action='set' and by_user='$(U 5)'")" "$(P -c "select count(*) from performance_ticket_override_log where inbox_id='$T2' and action='set'")"
asw 1 "update performance_ticket_override set reason='A second, longer reason', set_by='$(U 1)' where inbox_id='$T1'" >/dev/null
eq "a change is logged too" "$(P -c "select count(*) from performance_ticket_override_log where inbox_id='$T1' and action='set'")" "2"
eq "the table keeps only the current reason" "$(P -c "select reason from performance_ticket_override where inbox_id='$T1'")" "A second, longer reason"
asw 1 "delete from performance_ticket_override where inbox_id='$T1'" >/dev/null
eq "a clear is logged with the old reason and who cleared" "$(P -c "select action||'|'||reason||'|'||by_user from performance_ticket_override_log where inbox_id='$T1' and action='clear'")" "clear|A second, longer reason|$(U 1)"
eq "the override is gone after the clear" "$(P -c "select count(*) from performance_ticket_override where inbox_id='$T1'")" "0"
eq "pm reads the whole log" "$(as 2 "select count(*) from performance_ticket_override_log" | grep -E '^[0-9]+$' | tail -1)" "$(P -c "select count(*) from performance_ticket_override_log")"
eq "developer reads no log rows" "$(as 3 "select count(*) from performance_ticket_override_log" | grep -E '^[0-9]+$' | tail -1)" "0"
eq "admin cannot write the log directly" "$(as 1 "insert into performance_ticket_override_log (inbox_id, quarter, action) values ('$T1', '2026-12-trial', 'set')" | grep -c 'permission denied')" "1"

# constraints
eq "a short reason is rejected" "$(P -c "insert into performance_ticket_override (inbox_id, quarter, reason) values ('$T1', '2026-12-trial', 'too short')" 2>&1 | grep -c 'check constraint')" "1"
eq "a reason of spaces is rejected" "$(P -c "insert into performance_ticket_override (inbox_id, quarter, reason) values ('$T1', '2026-12-trial', '                ')" 2>&1 | grep -c 'check constraint')" "1"
eq "another quarter is rejected" "$(P -c "insert into performance_ticket_override (inbox_id, quarter, reason) values ('$T1', '2027-Q1', '$REASON')" 2>&1 | grep -c 'check constraint')" "1"
eq "a duplicate ticket is rejected" "$(P -c "insert into performance_ticket_override (inbox_id, quarter, reason) values ('$T2', '2026-12-trial', '$REASON')" 2>&1 | grep -c 'duplicate key')" "1"
eq "an unknown ticket is rejected" "$(P -c "insert into performance_ticket_override (inbox_id, quarter, reason) values ('99999999-9999-9999-9999-999999999999', '2026-12-trial', '$REASON')" 2>&1 | grep -c 'foreign key')" "1"
LOGBEFORE=$(P -c "select count(*) from performance_ticket_override_log where inbox_id='$T2'")
P -c "delete from inbox where id='$T2'" >/dev/null 2>&1
eq "deleting a ticket removes its override and logs a clear (the log keeps its rows)" "$(P -c "select (select count(*) from performance_ticket_override where inbox_id='$T2')||'|'||((select count(*) from performance_ticket_override_log where inbox_id='$T2') - $LOGBEFORE)")" "0|1"

# The session reads the routes rely on: admin reads the ticket and its not-a-ticket tag under RLS (594's column), pm reads the override list
eq "admin reads inbox with the not-a-ticket tag under RLS" "$(as 1 "select id from inbox where id='$T1' and not_a_ticket_kind is null" | grep -c "$T1")" "1"

# Rollback, verbatim from the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────/p' "$MIG" | grep '^-- [a-z]' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback statements read from the header" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "4"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
eq "after rollback: no tables, trigger or function" "$(P -c "select (select count(*) from information_schema.tables where table_name like 'performance_ticket_override%')+(select count(*) from pg_proc where proname='performance_ticket_override_log_row')")" "0"
eq "after rollback: the ticket survives" "$(P -c "select count(*) from inbox where id='$T1'")" "1"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "237 re-applies after the rollback" || bad "re-apply after rollback failed"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "FAILURES"; exit $FAIL
