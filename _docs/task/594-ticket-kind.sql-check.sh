#!/usr/bin/env bash
# Task 594 — migration 233 (inbox ticket type tag + consistency trigger) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-232 (extension-dependent migrations fail and are skipped). 233 is held back, then applied.
# Proves: columns and CHECKs, idempotent re-apply, default null, the trigger (source defaults to manual, at refreshed on a change, siblings kept
# when the kind is unchanged, all cleared with a null kind), unrelated updates leave the tag alone, bad values rejected, the verbatim rollback
# (read out of the migration header) and a re-apply after it.
# Usage: bash _docs/task/594-ticket-kind.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54594; FAIL=0
MIG="$D/supabase/migrations/233_inbox_ticket_kind.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 233_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg594" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg594" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg594" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg594.log" -w start >/dev/null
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
for m in 147 185 211; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

eq "before 233: no kind column" "$(P -c "select count(*) from information_schema.columns where table_name='inbox' and column_name like 'not_a_ticket%'")" "0"
INS="insert into inbox (subject, status, channel) values ('t', 'open', 'email') returning id"
ID=$(P -c "$INS" 2>&1 | head -1)
if [[ "$ID" =~ ^[0-9a-f-]{36}$ ]]; then ok "seeded an inbox row"; else bad "seed inbox row failed: $ID"; fi

P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "233 applies" || bad "233 apply failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "233 re-applies (idempotent)" || bad "233 re-apply failed"
eq "four columns added" "$(P -c "select count(*) from information_schema.columns where table_name='inbox' and column_name like 'not_a_ticket%'")" "4"
eq "default: kind is null (a Request)" "$(P -c "select coalesce(not_a_ticket_kind,'NULL') from inbox where id='$ID'")" "NULL"
Q() { P -c "select coalesce(not_a_ticket_kind,'-')||'|'||coalesce(not_a_ticket_source,'-')||'|'||(not_a_ticket_at is not null)||'|'||coalesce(not_a_ticket_by::text,'-') from inbox where id='$ID'"; }

P -c "update inbox set not_a_ticket_kind='spam' where id='$ID'" >/dev/null
eq "tag spam: source defaults to manual, at set" "$(Q)" "spam|manual|true|-"
AT1=$(P -c "select not_a_ticket_at from inbox where id='$ID'")
P -c "select pg_sleep(0.05)" >/dev/null
P -c "update inbox set not_a_ticket_kind='marketing', not_a_ticket_source='ai' where id='$ID'" >/dev/null
eq "change to marketing by the AI: source ai" "$(Q)" "marketing|ai|true|-"
AT2=$(P -c "select not_a_ticket_at from inbox where id='$ID'")
[ "$AT1" != "$AT2" ] && ok "at refreshed on a kind change" || bad "at not refreshed"
P -c "update inbox set subject='renamed' where id='$ID'" >/dev/null
eq "unrelated update leaves the tag alone" "$(Q)" "marketing|ai|true|-"
P -c "update inbox set not_a_ticket_kind='marketing', not_a_ticket_source='manual', not_a_ticket_at=null where id='$ID'" >/dev/null
eq "same kind: source and at cannot be rewritten" "$(Q)" "marketing|ai|true|-"
eq "same kind keeps the original at" "$(P -c "select not_a_ticket_at from inbox where id='$ID'")" "$AT2"
P -c "update inbox set not_a_ticket_kind=null where id='$ID'" >/dev/null
eq "clear (This is a ticket): all four cleared" "$(Q)" "-|-|false|-"
P -c "update inbox set not_a_ticket_kind='spam', not_a_ticket_source='ai' where id='$ID'" >/dev/null
P -c "update inbox set not_a_ticket_kind=null, not_a_ticket_source='ai' where id='$ID'" >/dev/null
eq "clear with a stray source: still all cleared" "$(Q)" "-|-|false|-"
eq "kind 'other' rejected" "$(P -c "update inbox set not_a_ticket_kind='other' where id='$ID'" 2>&1 | grep -c 'inbox_not_a_ticket_kind_check')" "1"
eq "source 'bot' rejected" "$(P -c "update inbox set not_a_ticket_kind='spam', not_a_ticket_source='bot' where id='$ID'" 2>&1 | grep -c 'inbox_not_a_ticket_source_check')" "1"
for k in spam marketing automated misdirected appreciation; do
  P -c "update inbox set not_a_ticket_kind='$k' where id='$ID'" >/dev/null 2>&1 && ok "kind $k accepted" || bad "kind $k rejected"
done
eq "partial index exists" "$(P -c "select count(*) from pg_indexes where indexname='inbox_not_a_ticket_idx'")" "1"

# Rollback, verbatim from the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────/p' "$MIG" | grep '^-- [a-z]' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback statements read from the header" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "7"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
eq "after rollback: no columns" "$(P -c "select count(*) from information_schema.columns where table_name='inbox' and column_name like 'not_a_ticket%'")" "0"
eq "after rollback: no trigger or function" "$(P -c "select (select count(*) from pg_trigger where tgname='inbox_ticket_kind_fields')+(select count(*) from pg_proc where proname='inbox_ticket_kind_fields')")" "0"
eq "after rollback: the row survives" "$(P -c "select count(*) from inbox where id='$ID'")" "1"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "233 re-applies after the rollback" || bad "re-apply after rollback failed"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "FAILURES"; exit $FAIL
