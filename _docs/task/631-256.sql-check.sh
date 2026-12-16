#!/usr/bin/env bash
# Task 631 — migration 256 (desk_reply_settings: the Settings › AI reply singleton, CHECKs, RLS) on a throwaway local Postgres (loopback TCP) built from the REAL
# chain 001-254 (extension-dependent migrations fail and are skipped; 196 my_permission and 254's desk.suggest_reply seed are in the chain).
# Proves: applies; one seeded row = today's defaults; admin / super_admin read and update; pm (desk.suggest_reply = all) reads but cannot update; developer / hr /
# marketing / client (none) and anon read nothing and cannot write; a role granted the permission can read, and one set back to none cannot; no insert / delete;
# the CHECKs (house rules 1000, days 7-365, draft length) hold; a re-run keeps an admin's change; the verbatim rollback drops the table; 256 re-applies.
# Usage: bash _docs/task/631-256.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=${PORT:-54256}; FAIL=0
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 256_*|2[6-9]*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg256" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg256" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg256" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg256.log" -w start >/dev/null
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
for m in 196 245 254; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

MIG="$D/supabase/migrations/256_desk_reply_settings.sql"; DOWN="$D/supabase/rollbacks/256_down.sql"
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
SQL
eq "before: no desk_reply_settings" "$(P -c "select to_regclass('public.desk_reply_settings') is null")" "t"
eq "baseline: 254 seeded desk.suggest_reply (pm all, developer none)" "$(P -c "select string_agg(role||'='||scope, ',' order by role) from role_permissions where action='desk.suggest_reply'")" "client=none,developer=none,hr=none,marketing=none,pm=all"
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply1.out" 2>&1 && ok "256 applies" || bad "256 apply failed: $(tail -3 "$S/apply1.out")"
eq "one seeded row with today's defaults" "$(P -c "select count(*)||'/'||bool_and(enabled)||'/'||bool_and(house_rules='')||'/'||bool_and(use_kb)||'/'||bool_and(use_past_replies)||'/'||min(past_reply_days)||'/'||min(draft_length) from desk_reply_settings")" "1/true/true/true/true/90/medium"
as() { P <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; $2; rollback;
SQL
}
asanon() { P <<SQL
begin; set local role anon; $1; rollback;
SQL
}
for u in "1 admin" "5 super_admin"; do set -- $u
  eq "$2 reads the row" "$(as $1 "select count(*) from desk_reply_settings" | head -1)" "1"
  eq "$2 updates it" "$(as $1 "update desk_reply_settings set past_reply_days = 30 returning past_reply_days" | head -1)" "30"
done
eq "pm (permission all) reads the row" "$(as 2 "select count(*) from desk_reply_settings" | head -1)" "1"
eq "pm cannot update (0 rows)" "$(as 2 "update desk_reply_settings set enabled = false returning id" | /usr/bin/grep -c .)" "0"
for u in "3 developer" "6 hr" "7 marketing" "4 client"; do set -- $u
  eq "$2 (permission none) reads nothing" "$(as $1 "select count(*) from desk_reply_settings" | head -1)" "0"
  eq "$2 cannot update" "$(as $1 "update desk_reply_settings set enabled = false returning id" | /usr/bin/grep -c .)" "0"
done
eq "anon is refused" "$(asanon "select count(*) from desk_reply_settings" 2>&1 | /usr/bin/grep -c 'permission denied')" "1"
eq "anon cannot write" "$(asanon "update desk_reply_settings set enabled=false" 2>&1 | /usr/bin/grep -c 'permission denied')" "1"
P -c "update role_permissions set scope='all' where role='developer' and action='desk.suggest_reply'" >/dev/null
eq "developer granted the permission can read" "$(as 3 "select count(*) from desk_reply_settings" | head -1)" "1"
eq "...but still cannot update" "$(as 3 "update desk_reply_settings set enabled = false returning id" | /usr/bin/grep -c .)" "0"
P -c "update role_permissions set scope='none' where role='pm' and action='desk.suggest_reply'" >/dev/null
eq "pm set to none can no longer read" "$(as 2 "select count(*) from desk_reply_settings" | head -1)" "0"
P -c "update role_permissions set scope='all' where role='pm' and action='desk.suggest_reply'; update role_permissions set scope='none' where role='developer' and action='desk.suggest_reply'" >/dev/null
P -c "update role_permissions set scope='all' where role='client' and action='desk.suggest_reply'" >/dev/null
eq "client granted the permission (scope all) STILL reads nothing" "$(as 4 "select count(*) from desk_reply_settings" | head -1)" "0"
P -c "update role_permissions set scope='none' where role='client' and action='desk.suggest_reply'" >/dev/null
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000008', 'u8@x') on conflict do nothing;
SQL
NR=$(P -c "select count(*) from profiles where id='00000000-0000-0000-0000-000000000008'")
P -c "update profiles set role = null where id='00000000-0000-0000-0000-000000000008'" >/dev/null 2>&1; NULLOK=$(P -c "select count(*) from profiles where id='00000000-0000-0000-0000-000000000008' and role is null")
if [ "$NULLOK" = "1" ]; then
  P -c "update role_permissions set scope='all' where role='client' and action='desk.suggest_reply'" >/dev/null
  eq "caller with a NULL role reads nothing" "$(as 8 "select count(*) from desk_reply_settings" | head -1)" "0"
  P -c "update role_permissions set scope='none' where role='client' and action='desk.suggest_reply'" >/dev/null
else ok "profiles.role cannot be NULL in this chain (null-role case not reachable; the policy still coalesces it to client)"; fi
eq "authenticated cannot insert a second row" "$(as 1 "insert into desk_reply_settings (id) values (false)" 2>&1 | /usr/bin/grep -c 'permission denied\|violates')" "1"
eq "authenticated cannot delete" "$(as 1 "delete from desk_reply_settings" 2>&1 | /usr/bin/grep -c 'permission denied')" "1"
chk() { P -c "$1" 2>&1 | /usr/bin/grep -c 'violates check'; }
eq "CHECK: house rules 1001 chars refused, 1000 ok" "$(chk "update desk_reply_settings set house_rules = repeat('a', 1001)")/$(chk "update desk_reply_settings set house_rules = repeat('a', 1000)")" "1/0"
eq "CHECK: days 6 and 366 refused, 7 and 365 ok" "$(chk "update desk_reply_settings set past_reply_days = 6")/$(chk "update desk_reply_settings set past_reply_days = 366")/$(chk "update desk_reply_settings set past_reply_days = 7")/$(chk "update desk_reply_settings set past_reply_days = 365")" "1/1/0/0"
eq "CHECK: draft length 'huge' refused, short and long ok" "$(chk "update desk_reply_settings set draft_length = 'huge'")/$(chk "update desk_reply_settings set draft_length = 'short'")/$(chk "update desk_reply_settings set draft_length = 'long'")" "1/0/0"
eq "NOT NULL: house_rules null refused" "$(P -c "update desk_reply_settings set house_rules = null" 2>&1 | /usr/bin/grep -c 'not-null')" "1"
P -c "update desk_reply_settings set enabled=false, house_rules='Be brief.', draft_length='short', past_reply_days=14" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "256 re-applies" || bad "re-apply failed"
eq "re-run keeps the admin's settings" "$(P -c "select count(*)||'/'||bool_and(enabled)||'/'||min(house_rules)||'/'||min(draft_length)||'/'||min(past_reply_days) from desk_reply_settings")" "1/false/Be brief./short/14"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "256_down runs" || bad "rollback failed"
eq "rollback: table gone" "$(P -c "select to_regclass('public.desk_reply_settings') is null")" "t"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "256_down is re-runnable" || bad "rollback twice failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "256 applies again after rollback" || bad "re-apply after rollback failed"
eq "after rollback + re-apply: defaults again" "$(P -c "select count(*)||'/'||bool_and(enabled)||'/'||min(draft_length) from desk_reply_settings")" "1/true/medium"
echo; [ "$FAIL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit $FAIL
