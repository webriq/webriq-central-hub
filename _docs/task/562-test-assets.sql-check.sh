#!/usr/bin/env bash
# Task 562 — per-role RLS matrix for migration 205 (test customers' assets, folders and storage objects) on a throwaway
# local Postgres (loopback TCP, no unix socket). Applies the real 196, 204 and 203 on 509b-style stubs (085 policies), then
# compares before/after 205: real-customer cells must not change for any role; every non-test role (admins included)
# loses every test-customer cell; Test Users get all of them. Also: restrictive INSERT guard, unknown / legacy paths,
# service_role, flag flips, the manual 205b (fail-loud as a non-owner, post-apply check), idempotency, rollback.
# Usage: bash _docs/task/562-test-assets.sql-check.sh <scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; M="$(cd "$(dirname "$0")/../.." && pwd)/supabase/migrations"
PORT=54513; FAIL=0
trap '$B/pg_ctl -D "$S/pg562" -m fast stop >/dev/null 2>&1 || true' EXIT
rm -rf "${S:?}/pg562"
$B/initdb -D "$S/pg562" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg562" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg562.log" -w start >/dev/null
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
insert into profiles values ('00000000-0000-0000-0000-000000000009','pm', true);         -- Test User (pm)
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
insert into customer_assets (id, customer_id, label, allowed_roles) values
 ('20000000-0000-0000-0000-000000000001','C1','open',null), ('20000000-0000-0000-0000-000000000002','C1','dev-only','{developer}'),
 ('20000000-0000-0000-0000-000000000003','C1','open2',null),
 ('21000000-0000-0000-0000-000000000001','CT','t-open',null), ('21000000-0000-0000-0000-000000000002','CT','t-dev-only','{developer}'),
 ('21000000-0000-0000-0000-000000000003','CT','t-open2',null);
insert into customer_asset_folders (id, customer_id, name, allowed_roles) values
 ('30000000-0000-0000-0000-000000000001','C1','f-open',null), ('30000000-0000-0000-0000-000000000003','C1','f-open2',null),
 ('31000000-0000-0000-0000-000000000001','CT','f-open',null), ('31000000-0000-0000-0000-000000000003','CT','f-open2',null);
-- storage stand-in: the staff-read policy is verbatim from migration 057; foldername() = all path parts but the last, as in Supabase
create schema storage;
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
alter table storage.objects enable row level security;
create policy "customer_assets_staff_read" on storage.objects for select to authenticated using (bucket_id = 'customer-assets' and get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
grant usage on schema storage to authenticated, service_role; grant select on storage.objects to authenticated, service_role;
insert into storage.objects (bucket_id, name) values ('customer-assets','C1/p/a.pdf'), ('customer-assets','CT/p/b.pdf'), ('customer-assets','loose.pdf'), ('customer-assets','CT'), ('other','CT/p/c.pdf');
SQL
P -f "$M/196_role_permissions.sql" >/dev/null || { echo "196 failed"; exit 1; }
P -f "$M/204_customer_assets_insert_rls.sql" >/dev/null || { echo "204 failed"; exit 1; }
P -f "$M/203_customers_rls_my_permission.sql" >/dev/null || { echo "203 failed"; exit 1; }

uid_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; marketing) echo 5;; hr) echo 6;; client) echo 7;; testuser) echo 8;; testpm) echo 9;; esac; }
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
# ops per customer: $1 asset-id prefix, $2 customer id, $3 folder-id prefix, $4 tag
mk() {
  local ap=$1 c=$2 fp=$3 tag=$4
  echo "$tag-asset-read|select count(*) from customer_assets where id='${ap}000000-0000-0000-0000-000000000001';"
  echo "$tag-asset-read-restricted|select count(*) from customer_assets where id='${ap}000000-0000-0000-0000-000000000002';"
  echo "$tag-folder-read|select count(*) from customer_asset_folders where id='${fp}000000-0000-0000-0000-000000000001';"
  echo "$tag-asset-insert|with i as (insert into customer_assets (customer_id, label) values ('$c','n') returning 1) select count(*) from i;"
  echo "$tag-asset-update|$(upd customer_assets "label='n'" "id='${ap}000000-0000-0000-0000-000000000001'")"
  echo "$tag-asset-update-restricted|$(upd customer_assets "label='n'" "id='${ap}000000-0000-0000-0000-000000000002'")"
  echo "$tag-asset-delete|with d as (delete from customer_assets where id='${ap}000000-0000-0000-0000-000000000003' returning 1) select count(*) from d;"
  echo "$tag-folder-insert|with i as (insert into customer_asset_folders (customer_id, name) values ('$c','n') returning 1) select count(*) from i;"
  echo "$tag-folder-update|$(upd customer_asset_folders "name='n'" "id='${fp}000000-0000-0000-0000-000000000001'")"
  echo "$tag-folder-delete|with d as (delete from customer_asset_folders where id='${fp}000000-0000-0000-0000-000000000003' returning 1) select count(*) from d;"
  echo "$tag-storage-read|select count(*) from storage.objects where bucket_id='customer-assets' and name like '$c/%';"
}
OPS=()
while IFS= read -r line; do OPS+=("$line"); done < <(mk 20 C1 30 real; mk 21 CT 31 test; echo "legacy-path-storage-read|select count(*) from storage.objects where name='loose.pdf';"; echo "bare-name-storage-read|select count(*) from storage.objects where name='CT';"; echo "other-bucket-storage-read|select count(*) from storage.objects where bucket_id='other';")
op() { local o; for o in "${OPS[@]}"; do [ "${o%%|*}" = "$1" ] && { echo "${o#*|}"; return; }; done; }
ROLES=(admin super_admin pm developer marketing hr client testuser testpm)
matrix() { for r in "${ROLES[@]}"; do for o in "${OPS[@]}"; do echo "$r ${o%%|*} $(try "$r" "${o#*|}")"; done; done; }
CNTP() { P -c "select count(*) from pg_policies where schemaname='public' and tablename in ('customer_assets','customer_asset_folders') and policyname ~ '_test_(hidden|insert_guard|user_all)$'"; }

echo "== before 205 (085 + 204 + 203 policies)"
matrix > "$S/m562_before.txt"
echo "== apply 205 ALONE on top of the same state (tables only; the storage policy is the manual 205b)"
P -f "$M/205_customer_assets_test_data.sql" >/dev/null 2>"$S/err205.txt" && ok "205 applies" || bad "205 failed: $(head -3 "$S/err205.txt")"
P -f "$M/205_customer_assets_test_data.sql" >/dev/null 2>&1 && ok "205 re-apply is clean" || bad "205 re-apply failed"
eq "policies created (3 per table × 2 tables)" "$(CNTP)" 6
eq "205 creates no storage policy" "$(P -c "select count(*) from pg_policies where schemaname='storage' and policyname='customer_assets_test_hidden'")" 0
eq "205 alone: the bucket is still open (pm reads a test customer's object)" "$(try pm "$(op test-storage-read)")" allow
P -f _docs/task/562-post-apply-check.sql >/dev/null 2>"$S/errpac.txt" && bad "post-apply check passed without 205b" || ok "post-apply check FAILS before 205b"
eq "  … and says why" "$(grep -c 'Run supabase/manual/205b' "$S/errpac.txt")" 1
P -f "$M/../manual/205b_customer_assets_storage_test_hidden.sql" >/dev/null 2>"$S/err205b.txt" && ok "205b applies (as the storage owner)" || bad "205b failed: $(head -3 "$S/err205b.txt")"
P -f "$M/../manual/205b_customer_assets_storage_test_hidden.sql" >/dev/null 2>&1 && ok "205b re-apply is clean" || bad "205b re-apply failed"
eq "storage policy present" "$(P -c "select count(*) from pg_policies where schemaname='storage' and policyname='customer_assets_test_hidden'")" 1
P -f _docs/task/562-post-apply-check.sql >/dev/null 2>"$S/errpac2.txt" && ok "post-apply check passes with 205 + 205b" || bad "post-apply check failed: $(head -3 "$S/errpac2.txt")"
eq "is_test_customer: real" "$(P -c "select is_test_customer('C1')")" f
eq "is_test_customer: test" "$(P -c "select is_test_customer('CT')")" t
eq "is_test_customer: unknown id / null / empty" "$(P -c "select is_test_customer('nope')::text || is_test_customer(null)::text || is_test_customer('')::text")" falsefalsefalse
eq "is_test_customer: authenticated can call it" "$(P -c "begin; set local role authenticated; select is_test_customer('CT'); rollback;" | grep -c '^t$')" 1
eq "is_test_customer: service_role can call it"  "$(P -c "begin; set local role service_role; select is_test_customer('CT'); rollback;" | grep -c '^t$')" 1
eq "is_test_customer: anon is denied"            "$(P -c "begin; set local role anon; select is_test_customer('CT'); rollback;" 2>&1 | grep -c 'permission denied')" 1
eq "storage policy is to authenticated only (anon never evaluates the function)" "$(P -c "select roles from pg_policies where schemaname='storage' and policyname='customer_assets_test_hidden'")" "{authenticated}"
echo "== defaults: before vs after"
matrix > "$S/m562_after.txt"
eq "real-customer cells unchanged for every role (incl. Test Users)" "$(diff <(grep -E ' real-' "$S/m562_before.txt") <(grep -E ' real-' "$S/m562_after.txt") | wc -l | tr -d ' ')" 0
eq "legacy / bare / other-bucket storage cells unchanged for every role" "$(diff <(grep -E ' (legacy-path|bare-name|other-bucket)-' "$S/m562_before.txt") <(grep -E ' (legacy-path|bare-name|other-bucket)-' "$S/m562_after.txt") | wc -l | tr -d ' ')" 0
NT=$(grep -E '^(admin|super_admin|pm|developer|marketing|hr|client) test-' "$S/m562_after.txt")
eq "non-test roles (admins included): every test-customer cell is deny" "$(echo "$NT" | grep -c ' allow$')" 0
eq "  … that is $(echo "$NT" | wc -l | tr -d ' ') cells" "$(echo "$NT" | wc -l | tr -d ' ')" 77
eq "non-test roles could see/touch test files before (leak existed)" "$(grep -E '^(admin|pm|developer) test-asset-read ' "$S/m562_before.txt" | grep -c allow)" 3
for t in testuser testpm; do
  TU=$(grep -E "^$t test-" "$S/m562_after.txt")
  eq "$t: all 11 test-customer cells allow (no manage_assets, no visibility branch needed)" "$(echo "$TU" | grep -c ' allow$')" 11
done
eq "Test User (developer) could not write test files before" "$(grep -E '^testuser test-(asset-insert|asset-update|folder-insert|folder-delete) ' "$S/m562_before.txt" | grep -c deny)" 4
eq "Test User (developer) reads the restricted dev-only test asset" "$(try testuser "$(op test-asset-read-restricted)")" allow
echo "== task 564: migration 206 (helper EXECUTE grants) must not change this matrix"
P -f "$M/206_helper_function_execute_grants.sql" >/dev/null 2>&1 && ok "206 applies on top" || bad "206 failed"
matrix > "$S/m562_206.txt"
diff "$S/m562_after.txt" "$S/m562_206.txt" >/dev/null && ok "matrix after 206 equals the matrix before it (m562)" || { bad "206 changed the matrix"; diff "$S/m562_after.txt" "$S/m562_206.txt" | head; }
echo "== blind insert into a test customer (restrictive INSERT guard)"
eq "marketing: insert into a test customer's assets denied" "$(try marketing "$(op test-asset-insert)")" deny
eq "pm: insert into a test customer's folders denied"       "$(try pm "$(op test-folder-insert)")" deny
eq "marketing: insert into a real customer still allowed"   "$(try marketing "$(op real-asset-insert)")" allow
eq "marketing: insert WITHOUT returning also denied (guard, not just SELECT)" "$(try marketing "insert into customer_assets (customer_id, label) values ('CT','x'); select 1;")" deny
echo "== service_role / postgres are not filtered (server-side signing, adminClient)"
eq "service_role reads test storage objects" "$(try service_role "select count(*) from storage.objects where bucket_id='customer-assets' and name like 'CT/%';")" allow
eq "service_role reads test assets"          "$(try service_role "$(op test-asset-read)")" allow
eq "postgres reads test assets"              "$(try postgres "$(op test-asset-read)")" allow
echo "== 203's keys still gate real customers (narrow pm, test user unaffected on test rows)"
P -c "update role_permissions set scope='none' where action='customers.manage_assets'" >/dev/null
eq "manage_assets=none: pm real insert denied"         "$(try pm "$(op real-asset-insert)")" deny
eq "manage_assets=none: Test User still writes test rows" "$(try testuser "$(op test-asset-insert)")" allow
eq "manage_assets=none: Test User still can't write real rows" "$(try testuser "$(op real-asset-insert)")" deny
P -c "update role_permissions set scope='all' where action='customers.manage_assets' and role in ('pm','marketing')" >/dev/null
echo "== is_test flag flips are followed (flag the real customer, then unflag)"
P -c "update customers set is_test=true where customer_id='C1'" >/dev/null
eq "flagged: pm no longer sees C1's asset" "$(try pm "$(op real-asset-read)")" deny
eq "flagged: Test User sees it"            "$(try testuser "$(op real-asset-read)")" allow
P -c "update customers set is_test=false where customer_id='C1'" >/dev/null
eq "unflagged: pm sees it again"           "$(try pm "$(op real-asset-read)")" allow

echo "== rollback blocks (205 header + 205b header) restore the old matrix"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/205_customer_assets_test_data.sql" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|Rollback)' > "$S/rollback205.sql"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/../manual/205b_customer_assets_storage_test_hidden.sql" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|Rollback)' >> "$S/rollback205.sql"
P -f "$S/rollback205.sql" >/dev/null 2>"$S/errrb205.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb205.txt")"
matrix > "$S/m562_rolled.txt"
diff "$S/m562_before.txt" "$S/m562_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-205 matrix" || { bad "rollback matrix differs"; diff "$S/m562_before.txt" "$S/m562_rolled.txt" | head; }
eq "customer_products policies from 203 survive the rollback (is_test_customer kept)" "$(P -c "select count(*) from pg_policies where tablename='customer_products' and policyname like '%test%'")" 2
eq "203's own rollback drop of is_test_customer errors while 205 is applied (hence: roll back 205 first)" "$(P -f "$M/205_customer_assets_test_data.sql" >/dev/null 2>&1; P -c "drop function public.is_test_customer(text)" 2>&1 | grep -c 'cannot drop function')" 1

echo "== production shape: the applying role owns the public tables but NOT storage.objects"
P -c "drop policy if exists customer_assets_test_hidden on public.customer_assets; drop policy if exists customer_assets_test_insert_guard on public.customer_assets; drop policy if exists customer_assets_test_user_all on public.customer_assets; drop policy if exists customer_asset_folders_test_hidden on public.customer_asset_folders; drop policy if exists customer_asset_folders_test_insert_guard on public.customer_asset_folders; drop policy if exists customer_asset_folders_test_user_all on public.customer_asset_folders" >/dev/null
P >/dev/null <<'SQL'
create role mig login;
alter table customer_assets owner to mig; alter table customer_asset_folders owner to mig; alter function is_test_customer(text) owner to mig;
grant create, usage on schema public to mig; grant select on customers to mig; grant usage on schema storage to mig;
SQL
MP() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -U mig -v ON_ERROR_STOP=1 -qAt "$@" 2>&1; }
OUT=$(MP -f "$M/205_customer_assets_test_data.sql"); RC=$?
eq "205 as that role exits 0 and creates the 6 table policies" "$RC:$(CNTP)" "0:6"
eq "205 prints no storage warning (it has no storage section)" "$(echo "$OUT" | grep -ci 'storage')" 0
OUT=$(MP -f "$M/../manual/205b_customer_assets_storage_test_hidden.sql"); RC=$?
eq "205b as that role FAILS loudly (exit non-zero)" "$([ $RC -ne 0 ] && echo failed)" failed
eq "  … with the not-an-owner message" "$(echo "$OUT" | grep -c 'is not an owner of storage.objects')" 1
eq "  … and created nothing" "$(P -c "select count(*) from pg_policies where schemaname='storage' and policyname='customer_assets_test_hidden'")" 0
P -f _docs/task/562-post-apply-check.sql >/dev/null 2>"$S/errpac3.txt" && bad "post-apply check passed with the storage step missing" || ok "post-apply check FAILS while the manual step is missing"

echo; [ $FAIL = 0 ] && echo "ALL PASS" || { echo "FAILURES"; exit 1; }
