#!/usr/bin/env bash
# Task 564 — migration 206 (revoke PUBLIC / anon EXECUTE on the SECURITY DEFINER RLS helpers) on a throwaway local
# Postgres (loopback TCP, no unix socket). Real helper bodies are extracted from migrations 026, 181, 187, 196, 203/205 and
# created under Supabase-style default privileges (EXECUTE for PUBLIC + anon + authenticated + service_role), then:
#   before 206 anon and a PUBLIC-only role can call every helper; after 206 both get permission denied, authenticated and
#   service_role still can; an authenticated-only RLS matrix is unchanged; anon on authenticated-only / to-public policies
#   is unchanged (no error); a SECURITY DEFINER wrapper still works for anon; the negative controls that WOULD break are
#   shown (a `to public` policy calling a helper, a SECURITY INVOKER wrapper); bare DB (skip with NOTICE); idempotency; rollback.
# Usage: bash _docs/task/564-helper-grants.sql-check.sh <scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54514; FAIL=0; DIR="$S/pg564"
trap '$B/pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true' EXIT
rm -rf "${S:?}/pg564"
$B/initdb -D "$DIR" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$DIR" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg564.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1"; FAIL=1; }
eq()   { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# Pull one `create or replace function <name>(...) ... $$;` block out of a migration (the helper bodies are the real ones).
fn() { python3 - "$1" "$2" <<'PY'
import re,sys
s=open(sys.argv[1]).read()
m=re.search(r'create or replace function '+re.escape(sys.argv[2])+r'.*?\$\$\s*;',s,re.S)
print(m.group(0))
PY
}

P >/dev/null <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls; create role plain;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role, plain;
grant usage on schema public to anon, authenticated, service_role, plain;
-- Supabase's default privileges: every new function in public is executable by anon, authenticated, service_role (and PUBLIC by default).
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create table profiles (id uuid primary key, role text not null, customer_id text, is_test_user boolean not null default false);
create table projects (id uuid primary key, is_test boolean not null default false);
create table customers (customer_id text primary key, is_test boolean not null default false);
grant select on profiles, projects, customers to authenticated, service_role;
SQL
{ fn "$M/026_rls_policies_v2.sql" "public.get_my_role("; fn "$M/026_rls_policies_v2.sql" "public.get_my_customer_id(";
  fn "$M/181_test_users_and_test_data.sql" "public.get_my_is_test_user("; fn "$M/181_test_users_and_test_data.sql" "public.is_test_project("; } > "$S/helpers564.sql"
P -f "$S/helpers564.sql" >/dev/null || { echo "helper extraction/creation failed"; exit 1; }
P -f "$M/196_role_permissions.sql" >/dev/null 2>&1 || { echo "196 failed"; exit 1; }
{ echo "-- body copied from the DO block in migration 187 (created there through execute)"; echo "create or replace function public.my_test_project_ids() returns uuid[] language sql stable security definer set search_path = public as \$body\$ select coalesce(array_agg(id), '{}'::uuid[]) from public.projects where is_test \$body\$;"; fn "$M/205_customer_assets_test_data.sql" "public.is_test_customer("; } > "$S/helpers564b.sql"
P -f "$S/helpers564b.sql" >/dev/null || { echo "187/205 helper creation failed"; exit 1; }
# Production state for those two: already revoked from PUBLIC / anon (migrations 187, 203/205).
P >/dev/null <<'SQL'
revoke all on function public.my_test_project_ids() from public, anon; grant execute on function public.my_test_project_ids() to authenticated, service_role;
revoke all on function public.is_test_customer(text) from public, anon; grant execute on function public.is_test_customer(text) to authenticated, service_role;
SQL
P >/dev/null <<'SQL'
insert into profiles values
 ('00000000-0000-0000-0000-000000000001','admin',null,false), ('00000000-0000-0000-0000-000000000003','pm',null,false),
 ('00000000-0000-0000-0000-000000000004','developer',null,false), ('00000000-0000-0000-0000-000000000007','client','C1',false);
insert into projects values ('10000000-0000-0000-0000-000000000001', false), ('10000000-0000-0000-0000-000000000002', true);
insert into customers values ('C1', false), ('CT', true);
-- RLS stand-ins
create table t_auth (id int primary key); insert into t_auth values (1),(2);
alter table t_auth enable row level security;
create policy t_auth_read on t_auth for select to authenticated using (get_my_role() in ('admin','pm','developer') and (select my_permission('tasks.edit')) <> 'none');
create table t_pub (id int primary key); insert into t_pub values (1);
alter table t_pub enable row level security;
create policy t_pub_read on t_pub for select to public using (true);   -- a `to public` policy that calls NO helper (like the real ones)
create table t_bad (id int primary key); insert into t_bad values (1);
alter table t_bad enable row level security;
create policy t_bad_read on t_bad for select to public using (get_my_role() = 'pm');  -- NEGATIVE CONTROL: not in the repo or production
create table t_restr (id int primary key); insert into t_restr values (1);
alter table t_restr enable row level security;
create policy t_restr_all on t_restr for select to authenticated using (true);
create policy t_restr_hide on t_restr as restrictive for select to authenticated using (not is_test_project('10000000-0000-0000-0000-000000000002') or get_my_is_test_user());
create function def_wrap() returns text language sql stable security definer set search_path = public as $$ select get_my_role() $$;
create function inv_wrap() returns text language sql stable as $$ select get_my_role() $$;   -- like can_see_wiki_draft / wiki_save_page
grant select on t_auth, t_pub, t_bad, t_restr to anon, authenticated, service_role, plain;
SQL
HELPERS=("get_my_role()" "get_my_customer_id()" "get_my_is_test_user()" "is_test_project('10000000-0000-0000-0000-000000000001')" "my_permission('tasks.edit')" "my_test_project_ids()" "is_test_customer('C1')")
SIGS=("get_my_role()" "get_my_customer_id()" "get_my_is_test_user()" "is_test_project(uuid)" "my_permission(text)" "my_test_project_ids()" "is_test_customer(text)")
uid_of() { case $1 in admin) echo 1;; pm) echo 3;; developer) echo 4;; client) echo 7;; esac; }
# res <who> <sql> → the single output line, or ERR:<first words> when the statement fails (e.g. permission denied)
res() {
  local who=$1 sql=$2 pre out rc
  case $who in
    anon) pre="set local role anon;";; plain) pre="set local role plain;";; service_role) pre="set local role service_role;";;
    *) pre="set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000$(uid_of $who)',true);";;
  esac
  out=$(P 2>&1 <<SQL
begin; $pre
$sql
rollback;
SQL
); rc=$?
  if [ $rc -ne 0 ]; then echo "ERR:$(echo "$out" | grep -o 'permission denied for function [a-z_]*' | head -1)"; else echo "$out" | tail -1; fi
}
can_call() { local r; r=$(res "$1" "select $2;"); case "$r" in ERR:*) echo 0;; *) echo 1;; esac; }
callall() { local who=$1 h n=0 c; for h in "${HELPERS[@]}"; do c=$(can_call "$who" "$h"); n=$((n+c)); done; echo $n; }
callfive() { local who=$1 h n=0 c; for h in 0 1 2 3 4; do c=$(can_call "$who" "${HELPERS[$h]}"); n=$((n+c)); done; echo $n; }

echo "== before 206: production's state (anon and a PUBLIC-only role can call the five original helpers)"
eq "anon can call 5 original helpers (the exposure)" "$(callfive anon)" 5
eq "a PUBLIC-only role can call 5 original helpers" "$(callfive plain)" 5
eq "my_test_project_ids / is_test_customer already denied to anon" "$(res anon 'select my_test_project_ids();' | cut -c1-4)$(res anon "select is_test_customer('C1');" | cut -c1-4)" "ERR:ERR:"
matrix() {
  local who tbl
  for who in admin pm developer client anon service_role; do
    for tbl in t_auth t_pub t_bad t_restr; do echo "$who $tbl $(res "$who" "select count(*) from $tbl;")"; done
    echo "$who def_wrap $(res "$who" 'select def_wrap();')"
    echo "$who inv_wrap $(res "$who" 'select inv_wrap();')"
  done
}
matrix > "$S/m564_before.txt"

echo "== apply 206"
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null 2>"$S/err206.txt" && ok "206 applies" || bad "206 failed: $(head -3 "$S/err206.txt")"
for i in 0 1 2 3 4 5 6; do
  s=${SIGS[$i]}
  eq "$s: anon denied"          "$(res anon "select ${HELPERS[$i]};")" "ERR:permission denied for function ${s%%(*}"
  eq "$s: PUBLIC-only role denied" "$(res plain "select ${HELPERS[$i]};" | cut -c1-4)" "ERR:"
  eq "$s: authenticated can call" "$(res pm "select ${HELPERS[$i]};" | cut -c1-4 | grep -c ERR)" 0
  eq "$s: service_role can call"  "$(res service_role "select ${HELPERS[$i]};" | cut -c1-4 | grep -c ERR)" 0
  eq "$s: ACL has no PUBLIC / anon entry" "$(P -c "select (proacl::text ~ '(^\{|,)=X') or (proacl::text ~ 'anon=') from pg_proc where oid = to_regprocedure('public.$s')")" f
done
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null 2>&1 && ok "206 re-apply is clean" || bad "206 re-apply failed"
eq "authenticated + service_role still hold EXECUTE on all 7 after the re-apply" "$(for i in 0 1 2 3 4 5 6; do P -c "select has_function_privilege('authenticated','public.${SIGS[$i]}','execute') and has_function_privilege('service_role','public.${SIGS[$i]}','execute') and not has_function_privilege('anon','public.${SIGS[$i]}','execute')"; done | grep -c '^t$')" 7

echo "== matrices: before vs after"
matrix > "$S/m564_after.txt"
D=$(diff "$S/m564_before.txt" "$S/m564_after.txt" | grep '^[<>]' | sort)
EXPECT=$(printf '%s\n' "< anon inv_wrap " "> anon inv_wrap ERR:permission denied for function get_my_role" "< anon t_bad 0" "> anon t_bad ERR:permission denied for function get_my_role" | sort)
[ "$D" = "$EXPECT" ] && ok "only the two negative controls change (anon + a to-public policy that calls a helper; anon + an INVOKER wrapper)" || { bad "unexpected matrix diff:"; diff <(echo "$EXPECT") <(echo "$D"); }
eq "every authenticated and service_role cell is identical (admin, pm, developer, client, service_role)" "$(diff <(grep -vE '^anon ' "$S/m564_before.txt") <(grep -vE '^anon ' "$S/m564_after.txt") | wc -l | tr -d ' ')" 0
eq "anon on an authenticated-only policy table: still 0 rows, no error" "$(grep '^anon t_auth' "$S/m564_after.txt")" "anon t_auth 0"
eq "anon on a to-public policy that calls no helper: unchanged (1 row)" "$(grep '^anon t_pub' "$S/m564_after.txt")" "anon t_pub 1"
eq "anon on a table with a restrictive authenticated-only policy: still 0 rows (grant only), no error" "$(grep '^anon t_restr' "$S/m564_after.txt")" "anon t_restr 0"
eq "anon through a SECURITY DEFINER wrapper still works (nested call runs as the owner)" "$(grep '^anon def_wrap' "$S/m564_after.txt" | cut -c1-30)" "anon def_wrap "
eq "authenticated pm reads t_auth rows (policy + my_permission unchanged)" "$(grep '^pm t_auth' "$S/m564_after.txt")" "pm t_auth 2"
eq "authenticated client reads no t_auth row (role check unchanged)" "$(grep '^client t_auth' "$S/m564_after.txt")" "client t_auth 0"

echo "== bare database: no helper exists yet (apply order doesn't matter)"
P -c "create database bare" >/dev/null
OUT=$($B/psql -h 127.0.0.1 -p $PORT -d bare -v ON_ERROR_STOP=1 -qAt -f "$M/206_helper_function_execute_grants.sql" 2>&1); RC=$?
eq "206 on an empty database exits 0" "$RC" 0
eq "  … with 7 skipped NOTICEs" "$(echo "$OUT" | grep -c 'does not exist yet, skipped')" 7

echo "== rollback block from the 206 header"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/206_helper_function_execute_grants.sql" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|-- |Rollback)' > "$S/rollback206.sql"
P -f "$S/rollback206.sql" >/dev/null 2>"$S/errrb206.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb206.txt")"
matrix > "$S/m564_rolled.txt"
diff "$S/m564_before.txt" "$S/m564_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-206 matrix" || { bad "rollback matrix differs"; diff "$S/m564_before.txt" "$S/m564_rolled.txt" | head; }
eq "rollback leaves my_test_project_ids / is_test_customer revoked, as before 206" "$(res anon 'select my_test_project_ids();' | cut -c1-4)$(res anon "select is_test_customer('C1');" | cut -c1-4)" "ERR:ERR:"
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null && eq "re-applying 206 after the rollback closes anon again" "$(callall anon)" 0

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "FAILURES"; exit 1; }
