#!/usr/bin/env bash
# Task 596 — migration 235 (AI email triage: settings, staff-only inbox_triage + guard, llm layer) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-234 (extension-dependent migrations fail and are skipped). 235 is held back, then applied.
# Proves: tables, seeds and re-apply; the llm CHECKs extended (old layers kept) and the email_triage row copied from classification;
# the guard (session writes refused, AI answer immutable, mood correction allowed); RLS (pm reads, developer/client see nothing,
# a client who can read the inbox row still sees no triage row); settings RLS; cascade; the verbatim rollback and a re-apply.
# Usage: bash _docs/task/596-email-triage.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54596; FAIL=0
MIG="$D/supabase/migrations/235_email_triage.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 235_email_triage.sql) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg596" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg596" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg596" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg596.log" -w start >/dev/null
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

eq "before 235: no triage tables" "$(P -c "select (to_regclass('public.inbox_triage') is null and to_regclass('public.desk_triage_settings') is null)::text")" "true"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/apply.err" && ok "235 applies" || { bad "235 apply failed"; cat "$S/apply.err"; }
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "235 re-applies (idempotent)" || bad "235 re-apply failed"

# Seeds and the llm layer
eq "settings: one row, mode off, threshold 80" "$(P -c "select count(*)||'|'||min(mode)||'|'||min(nonticket_threshold) from desk_triage_settings")" "1|off|80"
eq "email_triage copies classification (provider, model)" "$(P -c "select (e.provider is not distinct from c.provider and e.model_id = c.model_id and e.is_active)::text from llm_config e, llm_config c where e.orchestration_layer='email_triage' and c.orchestration_layer='classification'")" "true"
for c in llm_config_orchestration_layer_check llm_invocation_logs_orchestration_layer_check; do
  D=$(P -c "select pg_get_constraintdef(oid) from pg_constraint where conname='$c'")
  [[ "$D" == *email_triage* && "$D" == *translate* && "$D" == *classification* ]] && ok "$c has email_triage and keeps the old layers" || bad "$c: $D"
done
P -c "update llm_config set model_id='admin-picked-model' where orchestration_layer='email_triage'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "re-apply keeps an admin's model choice" "$(P -c "select model_id from llm_config where orchestration_layer='email_triage'")" "admin-picked-model"
eq "bad mode rejected" "$(P -c "update desk_triage_settings set mode='on'" 2>&1 | grep -c check)" "1"
eq "threshold 49 rejected" "$(P -c "update desk_triage_settings set nonticket_threshold=49" 2>&1 | grep -c check)" "1"

# People: pm, developer, admin, client (with a customer) — profiles via auth.users, roles set as superuser
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/people.err" <<'SQL' || { bad "seeding people failed"; cat "$S/people.err"; }
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9001', 'Triage Test Co') on conflict do nothing;
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1','pm@x.test'), ('00000000-0000-0000-0000-0000000000a2','dev@x.test'),
 ('00000000-0000-0000-0000-0000000000a3','admin@x.test'), ('00000000-0000-0000-0000-0000000000a4','client@x.test');
insert into profiles (id, role) values
 ('00000000-0000-0000-0000-0000000000a1','pm'), ('00000000-0000-0000-0000-0000000000a2','developer'),
 ('00000000-0000-0000-0000-0000000000a3','admin'), ('00000000-0000-0000-0000-0000000000a4','client')
on conflict (id) do update set role = excluded.role;
update profiles set customer_id = 'WRQ-CLIENT-9001' where id = '00000000-0000-0000-0000-0000000000a4';
SQL
PM=00000000-0000-0000-0000-0000000000a1; DEV=00000000-0000-0000-0000-0000000000a2; ADM=00000000-0000-0000-0000-0000000000a3; CLI=00000000-0000-0000-0000-0000000000a4
ID=$(P -c "insert into inbox (subject, status, channel, customer_id) values ('Site down', 'open', 'email', 'WRQ-CLIENT-9001') returning id" 2>&1 | head -1)
if [[ "$ID" =~ ^[0-9a-f-]{36}$ ]]; then ok "seeded an inbox row"; else bad "seed inbox row failed: $ID"; fi
AS() { local who=$1; shift; P -c "set role authenticated; set test.uid = '$who'; $*" 2>&1 | tail -1; }

# Guard: the poll (service role / owner) writes; sessions can't
P -c "insert into inbox_triage (inbox_id, ticket, severity, mood, mood_current, evidence, confidence, model, mode, would_alert) values ('$ID','TICKET','CRITICAL','IRATE','IRATE','{\"mood\":\"FIX IT NOW\"}',92,'m','dry_run',true)" >/dev/null 2>"$S/ins.err" && ok "trusted writer inserts a triage row" || { bad "trusted insert failed"; cat "$S/ins.err"; }
eq "service_role insert works" "$(P -c "set role service_role; insert into inbox_triage (inbox_id, ticket, mood, confidence, mode) values ('$ID','TICKET','NEUTRAL',50,'live') on conflict (inbox_id) do nothing; select 'done'" 2>&1 | tail -1)" "done"
OUT=$(P -c "set role authenticated; set test.uid = '$ADM'; insert into inbox_triage (inbox_id, ticket, mood, confidence, mode) values ('$ID','TICKET','NEUTRAL',50,'live')" 2>&1)
[[ "$OUT" =~ (row-level security|written by the email poll|permission denied) ]] && ok "a session insert is refused" || bad "a session insert was not refused: $OUT"
eq "a session update (admin) changes nothing" "$(AS $ADM "with u as (update inbox_triage set mood_current='NEUTRAL' where inbox_id='$ID' returning 1) select count(*) from u")" "0"
eq "a session delete changes nothing" "$(AS $ADM "with d as (delete from inbox_triage where inbox_id='$ID' returning 1) select count(*) from d")" "0"
eq "the AI mood can't change" "$(P -c "update inbox_triage set mood='NEUTRAL' where inbox_id='$ID'" 2>&1 | grep -c 'cannot be changed')" "1"
eq "the evidence can't change" "$(P -c "update inbox_triage set evidence='{}' where inbox_id='$ID'" 2>&1 | grep -c 'cannot be changed')" "1"
eq "the ticket answer can't change" "$(P -c "update inbox_triage set ticket='NON_TICKET', reason='spam', severity=null where inbox_id='$ID'" 2>&1 | grep -c 'cannot be changed')" "1"
P -c "update inbox_triage set mood_current='FRUSTRATED', mood_override_by='$PM', mood_override_at=now(), alerted_at=now(), applied=true where inbox_id='$ID'" >/dev/null 2>&1 && ok "mood correction, alerted_at and applied may change" || bad "allowed columns refused"
eq "stored: AI mood kept, correction set" "$(P -c "select mood||'|'||mood_current||'|'||(mood_override_by is not null) from inbox_triage where inbox_id='$ID'")" "IRATE|FRUSTRATED|true"
eq "NON_TICKET without a reason rejected" "$(P -c "insert into inbox (subject,status,channel) values ('x','open','email') returning id" | head -1 | xargs -I{} $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt -c "insert into inbox_triage (inbox_id, ticket, mood, confidence, mode) values ('{}','NON_TICKET','NEUTRAL',90,'live')" 2>&1 | grep -c inbox_triage_reason_matches)" "1"

# RLS
eq "pm (desk.view_inbox all) sees the triage row" "$(AS $PM "select count(*) from inbox_triage where inbox_id='$ID'")" "1"
eq "developer (desk.view_inbox none) sees nothing" "$(AS $DEV "select count(*) from inbox_triage")" "0"
eq "the client can read their inbox row" "$(AS $CLI "select count(*) from inbox where id='$ID'")" "1"
eq "…but sees no triage row (mood never reaches a client)" "$(AS $CLI "select count(*) from inbox_triage")" "0"
eq "pm reads the settings" "$(AS $PM "select mode from desk_triage_settings")" "off"
eq "client can't read the settings" "$(AS $CLI "select count(*) from desk_triage_settings")" "0"
eq "pm can't change the settings" "$(AS $PM "with u as (update desk_triage_settings set mode='live' returning 1) select count(*) from u")" "0"
eq "admin changes the settings" "$(AS $ADM "with u as (update desk_triage_settings set mode='dry_run', updated_by='$ADM' returning 1) select count(*) from u")" "1"
eq "settings now dry_run" "$(P -c "select mode from desk_triage_settings")" "dry_run"

# Cascade: deleting the ticket removes its triage row (the guard lets the FK action through)
P -c "delete from inbox where id='$ID'" >/dev/null 2>"$S/del.err" && ok "deleting the ticket works" || { bad "ticket delete failed"; cat "$S/del.err"; }
eq "its triage row went with it" "$(P -c "select count(*) from inbox_triage where inbox_id='$ID'")" "0"

# Rollback, verbatim from the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────/p' "$MIG" | grep -E '^-- (drop|delete|alter)' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback statements read from the header" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "8"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err" && ok "rollback runs" || { bad "rollback failed"; cat "$S/rb.err"; }
eq "after rollback: no tables, no function, no llm row" "$(P -c "select (to_regclass('public.inbox_triage') is null and to_regclass('public.desk_triage_settings') is null and to_regprocedure('public.inbox_triage_guard()') is null and not exists (select 1 from llm_config where orchestration_layer='email_triage'))::text")" "true"
D=$(P -c "select pg_get_constraintdef(oid) from pg_constraint where conname='llm_config_orchestration_layer_check'")
[[ "$D" != *email_triage* && "$D" == *translate* ]] && ok "after rollback: llm_config CHECK back to 195's list" || bad "llm_config check after rollback: $D"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "235 re-applies after the rollback" || bad "re-apply after rollback failed"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "FAILURES"; exit $FAIL
