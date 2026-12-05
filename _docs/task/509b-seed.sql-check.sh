#!/usr/bin/env bash
# Task 509b — applies migrations 196 + 200 + 202 on a throwaway local Postgres (loopback TCP, no unix socket)
# and checks: 202 applies twice, adds 35 rows, writes no history, leaves the history trigger working.
# Usage: bash _docs/task/509b-seed.sql-check.sh <scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -euo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54511
trap '$B/pg_ctl -D "$S/pg509b" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509b" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg509b" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509b.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
P <<'SQL'
create role authenticated; create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table profiles (id uuid primary key, role text not null);
create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
grant usage on schema auth to authenticated;
SQL
P -f "$M/196_role_permissions.sql" >/dev/null
echo "after 196: $(P -c 'select count(*) from role_permissions') rows"
P -f "$M/200_role_permissions_projects_seed.sql" >/dev/null
echo "after 200: $(P -c 'select count(*) from role_permissions') rows (expect 135)"
P -f "$M/202_role_permissions_customers_seed.sql" >/dev/null
echo "after 202: $(P -c 'select count(*) from role_permissions') rows (expect 170)"
P -f "$M/202_role_permissions_customers_seed.sql" >/dev/null
echo "after 202 again: $(P -c 'select count(*) from role_permissions') rows (expect 170)"
echo "customers rows: $(P -c "select count(*) from role_permissions where action like 'customers.%'") (expect 35)"
echo "history rows after seeds: $(P -c 'select count(*) from role_permissions_history') (expect 0)"
P -c "update role_permissions set scope='none' where role='pm' and action='customers.edit'"
echo "history after one update: $(P -c 'select count(*) from role_permissions_history') (expect 1)"
echo "triggers enabled: $(P -c "select count(*) from pg_trigger where tgrelid='role_permissions'::regclass and tgenabled='O' and not tgisinternal") (expect 2)"
echo "marketing assets: $(P -c "select scope from role_permissions where role='marketing' and action='customers.manage_assets'") (expect all)"
