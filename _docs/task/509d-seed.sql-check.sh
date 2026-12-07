#!/usr/bin/env bash
# Task 509d PR 1 — applies migrations 196 + 213 on a throwaway local Postgres (loopback TCP, no unix socket)
# and checks: 213 applies twice, adds 20 rows (tasks.delete/move/assign + timelogs.view_all x 5 roles), writes no history,
# leaves the history trigger working, and the seed values equal the catalog defaults.
# Usage: bash _docs/task/509d-seed.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -euo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54514; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg509d" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509d" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg509d" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509d.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
eq() { if [ "$2" = "$3" ]; then echo "PASS  $1 ($2)"; else echo "FAIL  $1: got '$2' expected '$3'"; FAIL=1; fi; }
P >/dev/null <<'SQL'
create role authenticated; create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table profiles (id uuid primary key, role text not null);
create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
grant usage on schema auth to authenticated;
SQL
P -f "$M/196_role_permissions.sql" >/dev/null 2>&1
BASE=$(P -c 'select count(*) from role_permissions')
P -f "$M/213_role_permissions_tasks_seed.sql" >/dev/null
eq "213 adds 20 rows" "$(( $(P -c 'select count(*) from role_permissions') - BASE ))" 20
P -f "$M/213_role_permissions_tasks_seed.sql" >/dev/null
eq "213 is idempotent (still +20)" "$(( $(P -c 'select count(*) from role_permissions') - BASE ))" 20
eq "history rows after seed" "$(P -c 'select count(*) from role_permissions_history')" 0
eq "pm tasks.delete" "$(P -c "select scope from role_permissions where role='pm' and action='tasks.delete'")" all
eq "developer tasks.move" "$(P -c "select scope from role_permissions where role='developer' and action='tasks.move'")" own
eq "developer tasks.assign" "$(P -c "select scope from role_permissions where role='developer' and action='tasks.assign'")" own
eq "hr timelogs.view_all" "$(P -c "select scope from role_permissions where role='hr' and action='timelogs.view_all'")" all
eq "developer timelogs.view_all" "$(P -c "select scope from role_permissions where role='developer' and action='timelogs.view_all'")" own
eq "marketing timelogs.view_all" "$(P -c "select scope from role_permissions where role='marketing' and action='timelogs.view_all'")" none
eq "client tasks.delete" "$(P -c "select scope from role_permissions where role='client' and action='tasks.delete'")" none
eq "non-none rows" "$(P -c "select count(*) from role_permissions where action in ('tasks.delete','tasks.move','tasks.assign','timelogs.view_all') and scope<>'none'")" 9
P -c "update role_permissions set scope='none' where role='pm' and action='tasks.delete'" >/dev/null
eq "history after one update" "$(P -c 'select count(*) from role_permissions_history')" 1
eq "triggers enabled" "$(P -c "select count(*) from pg_trigger where tgrelid='role_permissions'::regclass and tgenabled='O' and not tgisinternal")" 2
[ $FAIL -eq 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
