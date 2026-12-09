#!/usr/bin/env bash
# Task 603 — migration 238 (AI triage digest marker + guarded pg_cron job) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-237 (extension-dependent migrations fail and are skipped). 238 is held back, then applied.
# Proves: the column and re-apply; without pg_cron the cron step is skipped with a NOTICE (never aborts); with a stand-in cron schema:
# missing Vault secrets → not scheduled, secrets present → scheduled Mon-Fri 00:00 UTC with the URL/secret read from Vault (nothing
# hardcoded), re-apply alters instead of duplicating; the once-a-day compare-and-set claim; the verbatim rollback and a re-apply.
# Usage: bash _docs/task/603-triage-digest.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54603; FAIL=0
MIG="$D/supabase/migrations/238_triage_digest.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 238_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg603" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg603" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg603" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg603.log" -w start >/dev/null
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

for m in 147 196 235; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

eq "before 238: no marker column" "$(P -c "select count(*) from information_schema.columns where table_name='desk_triage_settings' and column_name='last_digest_at'")" "0"
OUT=$(P -v ON_ERROR_STOP=1 -f "$MIG" 2>&1); RC=$?
[ $RC = 0 ] && ok "238 applies without pg_cron (never aborts)" || { bad "238 apply failed"; echo "$OUT"; }
[[ "$OUT" == *"pg_cron is not installed"* ]] && ok "…and says so with a NOTICE" || bad "no NOTICE about pg_cron: $OUT"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "238 re-applies (idempotent)" || bad "238 re-apply failed"
eq "marker column added, null" "$(P -c "select count(*)||'|'||coalesce(max(last_digest_at)::text,'NULL') from desk_triage_settings")" "1|NULL"

# Once-a-day claim (the route's compare-and-set): first claim wins, a parallel one gets 0 rows, tomorrow's wins again
C() { P -c "with u as (update desk_triage_settings set last_digest_at = '$1' where id and $2 returning 1) select count(*) from u"; }
eq "first claim (marker null) wins" "$(C 2026-12-08T00:00:05Z "last_digest_at is null")" "1"
eq "a parallel claim on the old value gets nothing" "$(C 2026-12-08T00:00:06Z "last_digest_at is null")" "0"
eq "a retry the same day (value now set) — route compares with what it read" "$(C 2026-12-08T00:10:00Z "last_digest_at = '2026-12-07T00:00:00Z'")" "0"
eq "next day's claim on the current value wins" "$(C 2026-12-09T00:00:05Z "last_digest_at = '2026-12-08T00:00:05Z'")" "1"
eq "restore after a load failure (only if still ours)" "$(C 2026-12-08T00:00:05Z "last_digest_at = '2026-12-09T00:00:05Z'")" "1"

# Stand-in pg_cron (job table + schedule/alter_job/unschedule) to test the guarded scheduling path
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/cron.err" <<'SQL' || { bad "stand-in cron failed"; cat "$S/cron.err"; }
create schema if not exists cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null) returns void language sql as $$ update cron.job set schedule = coalesce(alter_job.schedule, cron.job.schedule), command = coalesce(alter_job.command, cron.job.command) where jobid = job_id $$;
create function cron.unschedule(n text) returns boolean language sql as $$ with d as (delete from cron.job where jobname = n returning 1) select count(*) > 0 from d $$;
SQL
OUT=$(P -v ON_ERROR_STOP=1 -f "$MIG" 2>&1)
[[ "$OUT" == *"Vault secrets"* ]] && ok "pg_cron present, Vault secrets missing → NOTICE" || bad "no Vault NOTICE: $OUT"
eq "…and not scheduled" "$(P -c "select count(*) from cron.job where jobname='desk-triage-digest'")" "0"
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('app_base_url', 'https://hub.test'), ('cron_secret_key', 'not-a-real-secret');
SQL
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "238 applies with pg_cron and Vault" || bad "238 apply with cron failed"
eq "scheduled once, Mon-Fri 00:00 UTC (08:00 Manila)" "$(P -c "select count(*)||'|'||min(schedule) from cron.job where jobname='desk-triage-digest'")" "1|0 0 * * 1-5"
CMD=$(P -c "select command from cron.job where jobname='desk-triage-digest'")
[[ "$CMD" == *"/api/cron/desk-triage-digest"* && "$CMD" == *"name = 'app_base_url'"* && "$CMD" == *"name = 'cron_secret_key'"* && "$CMD" == *"x-cron-secret"* ]] && ok "command posts to the route with URL and secret read from Vault" || bad "command: $CMD"
[[ "$CMD" != *"hub.test"* && "$CMD" != *"not-a-real-secret"* ]] && ok "nothing hardcoded in the job" || bad "job hardcodes a value"
! grep -qE "https?://[a-z]" "$MIG" && ok "migration file has no URL literal" || bad "URL literal in the migration"
P -c "update cron.job set schedule='* * * * *' where jobname='desk-triage-digest'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "re-apply alters the job (still one, schedule restored)" "$(P -c "select count(*)||'|'||min(schedule) from cron.job where jobname='desk-triage-digest'")" "1|0 0 * * 1-5"

# Rollback, verbatim from the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────/p' "$MIG" | grep -E '^-- (do|drop|alter|select)' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback statements read from the header" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "2"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err" && ok "rollback runs" || { bad "rollback failed"; cat "$S/rb.err"; }
eq "after rollback: no column, no job, settings row kept" "$(P -c "select (select count(*) from information_schema.columns where table_name='desk_triage_settings' and column_name='last_digest_at')||'|'||(select count(*) from cron.job where jobname='desk-triage-digest')||'|'||(select count(*) from desk_triage_settings)")" "0|0|1"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "238 re-applies after the rollback" || bad "re-apply after rollback failed"
P -c "drop schema cron cascade" >/dev/null 2>&1
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback also runs where pg_cron is absent" || bad "rollback fails without pg_cron"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "FAILURES"; exit $FAIL
