#!/usr/bin/env bash
# Task 585 — migration 231 (private `performance-guide` bucket + one SELECT policy) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-226 (226 comes from origin/allen-branch until it is on main; extension-dependent migrations fail and are skipped). 231 is held back.
# Proves: the bucket is private with the png/jpeg + 5 MB limits, exactly one policy (SELECT, authenticated), admin / super_admin / pm read the
# bucket's objects, a developer / marketing / client set to nav.team_performance = none (the production state) / anon get nothing, a PM whose
# nav.team_performance is switched to none gets nothing, hr follows its key, other buckets stay invisible, no session can insert / update / delete, idempotent re-apply,
# and the verbatim rollback (read out of the migration).
# Usage: bash _docs/task/585-guide.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54585; FAIL=0
MIG="$D/supabase/migrations/231_performance_guide_storage.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 231_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
if [ ! -e "$S/mig/226_test_project_attachments_hidden.sql" ]; then
  git -C "$D" show origin/allen-branch:supabase/migrations/226_test_project_attachments_hidden.sql > "$S/mig/226_test_project_attachments_hidden.sql"
fi
trap '$B/pg_ctl -D "$S/pg585" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg585" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg585" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg585.log" -w start >/dev/null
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
for m in 196 218 224 226; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

as() {  # as <n> <sql>: run as an authenticated user (1 admin, 2 pm, 3 developer, 4 client, 5 super_admin, 6 hr, 7 marketing), prints the last result
  P <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; $2; rollback;
SQL
}
asanon() { P <<SQL
begin; set local role anon; $1; rollback;
SQL
}
# Supabase grants table access on storage.objects to these roles; RLS (the policy under test) is what filters.
P -c "grant select, insert, update, delete on storage.objects to anon, authenticated, service_role" >/dev/null
BUCKET_COUNT="select count(*) from storage.objects where bucket_id = 'performance-guide'"

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
SQL
eq "before: no performance-guide bucket" "$(P -c "select count(*) from storage.buckets where id = 'performance-guide'")" "0"
# Production state (Allen, task 580): developer and marketing none, client none, pm and hr all. The 222 seed alone gives developer/marketing all.
P -v ON_ERROR_STOP=1 -c "update role_permissions set scope='none' where action='nav.team_performance' and role in ('developer','marketing','client')" >/dev/null
eq "production state: developer, marketing, client = none" "$(P -c "select string_agg(role||'='||scope, ',' order by role) from role_permissions where action='nav.team_performance' and role in ('developer','marketing','client')")" "client=none,developer=none,marketing=none"

if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/231.err"; then ok "231 applies on the real chain"; else bad "231 applies: $(head -3 "$S/231.err")"; fi
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/231b.err"; then ok "231 re-applies (idempotent)"; else bad "231 re-apply: $(head -3 "$S/231b.err")"; fi

eq "bucket: private, 5 MB, png + jpeg" "$(P -c "select public::text||','||file_size_limit||','||array_to_string(allowed_mime_types,'+') from storage.buckets where id='performance-guide'")" "false,5242880,image/png+image/jpeg"
eq "exactly one policy for the bucket" "$(P -c "select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'performance_guide%'")" "1"
eq "policy is SELECT to authenticated" "$(P -c "select cmd||' '||roles::text from pg_policies where policyname='performance_guide_read'")" "SELECT {authenticated}"

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into storage.buckets (id, name, public) values ('other-bucket', 'other-bucket', false) on conflict do nothing;
insert into storage.objects (bucket_id, name) values ('performance-guide', 'overview.score.png'), ('performance-guide', 'open.sidebar.png'), ('other-bucket', 'x.png');
SQL
eq "setup: 2 guide objects, 3 in total" "$(P -c "select count(*) filter (where bucket_id='performance-guide')||'/'||count(*) from storage.objects")" "2/3"

eq "admin reads the guide objects" "$(as 1 "$BUCKET_COUNT")" "2"
eq "super_admin reads the guide objects" "$(as 5 "$BUCKET_COUNT")" "2"
eq "pm reads the guide objects" "$(as 2 "$BUCKET_COUNT")" "2"
eq "developer gets nothing" "$(as 3 "$BUCKET_COUNT")" "0"
eq "hr follows its key (all in production): reads" "$(as 6 "$BUCKET_COUNT")" "2"
eq "marketing gets nothing" "$(as 7 "$BUCKET_COUNT")" "0"
eq "client gets nothing" "$(as 4 "$BUCKET_COUNT")" "0"
eq "anon gets nothing" "$(asanon "$BUCKET_COUNT")" "0"
eq "other buckets stay invisible to the pm" "$(as 2 "select count(*) from storage.objects where bucket_id = 'other-bucket'")" "0"
eq "pm with nav.team_performance = none gets nothing" "$(P <<'SQL'
begin; update role_permissions set scope = 'none' where role='pm' and action='nav.team_performance';
set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000002'; select count(*) from storage.objects where bucket_id = 'performance-guide'; rollback;
SQL
)" "0"
eq "developer switched to all in Settings reads (no hard-coded role list)" "$(P <<'SQL'
begin; update role_permissions set scope = 'all' where role='developer' and action='nav.team_performance';
set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000003'; select count(*) from storage.objects where bucket_id = 'performance-guide'; rollback;
SQL
)" "2"
eq "hr switched to none gets nothing" "$(P <<'SQL'
begin; update role_permissions set scope = 'none' where role='hr' and action='nav.team_performance';
set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000006'; select count(*) from storage.objects where bucket_id = 'performance-guide'; rollback;
SQL
)" "0"
eq "pm with the key restored reads again" "$(as 2 "$BUCKET_COUNT")" "2"

bads() { P -v ON_ERROR_STOP=1 -c "$1" >/dev/null 2>&1 && bad "should be rejected: $2" || ok "rejected: $2"; }
for n in 1 2 5; do
  r=$(P <<SQL 2>&1
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$n';
insert into storage.objects (bucket_id, name) values ('performance-guide', 'new.png');
rollback;
SQL
) ; case "$r" in *"row-level security"*) ok "session $n cannot insert";; *) bad "session $n insert: '$r'";; esac
done
eq "pm update affects 0 rows" "$(P <<'SQL'
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000002';
with u as (update storage.objects set name = 'hacked.png' where bucket_id = 'performance-guide' returning 1) select count(*) from u; rollback;
SQL
)" "0"
eq "admin delete affects 0 rows" "$(P <<'SQL'
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000001';
with d as (delete from storage.objects where bucket_id = 'performance-guide' returning 1) select count(*) from d; rollback;
SQL
)" "0"
eq "guide objects untouched" "$(P -c "$BUCKET_COUNT")" "2"

# verbatim rollback, read out of the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────────/p' "$MIG" | grep -E '^-- (drop|delete)' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback: statements found" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "3"
if P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err"; then ok "rollback runs"; else bad "rollback: $(head -3 "$S/rb.err")"; fi
eq "rollback: bucket, objects and policy gone" "$(P -c "select (select count(*) from storage.buckets where id='performance-guide') + (select count(*) from storage.objects where bucket_id='performance-guide') + (select count(*) from pg_policies where policyname='performance_guide_read')")" "0"
eq "rollback: other bucket survives" "$(P -c "select count(*) from storage.objects where bucket_id='other-bucket'")" "1"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; then ok "re-apply after rollback"; else bad "re-apply after rollback"; fi

[ "$FAIL" = 0 ] && echo "ALL CHECKS PASSED" || { echo "SOME CHECKS FAILED"; exit 1; }
