#!/usr/bin/env bash
# Task 524 — migration 228 (escalation ladder storage) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-226 (226 comes from origin/allen-branch until it is on main; extension-dependent migrations fail and are skipped), 228 held back.
# Proves: columns + indexes, the seed (5 rules, go_live null, email off, cap 30), constraints, the role matrix on the four tables
# (admin writes, pm reads, client / anon nothing, log write only for service_role), the keep-trigger on tasks and inbox (a direct session
# write to risk_level is discarded, service_role's persists), idempotent re-apply, and the verbatim rollback (read out of the migration).
# Usage: bash _docs/task/524-escalation.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17;
#        226 is read with `git show origin/allen-branch:...` when it is not in supabase/migrations)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54524; FAIL=0
MIG="$D/supabase/migrations/228_escalation.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 228_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
if [ ! -e "$S/mig/226_test_project_attachments_hidden.sql" ]; then
  git -C "$D" show origin/allen-branch:supabase/migrations/226_test_project_attachments_hidden.sql > "$S/mig/226_test_project_attachments_hidden.sql"
fi
trap '$B/pg_ctl -D "$S/pg524" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg524" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg524" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg524.log" -w start >/dev/null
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
eq "before: no escalation tables" "$(P -c "select count(*) from information_schema.tables where table_name like 'escalation_%'")" "0"

P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name) values ('C524','Co');
insert into projects (name, customer_id, project_type) values ('P524','C524','Content Site');
insert into tasks (project_id, title, status) select id, 'T1', 'open' from projects where name = 'P524';
insert into inbox (subject, channel, priority) values ('I1', 'manual', 'critical');
SQL
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/228.err"; then ok "228 applies on the real chain"; else bad "228 applies: $(head -3 "$S/228.err")"; fi
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/228b.err"; then ok "228 re-applies (idempotent)"; else bad "228 re-apply: $(head -3 "$S/228b.err")"; fi

eq "columns on tasks and inbox" "$(P -c "select count(*) from information_schema.columns where table_name in ('tasks','inbox') and column_name in ('risk_level','risk_raised_at')")" "4"
eq "seed: 5 rules" "$(P -c "select count(*) from escalation_rules")" "5"
eq "seed: every level has in_app+email" "$(P -c "select count(*) from escalation_rules where channels = array['in_app','email']")" "5"
eq "seed: all_hands adds all_pm" "$(P -c "select array_to_string(recipient_roles,',') from escalation_rules where level='all_hands'")" "assignees,assigned_pm,all_pm"
eq "seed: only all_hands has all_pm" "$(P -c "select count(*) from escalation_rules where 'all_pm' = any(recipient_roles)")" "1"
eq "seed: settings go_live null, off, cap 30" "$(P -c "select count(*)||coalesce(go_live_date::text,'null')||email_mode||email_send_cap from escalation_settings group by go_live_date, email_mode, email_send_cap")" "1nulloff30"
bads() { P -c "$1" >/dev/null 2>&1 && bad "should be rejected: $2" || ok "rejected: $2"; }
bads "insert into escalation_rules (level) values ('nope')" "unknown level"
bads "update escalation_rules set recipient_roles = array['boss'] where level='stale'" "unknown role"
bads "update escalation_rules set channels = array['cliq'] where level='stale'" "unknown channel"
bads "update escalation_settings set email_mode = 'maybe'" "bad email_mode"
bads "insert into escalation_settings (id) values (false)" "second settings row"
bads "update escalation_settings set email_send_cap = -1" "negative cap"
bads "update tasks set risk_level = 'panic'" "bad risk_level"

as() {  # as <n> <sql>: run as an authenticated user (n = 1 admin, 2 pm, 3 developer, 4 client, 5 super_admin), prints the last result
  P <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; $2; rollback;
SQL
}
asanon() { P -v ON_ERROR_STOP=1 <<SQL
begin; set local role anon; $1; rollback;
SQL
}
eq "pm reads rules" "$(as 2 "select count(*) from escalation_rules")" "5"
eq "developer reads rules" "$(as 3 "select count(*) from escalation_rules")" "5"
eq "client reads no rules" "$(as 4 "select count(*) from escalation_rules")" "0"
eq "client reads no settings" "$(as 4 "select count(*) from escalation_settings")" "0"
eq "admin edits a rule" "$(as 1 "with u as (update escalation_rules set is_active = false where level='stale' returning 1) select count(*) from u")" "1"
eq "super_admin edits settings" "$(as 5 "with u as (update escalation_settings set email_mode='dry_run' returning 1) select count(*) from u")" "1"
eq "pm cannot edit a rule" "$(as 2 "with u as (update escalation_rules set is_active = false where level='critical' returning 1) select count(*) from u")" "0"
eq "pm cannot edit settings" "$(as 2 "with u as (update escalation_settings set go_live_date = current_date returning 1) select count(*) from u")" "0"
eq "developer cannot edit settings" "$(as 3 "with u as (update escalation_settings set go_live_date = current_date returning 1) select count(*) from u")" "0"
as 2 "insert into escalation_rules (level) values ('stale') on conflict do nothing" >/dev/null 2>&1; eq "pm cannot insert a rule" "$(P -c "select count(*) from escalation_rules")" "5"
eq "rules untouched after the matrix (committed state)" "$(P -c "select count(*) from escalation_rules where is_active")" "5"
P -c "insert into escalation_log (scope, kind) values ('daily','run')" >/dev/null 2>&1 && ok "log: owner insert" || bad "log: owner insert"
P <<SQL >/dev/null 2>&1
begin; set local role service_role; insert into escalation_log (scope, kind, detail) values ('allhands','raise','{"a":1}'); commit;
SQL
eq "log: service_role inserts" "$(P -c "select count(*) from escalation_log")" "2"
eq "log: pm reads" "$(as 2 "select count(*) from escalation_log")" "2"
eq "log: admin reads" "$(as 1 "select count(*) from escalation_log")" "2"
eq "log: developer reads nothing" "$(as 3 "select count(*) from escalation_log")" "0"
eq "log: client reads nothing" "$(as 4 "select count(*) from escalation_log")" "0"
as 1 "insert into escalation_log (scope, kind) values ('daily','run')" >/dev/null 2>&1; eq "log: admin session cannot insert" "$(P -c "select count(*) from escalation_log")" "2"
U1=00000000-0000-0000-0000-000000000002
P -c "insert into escalation_log (scope, kind, recipient_id, digest_day) values ('daily','digest','$U1','2027-01-04')" >/dev/null 2>&1 && ok "digest claim: first insert wins" || bad "digest claim: first insert"
bads "insert into escalation_log (scope, kind, recipient_id, digest_day) values ('daily','digest','$U1','2027-01-04')" "second digest claim for the same recipient and day"
P -c "insert into escalation_log (scope, kind, recipient_id, digest_day) values ('daily','digest','$U1','2027-01-05')" >/dev/null 2>&1 && ok "digest claim: next day is free" || bad "digest claim: next day"
P -c "insert into escalation_log (scope, kind, recipient_id, digest_day) values ('daily','digest','00000000-0000-0000-0000-000000000003','2027-01-04')" >/dev/null 2>&1 && ok "digest claim: another recipient, same day" || bad "digest claim: other recipient"
bads "insert into escalation_log (scope, kind) values ('daily','digest')" "a digest row needs recipient and day"
bads "insert into escalation_log (scope, kind, status) values ('daily','raise','maybe')" "bad log status"
P -c "insert into escalation_log (scope, kind, status, entity_type) values ('daily','raise','failed','task'),('daily','email','ok',null)" >/dev/null 2>&1 && ok "failed raise rows allowed, raise rows are not unique" || bad "failed raise rows"
P -c "insert into escalation_log (scope, kind, recipient_id, digest_day) values ('daily','raise','$U1','2027-01-04'),('daily','raise','$U1','2027-01-04')" >/dev/null 2>&1 && ok "uniqueness applies to digest rows only" || bad "uniqueness leaks to other kinds"
P -c "delete from escalation_log where kind in ('digest','raise','email') and scope='daily'" >/dev/null
asanon "select count(*) from escalation_rules" >/dev/null 2>&1 && bad "anon reads rules" || ok "anon has no access to rules"
asanon "select count(*) from escalation_log" >/dev/null 2>&1 && bad "anon reads log" || ok "anon has no access to the log"

# keep-trigger: a session write to risk_level is discarded, service_role's persists. The title change proves the UPDATE itself went through.
as 1 "update tasks set risk_level = 'overdue', risk_raised_at = now(), title = 'T1b'" >/dev/null 2>&1
P -c "select 1" >/dev/null
eq "tasks: session UPDATE changes other columns" "$(P -c "select title from tasks")" "T1"
P <<SQL >/dev/null 2>&1
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000001'; update tasks set risk_level = 'overdue', risk_raised_at = now(), title = 'T1b'; commit;
SQL
eq "tasks: the session UPDATE went through (title)" "$(P -c "select title from tasks")" "T1b"
eq "tasks: session write to risk_level discarded" "$(P -c "select coalesce(risk_level,'null')||coalesce(risk_raised_at::text,'null') from tasks")" "nullnull"
P <<SQL >/dev/null 2>&1
begin; set local role service_role; update tasks set risk_level = 'critical', risk_raised_at = '2027-01-01T00:00:00Z'; commit;
SQL
eq "tasks: service_role write persists" "$(P -c "select risk_level from tasks")" "critical"
P <<SQL >/dev/null 2>&1
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000001'; update tasks set risk_level = null, risk_raised_at = null, title = 'T1c'; commit;
SQL
eq "tasks: session clear discarded (title changed)" "$(P -c "select risk_level||title from tasks")" "criticalT1c"
P <<SQL >/dev/null 2>&1
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000001'; update inbox set risk_level = 'all_hands', subject = 'I1b'; commit;
SQL
eq "inbox: session UPDATE went through, risk discarded" "$(P -c "select subject||coalesce(risk_level,'null') from inbox")" "I1bnull"
P <<SQL >/dev/null 2>&1
begin; set local role service_role; update inbox set risk_level = 'all_hands', risk_raised_at = now(); commit;
SQL
eq "inbox: service_role write persists" "$(P -c "select risk_level from inbox")" "all_hands"
P <<SQL >/dev/null 2>&1
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-000000000001';
  insert into tasks (project_id, title, status, risk_level, risk_raised_at) select id, 'T2', 'open', 'overdue', now() from projects limit 1; commit;
SQL
eq "tasks: session INSERT cannot carry a risk level" "$(P -c "select coalesce(risk_level,'null') from tasks where title='T2'")" "null"
P -c "insert into tasks (project_id, title, status, risk_level, risk_raised_at) select id, 'T3', 'open', 'stale', now() from projects limit 1" >/dev/null 2>&1
eq "tasks: trusted INSERT keeps it" "$(P -c "select risk_level from tasks where title='T3'")" "stale"
eq "keep function: no execute for anon" "$(P -c "select has_function_privilege('anon','public.escalation_keep_risk()','execute')")" "f"
eq "keep function: execute for service_role" "$(P -c "select has_function_privilege('service_role','public.escalation_keep_risk()','execute')")" "t"

# verbatim rollback, read out of the migration header
sed -n '/^-- ─── Rollback (verbatim)/,/^-- ────────/p' "$MIG" | grep '^-- [a-z]' | sed 's/^-- //' > "$S/rollback.sql"
eq "rollback: statements found" "$(wc -l < "$S/rollback.sql" | tr -d ' ')" "10"
if P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err"; then ok "rollback runs"; else bad "rollback: $(head -3 "$S/rb.err")"; fi
eq "rollback: tables gone" "$(P -c "select count(*) from information_schema.tables where table_name like 'escalation_%'")" "0"
eq "rollback: columns gone" "$(P -c "select count(*) from information_schema.columns where table_name in ('tasks','inbox') and column_name like 'risk_%'")" "0"
eq "rollback: function and triggers gone" "$(P -c "select (select count(*) from pg_proc where proname='escalation_keep_risk') + (select count(*) from pg_trigger where tgname like 'escalation_keep_risk%')")" "0"
eq "rollback: rows survive" "$(P -c "select count(*) from tasks")" "3"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; then ok "re-apply after rollback"; else bad "re-apply after rollback"; fi
eq "re-applied seed" "$(P -c "select count(*) from escalation_rules")" "5"

[ "$FAIL" = 0 ] && echo "524 migration 228: all checks passed" || { echo "524 migration 228: FAILED"; exit 1; }
