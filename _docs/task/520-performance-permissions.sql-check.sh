#!/usr/bin/env bash
# Task 520 — migration 222 (Team Performance permission seed) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-219 (extension-dependent migrations fail and are skipped). 222 does not depend on 220/221 (it only needs 196's role_permissions);
# set MIGDIR to a dir holding 220/221 as well to run the full 001-221 chain.
# Proves: 15 rows = catalog defaults, my_permission() defaults per role, admin/super_admin always all, idempotent re-apply, an
# operator-changed value is kept, no history rows from the seed, verbatim rollback leaves approve_exception untouched.
# Usage: bash _docs/task/520-performance-permissions.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="${MIGDIR:-$D/supabase/migrations}"; PORT=54520; FAIL=0
MIG="$D/supabase/migrations/222_role_permissions_performance_seed.sql"
trap '$B/pg_ctl -D "$S/pg520" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg520" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg520" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg520.log" -w start >/dev/null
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
for f in $(ls "$M"/*.sql | sort); do
  case "$(basename "$f")" in 222_*) continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly, skipped (extension-dependent):$skipped"
for m in 196 219; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
SQL
KEYS="'nav.team_performance','performance.spot_check','performance.verify_improvement'"
mp() { P <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; select public.my_permission('$2'); rollback;
SQL
}
matrix() {  # prints role:key=value for every staff + client user
  for u in 1:admin 2:super_admin 3:pm 4:developer 5:hr 6:marketing 7:client; do
    for k in nav.team_performance performance.spot_check performance.verify_improvement performance.approve_exception; do
      echo "${u#*:}.$k=$(mp ${u%%:*} $k | tail -1)"; done; done; }

# before 222: approve_exception is seeded (219), the new keys are not
eq "before: rows for the 3 new keys" "$(P -c "select count(*) from role_permissions where action in ($KEYS)")" 0
eq "before: approve_exception rows (219)" "$(P -c "select count(*) from role_permissions where action='performance.approve_exception'")" 5
HIST0=$(P -c "select count(*) from role_permissions_history" 2>/dev/null || echo na)
md5() { cksum | cut -d" " -f1; }
BEFORE=$(matrix)

P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "222 applies" || bad "222 applies"
eq "after: 15 rows for the 3 new keys" "$(P -c "select count(*) from role_permissions where action in ($KEYS)")" 15
eq "after: seed = catalog default (grouped)" "$(P -c "select string_agg(action||':'||role||'='||scope, ',' order by action, role) from role_permissions where action in ($KEYS)")" \
"nav.team_performance:client=none,nav.team_performance:developer=all,nav.team_performance:hr=all,nav.team_performance:marketing=all,nav.team_performance:pm=all,performance.spot_check:client=none,performance.spot_check:developer=none,performance.spot_check:hr=none,performance.spot_check:marketing=none,performance.spot_check:pm=all,performance.verify_improvement:client=none,performance.verify_improvement:developer=none,performance.verify_improvement:hr=none,performance.verify_improvement:marketing=none,performance.verify_improvement:pm=all"
eq "no history rows from the seed" "$(P -c "select count(*) from role_permissions_history" 2>/dev/null || echo na)" "$HIST0"
eq "history trigger re-enabled" "$(P -c "select tgenabled from pg_trigger where tgname='role_permissions_log'")" O
M1=$(matrix)
eq "approve_exception resolution unchanged by 222" "$(echo "$M1" | grep approve_exception)" "$(echo "$BEFORE" | grep approve_exception)"
echo "$M1" | grep -E "^(admin|super_admin)\." | grep -vc "=all" | { read n; eq "admin and super_admin resolve all keys to all" "$n" 0; }
eq "pm: all three keys + approve = all" "$(echo "$M1" | grep '^pm\.' | grep -c '=all')" 4
eq "developer: nav only" "$(echo "$M1" | grep '^developer\.' | grep '=all' | tr '\n' ' ')" "developer.nav.team_performance=all "
eq "hr: nav only" "$(echo "$M1" | grep '^hr\.' | grep '=all' | tr '\n' ' ')" "hr.nav.team_performance=all "
eq "marketing: nav only" "$(echo "$M1" | grep '^marketing\.' | grep '=all' | tr '\n' ' ')" "marketing.nav.team_performance=all "
eq "client: nothing" "$(echo "$M1" | grep '^client\.' | grep -c '=all')" 0

# idempotent + operator change kept
P -v ON_ERROR_STOP=1 -c "update role_permissions set scope='none' where role='pm' and action='performance.spot_check'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "222 re-applies" || bad "222 re-applies"
eq "re-apply: still 15 rows" "$(P -c "select count(*) from role_permissions where action in ($KEYS)")" 15
eq "re-apply keeps the operator's pm spot_check = none" "$(P -c "select scope from role_permissions where role='pm' and action='performance.spot_check'")" none
eq "narrowed value takes effect (pm)" "$(mp 3 performance.spot_check | tail -1)" none

# verbatim rollback (the statement in the migration header)
P -v ON_ERROR_STOP=1 -c "delete from public.role_permissions where action in ($KEYS)" >/dev/null
eq "rollback: new keys gone" "$(P -c "select count(*) from role_permissions where action in ($KEYS)")" 0
eq "rollback: approve_exception intact" "$(P -c "select count(*) from role_permissions where action='performance.approve_exception'")" 5
[ "$(matrix)" = "$BEFORE" ] && ok "rollback: matrix identical to before" || bad "rollback: matrix differs"
grep -q "delete from public.role_permissions where action in ('nav.team_performance','performance.spot_check','performance.verify_improvement')" "$MIG" && ok "rollback statement present verbatim in the migration header" || bad "rollback statement in header"
[ $FAIL = 0 ] && echo "ALL PASSED" || { echo "FAILURES"; exit 1; }
