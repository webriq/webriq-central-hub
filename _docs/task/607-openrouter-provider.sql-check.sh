#!/usr/bin/env bash
# Task 607 — migration 239 (llm_config.provider CHECK widened to openrouter) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-238 (extension-dependent migrations fail and are skipped). 239 is held back, then applied, re-applied, rolled back (verbatim from its header) and re-applied.
# Usage: bash _docs/task/607-openrouter-provider.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54607; FAIL=0
MIG="$D/supabase/migrations/239_llm_config_openrouter.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 239_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg607" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg607" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg607" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg607.log" -w start >/dev/null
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
case " $skipped " in *" 004 "*|*" 235 "*) bad "real chain: 004 or 235 skipped";; *) ok "real chain: 004 and 235 applied";; esac

CON() { P -c "select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.llm_config'::regclass and conname='llm_config_provider_check'"; }
eq "real constraint name exists before 239 (two providers)" "$(CON | grep -c "'openai'")|$(CON | grep -c openrouter)" "1|0"
eq "14 features, all anthropic before" "$(P -c "select count(*)||'|'||count(*) filter (where provider='anthropic') from llm_config")" "14|14"
P -c "update llm_config set provider='openrouter' where orchestration_layer='email_triage'" >/dev/null 2>&1 && bad "openrouter accepted before 239" || ok "before 239: provider='openrouter' is rejected"

P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "239 applies" || bad "239 apply failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "239 re-applies (idempotent)" || bad "239 re-apply failed"
eq "only one provider check remains" "$(P -c "select count(*) from pg_constraint where conrelid='public.llm_config'::regclass and contype='c' and pg_get_constraintdef(oid) ilike '%provider%'")" "1"
eq "constraint now lists openrouter" "$(CON | grep -c openrouter)" "1"
eq "no row changed (14 anthropic)" "$(P -c "select count(*)||'|'||count(*) filter (where provider='anthropic') from llm_config")" "14|14"
P -c "update llm_config set provider='openrouter' where orchestration_layer='email_triage'" >/dev/null 2>&1 && ok "after 239: a row can opt into openrouter" || bad "openrouter rejected after 239"
P -c "update llm_config set provider='gemini' where orchestration_layer='email_triage'" >/dev/null 2>&1 && bad "bogus provider accepted" || ok "a bogus provider is still rejected"
P -c "update llm_config set provider='anthropic' where orchestration_layer='email_triage'" >/dev/null 2>&1; eq "restored" "$(P -c "select count(*) from llm_config where provider<>'anthropic'")" "0"

# Verbatim rollback from the header (lines "--   <sql>" under "Rollback")
sed -n '/^-- Rollback/,/^$/p' "$MIG" | grep '^--   ' | sed 's/^--   //' > "$S/rollback.sql"
eq "rollback has 2 statements" "$(grep -c ';' "$S/rollback.sql")" "2"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
eq "after rollback: openrouter no longer listed" "$(CON | grep -c openrouter)" "0"
P -c "update llm_config set provider='openrouter' where orchestration_layer='email_triage'" >/dev/null 2>&1 && bad "openrouter accepted after rollback" || ok "after rollback: openrouter rejected again"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "239 re-applies after rollback" || bad "re-apply after rollback failed"
eq "…and lists openrouter again" "$(CON | grep -c openrouter)" "1"
echo; [ $FAIL = 0 ] && echo "all passed" || echo "FAILURES"; exit $FAIL
