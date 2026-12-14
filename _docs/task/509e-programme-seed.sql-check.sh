#!/usr/bin/env bash
# Task 509e PR 2a — applies migrations 196 + 247 on a throwaway local Postgres (loopback TCP, no unix socket)
# and checks: 247 applies twice, adds 25 rows (the five programme write keys x 5 roles), writes no history,
# leaves the history trigger working, and the seed values equal the catalog defaults.
# Usage: bash _docs/task/509e-seed.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -euo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54547; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg509e" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509e" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg509e" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509e.log" -w start >/dev/null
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
F="$M/247_role_permissions_programme_writes_seed.sql"
P -f "$F" >/dev/null
eq "247 adds 25 rows" "$(( $(P -c 'select count(*) from role_permissions') - BASE ))" 25
P -f "$F" >/dev/null
eq "247 is idempotent (still +25)" "$(( $(P -c 'select count(*) from role_permissions') - BASE ))" 25
eq "history rows after seed" "$(P -c 'select count(*) from role_permissions_history')" 0
S() { P -c "select scope from role_permissions where role='$1' and action='$2'"; }
eq "pm add_deliverables" "$(S pm programme.add_deliverables)" all
eq "marketing add_deliverables" "$(S marketing programme.add_deliverables)" all
eq "pm reschedule" "$(S pm programme.reschedule)" none
eq "marketing reschedule" "$(S marketing programme.reschedule)" all
eq "marketing update_deliverables" "$(S marketing programme.update_deliverables)" all
eq "pm complete_phase" "$(S pm programme.complete_phase)" none
eq "marketing edit_wizard_data" "$(S marketing programme.edit_wizard_data)" all
eq "hr edit_wizard_data" "$(S hr programme.edit_wizard_data)" none
eq "non-none rows (pm+marketing add, marketing x4)" "$(P -c "select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data') and scope<>'none'")" 6
P -c "update role_permissions set scope='none' where role='marketing' and action='programme.reschedule'" >/dev/null
eq "history after one update" "$(P -c 'select count(*) from role_permissions_history')" 1
eq "triggers enabled" "$(P -c "select count(*) from pg_trigger where tgrelid='role_permissions'::regclass and tgenabled='O' and not tgisinternal")" 2
# Verbatim rollback from the migration header
RB=$(grep -E '^-- delete from public.role_permissions' "$F" | sed 's/^-- //')
P -c "$RB" >/dev/null
eq "rollback removes all 25" "$(P -c "select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')")" 0
[ $FAIL -eq 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
