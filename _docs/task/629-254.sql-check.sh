#!/usr/bin/env bash
# Task 629 — migration 254 (Desk Suggest reply: layer CHECKs, llm_config row copied from email_triage, desk.suggest_reply seed) on a throwaway local
# Postgres (loopback TCP) built from the REAL chain 001-252 (extension-dependent migrations fail and are skipped; 245 and 196 are in the chain).
# Proves: applies; the row copies provider + model_id from email_triage (changed first, so nothing is hard-coded) with max_tokens 700 / temp 0.3;
# both CHECKs accept the layer and still refuse others, the logs one stays NOT VALID; seed = catalog defaults (5 rows); a re-run is a no-op and keeps an
# admin's change; without email_triage it falls back to classification with a NOTICE; with neither it fails and leaves the CHECKs untouched; the rollback
# restores the exact CHECK definitions and removes the rows; 254 re-applies.
# Usage: bash _docs/task/629-254.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=${PORT:-54254}; FAIL=0
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 254_*|2[6-9]*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg254" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg254" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg254" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg254.log" -w start >/dev/null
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
for m in 196 235 245 247; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

MIG="$D/supabase/migrations/254_desk_suggest_reply.sql"; DOWN="$D/supabase/rollbacks/254_down.sql"
cdef() { P -c "select md5(coalesce((select pg_get_constraintdef(oid) from pg_constraint where conname='llm_config_orchestration_layer_check'),'-') || coalesce((select pg_get_constraintdef(oid) from pg_constraint where conname='llm_invocation_logs_orchestration_layer_check'),'-'))"; }
INS_LOG() { P -c "insert into llm_invocation_logs (orchestration_layer, model_used, input_tokens, output_tokens, cost_usd, duration_ms, status) values ('$1','m',1,1,0,1,'success')" 2>&1; }
eq "baseline: a classification and an email_triage row exist" "$(P -c "select count(*) from llm_config where orchestration_layer in ('classification','email_triage') and is_active")" 2
P -c "update llm_config set provider='openrouter', model_id='test/vendor-model-x' where orchestration_layer='email_triage'" >/dev/null
D0=$(cdef)
eq "baseline: the layer is refused before 254" "$(P -c "insert into llm_config (orchestration_layer, model_id, max_tokens, temperature, is_active) values ('desk_reply_suggest','m',1,0,true)" 2>&1 | /usr/bin/grep -c 'violates check')" 1
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply1.out" 2>&1 && ok "254 applies" || bad "254 apply failed: $(tail -3 "$S/apply1.out")"
eq "row copies provider + model from email_triage" "$(P -c "select provider||'/'||model_id||'/'||max_tokens||'/'||temperature||'/'||is_active from llm_config where orchestration_layer='desk_reply_suggest'")" "openrouter/test/vendor-model-x/700/0.30/true"
eq "llm_config still refuses another layer" "$(P -c "insert into llm_config (orchestration_layer, model_id, max_tokens, temperature, is_active) values ('nope','m',1,0,true)" 2>&1 | /usr/bin/grep -c 'violates check')" 1
INS_LOG desk_reply_suggest >/dev/null
eq "logs CHECK accepts the layer (row written)" "$(P -c "select count(*) from llm_invocation_logs where orchestration_layer='desk_reply_suggest'")" 1
eq "logs CHECK still refuses another layer" "$(INS_LOG nope | /usr/bin/grep -c 'violates check')" 1
eq "logs CHECK is NOT VALID, llm_config CHECK is validated" "$(P -c "select string_agg(conname||':'||convalidated, ',' order by conname) from pg_constraint where conname in ('llm_config_orchestration_layer_check','llm_invocation_logs_orchestration_layer_check')")" "llm_config_orchestration_layer_check:true,llm_invocation_logs_orchestration_layer_check:false"
eq "seed: 5 rows, pm all, others none" "$(P -c "select count(*)||'/'||string_agg(role||'='||scope, ',' order by role) from role_permissions where action='desk.suggest_reply'")" "5/client=none,developer=none,hr=none,marketing=none,pm=all"
D1=$(cdef)
P -c "update llm_config set model_id='admin/changed' where orchestration_layer='desk_reply_suggest'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "254 re-applies" || bad "re-apply failed"
eq "re-run keeps the admin's model" "$(P -c "select model_id from llm_config where orchestration_layer='desk_reply_suggest'")" "admin/changed"
eq "re-run: still 5 seed rows, 1 llm_config row" "$(P -c "select (select count(*) from role_permissions where action='desk.suggest_reply')||'/'||(select count(*) from llm_config where orchestration_layer='desk_reply_suggest')")" "5/1"
eq "re-run: CHECK definitions unchanged" "$(cdef)" "$D1"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "254_down runs" || bad "rollback failed"
eq "rollback: rows gone" "$(P -c "select (select count(*) from role_permissions where action='desk.suggest_reply')||'/'||(select count(*) from llm_config where orchestration_layer='desk_reply_suggest')")" "0/0"
eq "rollback: CHECK definitions equal the pre-254 ones" "$(cdef)" "$D0"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "254_down is re-runnable" || bad "rollback twice failed"
P -c "delete from llm_config where orchestration_layer='email_triage'" >/dev/null
P -c "update llm_config set provider='anthropic', model_id='test/classification-model' where orchestration_layer='classification'" >/dev/null
OUT=$(P -v ON_ERROR_STOP=1 -f "$MIG" 2>&1)
eq "no email_triage: NOTICE raised" "$(echo "$OUT" | /usr/bin/grep -c 'no active email_triage')" 1
eq "no email_triage: row copies the classification model" "$(P -c "select provider||'/'||model_id from llm_config where orchestration_layer='desk_reply_suggest'")" "anthropic/test/classification-model"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1
P -c "update llm_config set is_active=false where orchestration_layer='classification'" >/dev/null
D2=$(cdef)
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply3.out" 2>&1 && bad "254 applied with no model to copy" || ok "no email_triage and no classification: 254 fails"
eq "failed apply leaves the CHECKs and rows untouched" "$(cdef)/$(P -c "select count(*) from llm_config where orchestration_layer='desk_reply_suggest'")/$(P -c "select count(*) from role_permissions where action='desk.suggest_reply'")" "$D2/0/0"
echo; [ "$FAIL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit $FAIL
