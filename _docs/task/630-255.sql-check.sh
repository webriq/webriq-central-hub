#!/usr/bin/env bash
# Migration 255 (task 630: desk_triage_settings.ai_priority / mood_alerts) on a throwaway local Postgres (loopback TCP) built from the REAL chain 001-254
# (extension-dependent migrations are skipped); 255 is held back, then the REAL file is applied.
# Proves: before 255 the new columns are missing (a select naming them fails with 42703, the case the code's fallback handles) while mode / threshold read fine;
# after 255 both columns exist, boolean, not null, default true, the existing row reads true/true (nothing changes at release); only admin / super_admin can
# change them (RLS: pm, developer, marketing, hr, client change 0 rows), staff can read, client and anon cannot; service_role can; re-apply is a no-op; the
# post-apply check is ALL OK and goes red when the default or a policy is weakened; the rollback drops the columns and 255 re-applies.
# Usage: bash _docs/task/630-255.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54255; FAIL=0
MIG="$D/supabase/migrations/255_desk_triage_switches.sql"; DOWN="$D/supabase/rollbacks/255_down.sql"; CHECK="$D/_docs/plan/check-migration-255.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 255_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg255" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg255" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg255" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg255.log" -w start >/dev/null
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
for m in 235 238 244 254; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

U_ADM=00000000-0000-0000-0000-0000000000a1; U_SAD=00000000-0000-0000-0000-0000000000a2; U_PM=00000000-0000-0000-0000-0000000000a3; U_DEV=00000000-0000-0000-0000-0000000000a4
U_MKT=00000000-0000-0000-0000-0000000000a5; U_HR=00000000-0000-0000-0000-0000000000a6; U_CLI=00000000-0000-0000-0000-0000000000a7
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/seed.err" <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_SAD','sad@x'),('$U_PM','pm@x'),('$U_DEV','dev@x'),('$U_MKT','mkt@x'),('$U_HR','hr@x'),('$U_CLI','cli@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='super_admin' where id='$U_SAD'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id='$U_DEV';
update profiles set role='marketing' where id='$U_MKT'; update profiles set role='hr' where id='$U_HR'; update profiles set role='client' where id='$U_CLI';
SQL
[ -s "$S/seed.err" ] && bad "seed failed: $(head -3 "$S/seed.err")"
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.t_try(stmt text) returns text language plpgsql as $$
declare n int;
begin
  begin execute stmt; get diagnostics n = row_count; return 'ok:' || n;
  exception when others then return 'err:' || sqlstate; end;
end $$;
grant execute on function public.t_try(text) to authenticated, service_role, anon;
SQL
asu() { printf "begin; set local role authenticated; set local test.uid = '%s'; %s rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^(ok|err|[0-9a-z:]+$)"; }
tr_() { asu "$1" "select public.t_try(\$q\$$2\$q\$);"; }
snapp() { P -c "select md5(coalesce((select string_agg(column_name||data_type||is_nullable||coalesce(column_default,''), '|' order by column_name) from information_schema.columns where table_schema='public' and table_name='desk_triage_settings'),'') || coalesce((select string_agg(policyname||cmd||coalesce(qual,''), '|' order by policyname) from pg_policies where schemaname='public' and tablename='desk_triage_settings'),''))"; }

echo; echo "== BEFORE 255"
eq "before: the old columns read fine (mode, nonticket_threshold)" "$(P -c "select mode||'/'||nonticket_threshold from desk_triage_settings")" "off/80"
eq "before: selecting the new columns fails with 42703 (undefined_column) — the case loadTriageSettings / loadDeskTriage re-read around" "$(P -c "select public.t_try(\$q\$select ai_priority, mood_alerts from desk_triage_settings\$q\$)")" "err:42703"
eq "before: an update naming the new column fails the same way (the PATCH answers 409 not_migrated); mode alone still saves for an admin" "$(tr_ $U_ADM "update desk_triage_settings set ai_priority=false")/$(tr_ $U_ADM "update desk_triage_settings set mode='live'")" "err:42703/ok:1"
SNAP0=$(snapp)
P -c "update desk_triage_settings set mode='live', nonticket_threshold=85" >/dev/null

echo; echo "== PASS: the REAL migration 255"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/apply.err" && ok "255 applies" || bad "255 failed: $(head -3 "$S/apply.err")"
eq "after: the existing row reads true/true (nothing changes at release) and kept its mode and threshold" "$(P -c "select ai_priority||'/'||mood_alerts||'/'||mode||'/'||nonticket_threshold from desk_triage_settings")" "true/true/live/85"
eq "after: both columns are boolean, not null, default true" "$(P -c "select string_agg(column_name||':'||data_type||':'||is_nullable||':'||column_default, ',' order by column_name) from information_schema.columns where table_schema='public' and table_name='desk_triage_settings' and column_name in ('ai_priority','mood_alerts')")" "ai_priority:boolean:NO:true,mood_alerts:boolean:NO:true"
eq "after: NULL is refused for either column" "$(P -c "select public.t_try(\$q\$update desk_triage_settings set ai_priority=null\$q\$)")/$(P -c "select public.t_try(\$q\$update desk_triage_settings set mood_alerts=null\$q\$)")" "err:23502/err:23502"
for ru in admin:$U_ADM super_admin:$U_SAD; do r=${ru%%:*}; u=${ru##*:}
  eq "RLS: $r changes ai_priority and mood_alerts" "$(tr_ $u "update desk_triage_settings set ai_priority=false, mood_alerts=false")" "ok:1"
done
for ru in pm:$U_PM developer:$U_DEV marketing:$U_MKT hr:$U_HR client:$U_CLI; do r=${ru%%:*}; u=${ru##*:}
  eq "RLS: $r changes nothing (0 rows)" "$(tr_ $u "update desk_triage_settings set ai_priority=false")" "ok:0"
done
eq "after the refused updates the switches are still true/true" "$(P -c "select ai_priority||'/'||mood_alerts from desk_triage_settings")" "true/true"
eq "RLS: staff with desk.view_inbox read the switches (pm), a client reads nothing" "$(asu $U_PM "select count(*) from desk_triage_settings where ai_priority;" | tail -1)/$(asu $U_CLI "select count(*) from desk_triage_settings;" | tail -1)" "1/0"
eq "anon (no policy for it) reads and changes 0 rows" "$(printf "begin; set local role anon; select public.t_try(\$q\$select 1 from desk_triage_settings\$q\$), public.t_try(\$q\$update desk_triage_settings set ai_priority=false\$q\$); rollback;\n" | P 2>&1 | /usr/bin/grep -E '^(ok|err)')" "ok:0|ok:0"
eq "service_role (the poll's adminClient) reads and writes" "$(printf "begin; set local role service_role; select public.t_try(\$q\$update desk_triage_settings set mood_alerts=true\$q\$); rollback;\n" | P 2>&1 | /usr/bin/grep -E '^ok')" "ok:1"
eq "the singleton is intact: still exactly one row, a second insert is refused" "$(P -c "select count(*) from desk_triage_settings")/$(P -c "select public.t_try(\$q\$insert into desk_triage_settings (id) values (false)\$q\$)")" "1/err:23514"

CHK=$(P -f "$CHECK" | /usr/bin/grep -E "^99\|"); eq "post-apply check SQL" "$CHK" "99|ALL OK|t|"
P -c "alter table desk_triage_settings alter column ai_priority drop default" >/dev/null
eq "post-apply check goes red when a default is dropped (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)" "f"
P -c "alter table desk_triage_settings alter column ai_priority set default true" >/dev/null
P -c "create policy desk_triage_settings_extra on desk_triage_settings for update to authenticated using (true)" >/dev/null
eq "post-apply check goes red when an extra policy is added (negative test)" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|' | cut -d'|' -f3)" "f"
P -c "drop policy desk_triage_settings_extra on desk_triage_settings" >/dev/null
eq "post-apply check is ALL OK again" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|')" "99|ALL OK|t|"

SNAP1=$(snapp)
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "re-apply succeeds" || bad "re-apply failed"
eq "re-apply is a no-op (columns + policies, same md5)" "$(snapp)" "$SNAP1"
eq "re-apply keeps an admin's choice (false stays false)" "$(P -c "update desk_triage_settings set ai_priority=false" >/dev/null; P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; P -c "select ai_priority from desk_triage_settings")" "f"

P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback runs" || bad "rollback failed"
eq "rollback: columns and policies equal the pre-255 snapshot (md5)" "$(snapp)" "$SNAP0"
eq "rollback: mode and threshold untouched" "$(P -c "select mode||'/'||nonticket_threshold from desk_triage_settings")" "live/85"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback is idempotent" || bad "second rollback failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "255 re-applies after the rollback" || bad "re-apply after rollback failed"
eq "post-apply check ALL OK after rollback + re-apply" "$(P -f "$CHECK" | /usr/bin/grep -E '^99\|')" "99|ALL OK|t|"

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
