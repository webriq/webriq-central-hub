#!/usr/bin/env bash
# Task 509b PR 2 — per-role RLS matrix for migration 203 on a throwaway local Postgres (loopback TCP, no unix socket).
# Stand-ins for the tables/policies 203 touches (verbatim from migrations 056, 084, 085, 181) plus 204 (task 560):
#   before 203 vs after 203 (defaults): only the intended changes (pm hard delete; developer/hr/client asset + folder
#   writes; developer/hr folder insert; restricted-asset writes now need the key; products of test customers hidden);
#   narrowed / widened / missing-row cells; independent edit vs manage_contacts; Test Users; service_role;
#   203 without 202; idempotency; marker; rollback block restores the old matrix.
# Usage: bash _docs/task/509b-rls.sql-check.sh <scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; S="$S/run509b-$(date +%s)-$$"; mkdir -p "$S"; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54512; FAIL=0
trap '$B/pg_ctl -D "$S/pg509b3" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg509b3" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg509b3" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg509b3.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1"; FAIL=1; }
eq()   { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

P >/dev/null <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create table profiles (id uuid primary key, role text not null, is_test_user boolean not null default false);
create function get_my_role() returns text language sql stable security definer as $$ select role from profiles where id = auth.uid() $$;
create function get_my_is_test_user() returns boolean language sql stable security definer as $$ select coalesce((select is_test_user from profiles where id = auth.uid()), false) $$;
-- customers: 084 policies (read + write) and 181's test-data policies; client read omitted (no client customer in this matrix)
create table customers (customer_id text primary key, company_name text, status text default 'active', contact_name text, contact_email text,
  is_test boolean not null default false, updated_at timestamptz default now());
alter table customers enable row level security;
create policy customers_staff_read on customers for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
create policy customers_pm_write on customers for all to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm')) with check (get_my_role() in ('admin', 'super_admin', 'pm'));
create policy customers_test_hidden on customers as restrictive for select to authenticated using (not is_test or get_my_is_test_user());
create policy customers_test_user_all on customers for all to authenticated using (is_test and get_my_is_test_user()) with check (is_test and get_my_is_test_user());
-- contacts (056)
create table contacts (id uuid primary key default gen_random_uuid(), customer_id text, name text);
alter table contacts enable row level security;
create policy contacts_staff_read on contacts for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
create policy contacts_pm_write on contacts for all to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm')) with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- customer_products (085)
create table customer_products (id uuid primary key default gen_random_uuid(), customer_id text, product_name text);
alter table customer_products enable row level security;
create policy customer_products_staff_read on customer_products for select to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
create policy customer_products_pm_write on customer_products for all to authenticated using (get_my_role() in ('admin', 'super_admin', 'pm')) with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- customer_assets / customer_asset_folders (085; insert starts open, 204 closes it)
create table customer_assets (id uuid primary key default gen_random_uuid(), customer_id text, label text, allowed_roles text[], allowed_user_ids uuid[]);
create table customer_asset_folders (id uuid primary key default gen_random_uuid(), customer_id text, name text, allowed_roles text[], allowed_user_ids uuid[]);
alter table customer_assets enable row level security; alter table customer_asset_folders enable row level security;
SQL
for t in customer_assets customer_asset_folders; do P >/dev/null <<SQL
create policy "${t}_insert" on $t for insert to authenticated with check (true);
create policy "${t}_select" on $t for select to authenticated using (
  get_my_role() in ('admin','super_admin') or ((allowed_roles is null or array_length(allowed_roles, 1) is null) and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null))
  or (allowed_roles is not null and get_my_role() = any(allowed_roles)) or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)));
create policy "${t}_update" on $t for update to authenticated using (
  get_my_role() in ('admin','super_admin') or ((allowed_roles is null or array_length(allowed_roles, 1) is null) and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null))
  or (allowed_roles is not null and get_my_role() = any(allowed_roles)) or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids))) with check (true);
create policy "${t}_delete" on $t for delete to authenticated using (
  get_my_role() in ('admin','super_admin') or ((allowed_roles is null or array_length(allowed_roles, 1) is null) and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null))
  or (allowed_roles is not null and get_my_role() = any(allowed_roles)) or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)));
SQL
done
P >/dev/null <<'SQL'
grant all on customers, contacts, customer_products, customer_assets, customer_asset_folders to authenticated, service_role;
grant select on profiles to authenticated, service_role;
insert into profiles values
 ('00000000-0000-0000-0000-000000000001','admin'), ('00000000-0000-0000-0000-000000000002','super_admin'),
 ('00000000-0000-0000-0000-000000000003','pm'), ('00000000-0000-0000-0000-000000000004','developer'),
 ('00000000-0000-0000-0000-000000000005','marketing'), ('00000000-0000-0000-0000-000000000006','hr'),
 ('00000000-0000-0000-0000-000000000007','client');
insert into profiles values ('00000000-0000-0000-0000-000000000008','developer', true);  -- Test User (developer)
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true), ('C2','Spare',false);
insert into contacts (customer_id, name) values ('C1','a');
insert into customer_products (customer_id, product_name) values ('C1','p1'), ('CT','pt');
insert into customer_assets (id, customer_id, label, allowed_roles) values
 ('20000000-0000-0000-0000-000000000001','C1','open',null), ('20000000-0000-0000-0000-000000000002','C1','dev-only','{developer}'),
 ('20000000-0000-0000-0000-000000000003','C1','open2',null);
insert into customer_asset_folders (id, customer_id, name, allowed_roles) values
 ('30000000-0000-0000-0000-000000000001','C1','f-open',null), ('30000000-0000-0000-0000-000000000003','C1','f-open2',null);
SQL
P -f "$M/196_role_permissions.sql" >/dev/null || { echo "196 failed"; exit 1; }
P -f "$M/204_customer_assets_insert_rls.sql" >/dev/null || { echo "204 failed"; exit 1; }   # 204 is applied before 203 (header says so)
CNT() { P -c "select count(*) from role_permissions where action like 'customers.%'"; }

uid_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; marketing) echo 5;; hr) echo 6;; client) echo 7;; testuser) echo 8;; esac; }
try() {
  local who=$1 sql=$2 pre out
  case $who in
    service_role) pre="set local role service_role;";;
    postgres) pre="";;
    *) pre="set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000$(uid_of $who)',true);";;
  esac
  out=$(P 2>/dev/null <<SQL
begin; $pre
$sql
rollback;
SQL
) || { echo deny; return; }
  [ "$(echo "$out" | tail -1)" = "1" ] && echo allow || echo deny
}
upd() { echo "with u as (update $1 set $2 where $3 returning 1) select count(*) from u;"; }
A1='20000000-0000-0000-0000-000000000001'; A2='20000000-0000-0000-0000-000000000002'; A3='20000000-0000-0000-0000-000000000003'
F1='30000000-0000-0000-0000-000000000001'; F3='30000000-0000-0000-0000-000000000003'
OPS=(
 "customer-create|with i as (insert into customers (customer_id, company_name) values ('CX','x') returning 1) select count(*) from i;"
 "customer-edit-name|$(upd customers "company_name='n'" "customer_id='C1'")"
 "customer-edit-status|$(upd customers "status='archived'" "customer_id='C1'")"
 "customer-edit-contact-cols|$(upd customers "contact_name='n', contact_email='e'" "customer_id='C1'")"
 "customer-hard-delete|with d as (delete from customers where customer_id='C2' returning 1) select count(*) from d;"
 "contact-insert|with i as (insert into contacts (customer_id, name) values ('C1','b') returning 1) select count(*) from i;"
 "contact-update|$(upd contacts "name='z'" "customer_id='C1'")"
 "product-insert|with i as (insert into customer_products (customer_id, product_name) values ('C1','p2') returning 1) select count(*) from i;"
 "product-update|$(upd customer_products "product_name='q'" "customer_id='C1'")"
 "product-delete|with d as (delete from customer_products where customer_id='C1' returning 1) select count(*) from d;"
 "product-read-test-customer|select count(*) from customer_products where customer_id='CT';"
 "asset-insert|with i as (insert into customer_assets (customer_id, label) values ('C1','n') returning 1) select count(*) from i;"
 "asset-update-open|$(upd customer_assets "label='n'" "id='$A1'")"
 "asset-delete-open|with d as (delete from customer_assets where id='$A3' returning 1) select count(*) from d;"
 "asset-update-restricted|$(upd customer_assets "label='n'" "id='$A2'")"
 "asset-delete-restricted|with d as (delete from customer_assets where id='$A2' returning 1) select count(*) from d;"
 "folder-insert|with i as (insert into customer_asset_folders (customer_id, name) values ('C1','n') returning 1) select count(*) from i;"
 "folder-update|$(upd customer_asset_folders "name='n'" "id='$F1'")"
 "folder-delete|with d as (delete from customer_asset_folders where id='$F3' returning 1) select count(*) from d;"
)
op() { local o; for o in "${OPS[@]}"; do [ "${o%%|*}" = "$1" ] && { echo "${o#*|}"; return; }; done; }
ROLES=(admin super_admin pm developer marketing hr client)
matrix() { for r in "${ROLES[@]}"; do for o in "${OPS[@]}"; do echo "$r ${o%%|*} $(try "$r" "${o#*|}")"; done; done; }

echo "== before 203 (085 + 204 policies)"
matrix > "$S/m_before.txt"
echo "== apply 203 WITHOUT 202 (203 carries the seed itself)"
eq "customers.* rows before 203" "$(CNT)" 0
P -f "$M/203_customers_rls_my_permission.sql" >/dev/null 2>"$S/err203.txt" && ok "203 applies" || bad "203 failed: $(head -3 "$S/err203.txt")"
eq "customers.* rows after 203" "$(CNT)" 35
eq "history rows (seed is not logged)" "$(P -c 'select count(*) from role_permissions_history')" 0
P -f "$M/203_customers_rls_my_permission.sql" >/dev/null 2>&1 && ok "203 re-apply is clean" || bad "203 re-apply failed"
eq "customers.* rows after re-apply" "$(CNT)" 35
P -f "$M/202_role_permissions_customers_seed.sql" >/dev/null && eq "202 after 203 changes nothing" "$(CNT)" 35
eq "marker function as authenticated" "$(P -c "begin; set local role authenticated; select customers_rls_converted(); rollback;" | grep -c '^t$')" 1
eq "marker function as anon is denied" "$(P -c "begin; set local role anon; select customers_rls_converted(); rollback;" 2>&1 | grep -c 'permission denied')" 1
eq "guard trigger present" "$(P -c "select count(*) from pg_trigger where tgrelid='customers'::regclass and tgname='customers_guard_update' and tgenabled='O'")" 1

echo "== defaults: before vs after"
matrix > "$S/m_after.txt"
D=$(diff "$S/m_before.txt" "$S/m_after.txt" | grep '^[<>]' | sort)
E=""
add() { E="$E$(printf '%s\n' "< $1 $2 allow" "> $1 $2 deny")"$'\n'; }
add pm customer-hard-delete                                   # Q1: admin / super_admin only
for r in developer hr client; do for o in asset-update-open asset-delete-open folder-update folder-delete; do add $r $o; done; done   # the hole
for r in developer hr; do add $r folder-insert; done          # folders now need manage_assets
add developer asset-update-restricted; add developer asset-delete-restricted   # visibility branch AND the key
for r in admin super_admin pm developer marketing hr; do add $r product-read-test-customer; done   # test customers' products hidden
EXPECT=$(printf '%s' "$E" | sed '/^$/d' | sort)
[ "$D" = "$EXPECT" ] && ok "only the intended cells changed (allow→deny)" || { bad "unexpected matrix diff:"; diff <(echo "$EXPECT") <(echo "$D"); }
eq "client asset update hole closed (open asset)" "$(grep -c '^client asset-update-open deny' "$S/m_after.txt")" 1
eq "client asset delete hole closed (open asset)" "$(grep -c '^client asset-delete-open deny' "$S/m_after.txt")" 1
eq "client folder update hole closed"             "$(grep -c '^client folder-update deny' "$S/m_after.txt")" 1
eq "was open before (client asset update)"        "$(grep -c '^client asset-update-open allow' "$S/m_before.txt")" 1
eq "admin/super_admin keep customer hard-delete"  "$(grep -cE '^(admin|super_admin) customer-hard-delete allow' "$S/m_after.txt")" 2
eq "marketing still writes assets and folders"    "$(grep -E '^marketing (asset-insert|asset-update-open|asset-delete-open|folder-insert|folder-update|folder-delete) allow' "$S/m_after.txt" | wc -l | tr -d ' ')" 6
echo "after-203 default matrix (allow count per role):"; for r in "${ROLES[@]}"; do echo "  $r $(grep -c "^$r .* allow" "$S/m_after.txt")/${#OPS[@]}"; done

echo "== 204 applied AFTER 203 (filename order) must not put the role-list INSERT policies back"
eq "204 notices and skips" "$(P -f "$M/204_customer_assets_insert_rls.sql" 2>&1 | grep -c 'migration 203 is applied')" 1
matrix > "$S/m_204after.txt"
diff "$S/m_after.txt" "$S/m_204after.txt" >/dev/null && ok "matrix after 203 then 204 equals the matrix after 203" || { bad "204 changed the matrix"; diff "$S/m_after.txt" "$S/m_204after.txt" | head; }
eq "developer folder insert still denied after 203 then 204" "$(grep -c '^developer folder-insert deny' "$S/m_204after.txt")" 1
echo "== is_test_customer grants: authenticated and service_role only"
eq "authenticated can call it"   "$(P -c "begin; set local role authenticated; select is_test_customer('CT'); rollback;" | grep -c '^t$')" 1
eq "service_role can call it"    "$(P -c "begin; set local role service_role; select is_test_customer('CT'); rollback;" | grep -c '^t$')" 1
eq "anon is denied"              "$(P -c "begin; set local role anon; select is_test_customer('CT'); rollback;" 2>&1 | grep -c 'permission denied')" 1
echo "== task 564: migration 206 (helper EXECUTE grants) must not change this matrix"
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null 2>&1 && ok "206 applies on top" || bad "206 failed"
matrix > "$S/m509b_206.txt"
diff "$S/m_after.txt" "$S/m509b_206.txt" >/dev/null && ok "matrix after 206 equals the matrix before it (m509b)" || { bad "206 changed the matrix"; diff "$S/m_after.txt" "$S/m509b_206.txt" | head; }
echo "== service_role / postgres bypass the guard even with every key none"
P -c "update role_permissions set scope='none' where action like 'customers.%' and scope <> 'none'" >/dev/null
eq "service_role edit"        "$(try service_role "$(upd customers "company_name='s'" "customer_id='C1'")")" allow
eq "service_role hard delete" "$(try service_role "$(op customer-hard-delete)")" allow
eq "postgres (definer/cron)"  "$(try postgres "$(upd customers "contact_name='pg'" "customer_id='C1'")")" allow
eq "pm blocked: edit"         "$(try pm "$(op customer-edit-name)")" deny
eq "pm blocked: contact cols" "$(try pm "$(op customer-edit-contact-cols)")" deny
eq "pm blocked: create"       "$(try pm "$(op customer-create)")" deny
eq "pm blocked: asset update" "$(try pm "$(op asset-update-open)")" deny
eq "admin still full (rows none → all)" "$(try admin "$(op customer-edit-status)")" allow
eq "admin can still write assets"       "$(try admin "$(op asset-update-restricted)")" allow
echo "== Test User (developer + is_test_user), every key none"
eq "test user edits a test customer"       "$(try testuser "$(upd customers "company_name='n'" "customer_id='CT'")")" allow
eq "test user can't edit a real customer"  "$(try testuser "$(op customer-edit-name)")" deny
eq "test user sees test customer's products" "$(try testuser "$(op product-read-test-customer)")" allow
eq "test user writes test customer's products" "$(try testuser "with i as (insert into customer_products (customer_id, product_name) values ('CT','p9') returning 1) select count(*) from i;")" allow
eq "test user can't write a real customer's product" "$(try testuser "$(op product-insert)")" deny

reset() { P -c "delete from role_permissions where action like 'customers.%'" >/dev/null; P -f "$M/203_customers_rls_my_permission.sql" >/dev/null 2>&1; }
set_cell() { P -c "update role_permissions set scope='$3' where role='$1' and action='$2'" >/dev/null; }
echo "== edit vs manage_contacts are independent (customers_guard_update)"
reset; set_cell pm customers.edit none
eq "pm edit=none: name denied"                    "$(try pm "$(op customer-edit-name)")" deny
eq "pm edit=none: status denied"                  "$(try pm "$(op customer-edit-status)")" deny
eq "pm edit=none: contact columns still allowed"  "$(try pm "$(op customer-edit-contact-cols)")" allow
eq "pm edit=none: name + contact in one update denied" "$(try pm "$(upd customers "company_name='n', contact_name='c'" "customer_id='C1'")")" deny
reset; set_cell pm customers.manage_contacts none
eq "pm manage_contacts=none: name allowed"        "$(try pm "$(op customer-edit-name)")" allow
eq "pm manage_contacts=none: contact columns denied" "$(try pm "$(op customer-edit-contact-cols)")" deny
eq "pm manage_contacts=none: contact + name in one update denied" "$(try pm "$(upd customers "contact_name='c', company_name='n'" "customer_id='C1'")")" deny
eq "pm manage_contacts=none: contacts table write denied" "$(try pm "$(op contact-update)")" deny
reset; set_cell developer customers.manage_contacts all
eq "developer manage_contacts=all: contact columns allowed" "$(try developer "$(op customer-edit-contact-cols)")" allow
eq "developer manage_contacts=all: name still denied"       "$(try developer "$(op customer-edit-name)")" deny
eq "developer manage_contacts=all: contacts table write"    "$(try developer "$(op contact-update)")" allow
echo "== missing row → none"
reset; P -c "delete from role_permissions where role='pm' and action='customers.manage_products'" >/dev/null
eq "pm products row missing → deny" "$(try pm "$(op product-insert)")" deny
eq "pm customer edit still allowed" "$(try pm "$(op customer-edit-name)")" allow
echo "== narrowed / widened cells"
reset; set_cell pm customers.create none
eq "narrowed: pm create denied"      "$(try pm "$(op customer-create)")" deny
eq "narrowed: pm edit still allowed" "$(try pm "$(op customer-edit-name)")" allow
reset; set_cell marketing customers.manage_assets none
eq "narrowed: marketing asset insert denied" "$(try marketing "$(op asset-insert)")" deny
eq "narrowed: marketing folder update denied" "$(try marketing "$(op folder-update)")" deny
reset; set_cell developer customers.manage_assets all; set_cell hr customers.manage_products all; set_cell developer customers.create all
eq "widened: developer asset insert"  "$(try developer "$(op asset-insert)")" allow
eq "widened: developer open-asset update" "$(try developer "$(op asset-update-open)")" allow
eq "widened: developer folder insert/update" "$(try developer "$(op folder-insert)")$(try developer "$(op folder-update)")" allowallow
eq "widened: developer restricted asset (own role in allowed_roles)" "$(try developer "$(op asset-update-restricted)")" allow
eq "widened: pm still can't touch the developer-only asset (visibility branch)" "$(try pm "$(op asset-update-restricted)")" deny
eq "widened: hr product insert (hr sees customers)" "$(try hr "$(op product-insert)")" allow
eq "widened: developer create customer" "$(try developer "$(op customer-create)")" allow
eq "widened: developer still can't hard-delete a customer" "$(try developer "$(op customer-hard-delete)")" deny
eq "client never widens (not a configurable role)" "$(try client "$(op asset-update-open)")" deny
reset
eq "reset restores the default matrix" "$(matrix | diff - "$S/m_after.txt" | wc -l | tr -d ' ')" 0

echo "== rollback block from the 203 header restores the old matrix"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/203_customers_rls_my_permission.sql" | grep -E '^-- ' | sed -e 's/^-- //' \
  | grep -vE '^(─|then re-apply|cell, which|Rollback)' > "$S/rollback203.sql"
P -f "$S/rollback203.sql" >/dev/null 2>"$S/errrb203.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb203.txt")"
matrix > "$S/m_rolled.txt"
diff "$S/m_before.txt" "$S/m_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-203 matrix" || { bad "rollback matrix differs"; diff "$S/m_before.txt" "$S/m_rolled.txt" | head; }
eq "guard trigger gone after rollback" "$(P -c "select count(*) from pg_trigger where tgname='customers_guard_update'")" 0
eq "customers.* rows after rollback" "$(CNT)" 0
P -f "$M/202_role_permissions_customers_seed.sql" >/dev/null && eq "re-applying 202 restores its 35 rows" "$(CNT)" 35

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "FAILURES"; exit 1; }
