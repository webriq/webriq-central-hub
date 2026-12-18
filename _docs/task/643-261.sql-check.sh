#!/usr/bin/env bash
# Task 643 — migration 261 (the Desk reminder's pg_cron job moves from '0 0 * * *' to '0 22 * * *') on a throwaway local Postgres 17 (loopback TCP) built from the
# REAL chain 001-259 (extension-dependent migrations fail and are skipped; each skip is listed). 260 and 261 are held back. pg_cron and Vault are stubbed AFTER the
# chain, then 260 creates the job, then 261 is applied, re-applied, rolled back and applied again.
# Proves: only the schedule changes (command byte-identical, Vault guard still there, still one job, same jobid), re-run safe, rollback restores '0 0 * * *'
# exactly, apply again works, and the guarded skips (no pg_cron, no job) give a NOTICE and never abort.
# Usage: bash _docs/task/643-261.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54643; FAIL=0
M260="$D/supabase/migrations/260_desk_due_today_reminder.sql"; M261="$D/supabase/migrations/261_desk_reminder_0600.sql"; DOWN="$D/supabase/rollbacks/261_down.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 260_*|261_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg643" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg643" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg643" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg643.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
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
for m in 147 181 196 211 215 248; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.alter_job(j bigint, schedule text default null, command text default null) returns void language sql as $$ update cron.job set schedule = coalesce(alter_job.schedule, job.schedule), command = coalesce(alter_job.command, job.command) where jobid = j $$;
create function cron.unschedule(n text) returns boolean language sql as $$ with d as (delete from cron.job where jobname = n returning 1) select exists (select 1 from d) $$;
create table vault.secrets (name text, decrypted_secret text);
create view vault.decrypted_secrets as select * from vault.secrets;
insert into vault.secrets values ('app_base_url','https://x'),('cron_secret_key','s');
SQL
JOB() { P -c "select count(*)||'|'||coalesce(min(schedule),'-') from cron.job where jobname='desk-due-today'"; }
CMDSUM() { P -c "select md5(command) from cron.job where jobname='desk-due-today'"; }
JID() { P -c "select jobid from cron.job where jobname='desk-due-today'"; }

echo "== 260 creates the job"
P -v ON_ERROR_STOP=1 -f "$M260" >/dev/null 2>"$S/260.err" && ok "260 applies" || bad "260 applies: $(grep -i error "$S/260.err" | head -3)"
eq "job after 260" "$(JOB)" "1|0 0 * * *"
C0=$(CMDSUM); J0=$(JID)
eq "command has the Vault guard" "$(P -c "select (command like '%app_base_url%' and command like '%cron_secret_key%' and command like '%where s.url is not null and s.secret is not null%' and command like '%/api/cron/desk-due-today%')::text from cron.job where jobname='desk-due-today'")" "true"

echo "== apply 261"
P -v ON_ERROR_STOP=1 -f "$M261" >/dev/null 2>"$S/261.err" && ok "261 applies" || bad "261 applies: $(grep -i error "$S/261.err" | head -3)"
eq "schedule is now 06:00 Manila (22:00 UTC), one job" "$(JOB)" "1|0 22 * * *"
eq "command unchanged (md5)" "$(CMDSUM)" "$C0"
eq "same jobid (altered in place)" "$(JID)" "$J0"
P -v ON_ERROR_STOP=1 -f "$M261" >/dev/null 2>"$S/261b.err" && ok "261 re-runs (idempotent)" || bad "261 re-run: $(grep -i error "$S/261b.err" | head -3)"
eq "after re-run: unchanged" "$(JOB)|$(CMDSUM)|$(JID)" "1|0 22 * * *|$C0|$J0"

echo "== rollback"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err" && ok "rollback runs" || bad "rollback: $(grep -i error "$S/down.err" | head -3)"
eq "back to 08:00 Manila, command and jobid unchanged" "$(JOB)|$(CMDSUM)|$(JID)" "1|0 0 * * *|$C0|$J0"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback re-runs" || bad "rollback re-run"
P -v ON_ERROR_STOP=1 -f "$M261" >/dev/null 2>&1 && ok "261 applies again after the rollback" || bad "261 again"
eq "after apply again: 06:00, command and jobid unchanged" "$(JOB)|$(CMDSUM)|$(JID)" "1|0 22 * * *|$C0|$J0"
eq "the 260 table and its row are untouched" "$(P -c "select count(*) from desk_due_today_settings")" "1"

echo "== guarded skips"
P -c "delete from cron.job" >/dev/null
P -v ON_ERROR_STOP=1 -f "$M261" >/dev/null 2>"$S/n1.err"; eq "no job: NOTICE, no job created, no abort" "$(grep -c 'no desk-due-today job' "$S/n1.err")|$(P -c "select count(*) from cron.job")" "1|0"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/n2.err"; eq "rollback with no job: NOTICE, no abort" "$(grep -c 'no desk-due-today job' "$S/n2.err")" "1"
P -c "alter schema cron rename to cron_off" >/dev/null
P -v ON_ERROR_STOP=1 -f "$M261" >/dev/null 2>"$S/n3.err"; eq "no pg_cron: NOTICE, no abort" "$(grep -c 'pg_cron is not installed' "$S/n3.err")" "1"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback with no pg_cron: no abort" || bad "rollback without pg_cron"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "FAILURES"; exit 1; }
