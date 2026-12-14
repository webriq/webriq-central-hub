#!/usr/bin/env bash
# Task 625 — migration 245 (ticket_check_settings, RLS, the daily cron job, the ticket_check LLM layer) on a throwaway local Postgres 17 (loopback TCP)
# built from the REAL chain 001-244 (extension-dependent migrations fail and are skipped; each skip is listed). 245 is held back, then applied.
# pg_cron and Vault are stubbed AFTER the chain (the real extensions are not in a local cluster) so the guarded cron step can be exercised.
# Proves: one seeded singleton (Off, weekdays, 3 / 7 days, default recipients), admin / super_admin read and update, pm / developer / hr / marketing /
# client / anon get nothing and cannot write, no second row, value CHECKs, the cron job '0 21 * * *' reading URL and secret from Vault (nothing hardcoded)
# and updated in place on re-apply, both orchestration_layer CHECKs accept ticket_check (old log rows kept), the ticket_check llm_config row is copied from
# the email_triage row, idempotent re-apply (an admin's setting survives), the guarded skips (no Vault secrets / no pg_cron) and the verbatim rollback.
# Usage: bash _docs/task/625-ticket-check.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54625; FAIL=0
MIG="$D/supabase/migrations/245_ticket_daily_check.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 245_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg625" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg625" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg625" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg625.log" -w start >/dev/null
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

for m in 196 235 239 240 244; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
SQL
eq "before: no ticket_check_settings" "$(P -c "select to_regclass('public.ticket_check_settings') is null")" "t"
eq "before: llm layer email_triage exists (provider copied from it)" "$(P -c "select count(*) from llm_config where orchestration_layer='email_triage'")" "1"
# Stub pg_cron and Vault (a local cluster has neither), AFTER the chain.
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
eq "before: an old email_triage log row (kept after)" "$(P -c "insert into llm_invocation_logs (orchestration_layer, model_used) values ('email_triage','m') returning 1")" "1"

if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/245.err"; then ok "245 applies on the real chain"; else bad "245 applies: $(grep -i error "$S/245.err" | head -3)"; fi
P -c "update ticket_check_settings set enabled = true" >/dev/null
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/245b.err"; then ok "245 re-applies (idempotent)"; else bad "245 re-apply: $(grep -i error "$S/245b.err" | head -3)"; fi
eq "re-apply keeps an admin's change and one row" "$(P -c "select enabled::text||','||count(*) from ticket_check_settings group by enabled")" "true,1"
P -c "update ticket_check_settings set enabled = false" >/dev/null

eq "defaults: off, weekdays, 3 / 7 days, ai on, recipients, no named" "$(P -c "select enabled::text||','||run_days||','||stale_days||','||on_hold_days||','||ai_suggestions::text||','||array_to_string(recipient_roles,'+')||','||cardinality(recipient_profile_ids) from ticket_check_settings")" "false,weekdays,3,7,true,assignees+project_pm+admins,0"
eq "checks default: six switches on" "$(P -c "select count(*) from ticket_check_settings, jsonb_each(checks) where value = 'true'::jsonb")" "6"
eq "cron: one job, 0 21 * * * (05:00 Manila, every day)" "$(P -c "select count(*)||','||min(schedule) from cron.job where jobname='ticket-daily-check'")" "1,0 21 * * *"
eq "cron: URL and secret from Vault, nothing hardcoded" "$(P -c "select (command like '%/api/cron/ticket-daily-check%' and command like '%app_base_url%' and command like '%cron_secret_key%' and command !~ 'https?://')::text from cron.job where jobname='ticket-daily-check'")" "true"
P -c "update cron.job set schedule='0 0 * * *' where jobname='ticket-daily-check'" >/dev/null; P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "cron: re-apply fixes the schedule in place (still one job)" "$(P -c "select count(*)||','||min(schedule) from cron.job where jobname='ticket-daily-check'")" "1,0 21 * * *"
eq "llm_config: ticket_check row copied from email_triage" "$(P -c "select count(*)||','||((select provider||'/'||model_id from llm_config where orchestration_layer='ticket_check') = (select provider||'/'||model_id from llm_config where orchestration_layer='email_triage'))::text from llm_config where orchestration_layer='ticket_check'")" "1,true"
eq "llm_invocation_logs: ticket_check accepted by the CHECK (list = 235's + ticket_check), old rows kept" "$(P -c "select (pg_get_constraintdef(oid) like '%ticket_check%' and pg_get_constraintdef(oid) like '%email_triage%')::text from pg_constraint where conname='llm_invocation_logs_orchestration_layer_check'")|$(P -c "insert into llm_invocation_logs (orchestration_layer, model_used) values ('ticket_check','m') returning 1")|$(P -c "select count(*) from llm_invocation_logs where orchestration_layer='email_triage'")" "true|1|1"
eq "llm_config: ticket_check accepted by the CHECK; bogus layer refused" "$(P -c "select count(*) from llm_config where orchestration_layer='ticket_check'")|$(P -c "insert into llm_config (orchestration_layer, provider, model_id) values ('bogus','openrouter','m')" 2>&1 | grep -c 'violates check')" "1|1"

as() {  # as <n> <sql>: run as an authenticated user (1 admin, 2 pm, 3 developer, 4 client, 5 super_admin, 6 hr, 7 marketing)
  P <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; $2; rollback;
SQL
}
asanon() { P <<SQL
begin; set local role anon; $1; rollback;
SQL
}
for u in "1 admin" "5 super_admin"; do set -- $u
  eq "$2 reads the row" "$(as $1 "select count(*) from ticket_check_settings" | head -1)" "1"
  eq "$2 updates it" "$(as $1 "update ticket_check_settings set stale_days = 5 returning stale_days" | head -1)" "5"
done
for u in "2 pm" "3 developer" "4 client" "6 hr" "7 marketing"; do set -- $u
  eq "$2 reads nothing" "$(as $1 "select count(*) from ticket_check_settings" | head -1)" "0"
  eq "$2 updates nothing" "$(as $1 "with u as (update ticket_check_settings set enabled = true returning 1) select count(*) from u" | head -1)" "0"
done
eq "admin cannot insert a second row, and delete removes nothing (no policy, no grant)" "$(as 1 "insert into ticket_check_settings (id) values (false)" 2>&1 | grep -c -e 'violates' -e 'denied' -e 'row-level')|$(as 1 "with d as (delete from ticket_check_settings returning 1) select count(*) from d" 2>&1 | grep -c -e '^0$' -e 'denied')|$(P -c "select count(*) from ticket_check_settings")" "1|1|1"
eq "authenticated holds select + update only" "$(P -c "select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name='ticket_check_settings' and grantee='authenticated'")" "SELECT,UPDATE"
eq "anon is refused" "$(asanon "select count(*) from ticket_check_settings" 2>&1 | grep -c 'permission denied')" "1"
eq "pm could not enable it (row unchanged)" "$(P -c "select enabled from ticket_check_settings")" "f"
for bad_sql in "stale_days = 0" "stale_days = 61" "on_hold_days = 91" "run_days = 'monthly'" "recipient_roles = array['evil']" "checks = '[]'::jsonb"; do
  eq "CHECK refuses: $bad_sql" "$(P -c "update ticket_check_settings set $bad_sql" 2>&1 | grep -c 'violates check')" "1"
done

echo "== guarded cron"
P -c "delete from cron.job" >/dev/null; P -c "delete from vault.secrets" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/n1.err"; eq "no Vault secrets: NOTICE, no job, migration still commits" "$(grep -c 'Vault secrets app_base_url' "$S/n1.err")|$(P -c "select count(*) from cron.job")|$(P -c "select count(*) from ticket_check_settings")" "1|0|1"
P -c "drop schema cron cascade" >/dev/null 2>&1
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/n2.err"; eq "no pg_cron: NOTICE and the migration still commits" "$(grep -c 'pg_cron is not installed' "$S/n2.err")|$(P -c "select count(*) from ticket_check_settings")" "1|1"

echo "== rollback (verbatim, read out of the migration)"
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
insert into cron.job (jobname, schedule, command) values ('ticket-daily-check', '0 21 * * *', 'x');
create function cron.unschedule(n text) returns boolean language sql as $$ with d as (delete from cron.job where jobname = n returning 1) select exists (select 1 from d) $$;
SQL
awk '/Rollback \(verbatim\)/{f=1;next} /^-- ──────/{if(f)exit} f{sub(/^-- /,"");print}' "$MIG" > "$S/rollback.sql"
if P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err"; then ok "rollback runs"; else bad "rollback: $(head -3 "$S/rb.err")"; fi
eq "rollback: table, job and layer row gone; old email_triage log row kept" "$(P -c "select (to_regclass('public.ticket_check_settings') is null)::text||','||(select count(*) from cron.job where jobname='ticket-daily-check')||','||(select count(*) from llm_config where orchestration_layer='ticket_check')||','||(select count(*) from llm_invocation_logs where orchestration_layer='email_triage')")" "true,0,0,1"
eq "rollback: both CHECKs back to the 235 list (no ticket_check)" "$(P -c "select string_agg((pg_get_constraintdef(oid) like '%ticket_check%')::text, ',' order by conname) from pg_constraint where conname in ('llm_config_orchestration_layer_check','llm_invocation_logs_orchestration_layer_check')")|$(P -c "insert into llm_config (orchestration_layer, provider, model_id) values ('ticket_check','openrouter','m')" 2>&1 | grep -c 'violates check')" "false,false|1"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/245c.err"; then ok "245 applies again after the rollback"; else bad "245 after rollback: $(grep -i error "$S/245c.err" | head -3)"; fi

[ "$FAIL" = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
