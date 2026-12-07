#!/bin/bash
# Task 572 — migration 225 + manual step 225b on a throwaway local Postgres 17 (loopback TCP, no unix socket), real chain 001–222
# replayed over Supabase stubs (auth, storage, cron, vault). Matrix: non-test admin/pm/developer vs Test User pm/developer vs client vs
# service_role, test vs real vs no-customer threads, both path layouts (<message id>/… and a registered stackshift-support/… path),
# orphans, other entity types and buckets, writes (insert guard, update/delete reach), 225b as a non-owner (fails, applies nothing), helper ACLs, the
# no-test-customer short-circuit, re-run, the post-apply check, and the verbatim rollbacks.
# Usage: bash _docs/task/572-ticket-attachments.sql-check.sh <fresh-empty-dir>   (stops the cluster at the end; deletes nothing)
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54625
W="$(cd "$(dirname "$0")/../.." && pwd)"
$B/initdb -D "$R/pg" -U "$(whoami)" >/dev/null || exit 1
$B/pg_ctl -D "$R/pg" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$R/pg.log" -w start >/dev/null || exit 1
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
Q <<'SQL' >/dev/null
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_admin nologin; create role authenticator nologin; create role supabase_auth_admin nologin;
create schema auth; create schema storage; create schema extensions; create schema vault;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now(), email_confirmed_at timestamptz, encrypted_password text, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create publication supabase_realtime;
create schema cron; create table cron.job (jobid serial, jobname text, schedule text, command text);
create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(text, text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
create table vault.secrets (id uuid default gen_random_uuid(), name text, secret text, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(text, text default null, text default null) returns uuid language sql as $$ select gen_random_uuid() $$;
create extension if not exists pg_trgm; create extension if not exists pgcrypto; create extension if not exists "uuid-ossp";
grant usage on schema public, auth, storage to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to public, anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
SQL
cd $W
for f in supabase/migrations/*.sql; do n=$(basename $f | cut -c1-3); [ "$n" \> "222" ] && continue
  out=$(Q -v ON_ERROR_STOP=1 -1 -f $f 2>&1 >/dev/null | grep -i "error" | head -1); [ -n "$out" ] && echo "chain: $(basename $f): $out"; done > $R/chain-errors.txt
echo "chain errors: $(wc -l < $R/chain-errors.txt)"
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54625; cd "$W"
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
FAIL=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; FAIL=1; }
eq() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
# as <uid|role> <sql>: one statement in a rolled-back transaction under the authenticated role with that auth.uid()
as() { local who=$1; shift; { echo "begin;"; if [ "$who" = service_role ] || [ "$who" = anon ]; then echo "set local role $who;"; else echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; fi; echo "$*;"; echo "rollback;"; } | Q 2>&1 | grep -v '^$' | tail -1 | sed 's/^psql:<stdin>:[0-9]*: //'; }

U_ADMIN=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a2; U_DEV=00000000-0000-0000-0000-0000000000a3
U_TPM=00000000-0000-0000-0000-0000000000b2; U_TDEV=00000000-0000-0000-0000-0000000000b3; U_CLIENT=00000000-0000-0000-0000-0000000000c1
MT=10000000-0000-0000-0000-0000000000a1; MR=10000000-0000-0000-0000-0000000000a2; MN=10000000-0000-0000-0000-0000000000a3
Q -v ON_ERROR_STOP=1 -1 >/dev/null <<SQL || { echo "seed failed"; exit 1; }
grant usage on schema storage to authenticated, service_role, anon;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
insert into auth.users (id, email) values ('$U_ADMIN','a@x'),('$U_PM','p@x'),('$U_DEV','d@x'),('$U_TPM','tp@x'),('$U_TDEV','td@x'),('$U_CLIENT','c@x') on conflict do nothing;
insert into profiles (id, role) values ('$U_ADMIN','admin'),('$U_PM','pm'),('$U_DEV','developer'),('$U_TPM','pm'),('$U_TDEV','developer'),('$U_CLIENT','client')
  on conflict (id) do update set role = excluded.role;
set session_replication_role = replica; update profiles set is_test_user = (id in ('$U_TPM','$U_TDEV')); reset session_replication_role;
insert into customers (customer_id, company_name, is_test) values ('WRQ-CLIENT-0001','Test Co',true),('WRQ-CLIENT-0002','Real Co',false);
update profiles set customer_id = 'WRQ-CLIENT-0002' where id = '$U_CLIENT';
insert into inbox (id, subject, channel, ticket_id, customer_id) values
  ('20000000-0000-0000-0000-0000000000a1','T','email','TKT-T','WRQ-CLIENT-0001'),
  ('20000000-0000-0000-0000-0000000000a2','R','email','TKT-R','WRQ-CLIENT-0002'),
  ('20000000-0000-0000-0000-0000000000a3','N','email','TKT-N',null);
insert into inbox_messages (id, inbox_id, author_type, body) values
  ('$MT','20000000-0000-0000-0000-0000000000a1','client','t'),('$MR','20000000-0000-0000-0000-0000000000a2','client','r'),('$MN','20000000-0000-0000-0000-0000000000a3','client','n');
insert into attachments (entity_type, entity_id, storage_path, filename) values
  ('inbox_message','$MT','$MT/a.txt','aT'), ('inbox_message','$MT','stackshift-support/s/t/1_x.txt','aTS'),
  ('inbox_message','$MR','$MR/a.txt','aR'), ('inbox_message','$MR','stackshift-support/s/r/1_y.txt','aRS'),
  ('inbox_message','$MN','$MN/a.txt','aN'), ('task', gen_random_uuid(),'tasks/x.txt','aTask'),
  ('inbox_message', gen_random_uuid(),'zz/orphan.txt','aOrphanRow');
insert into storage.objects (bucket_id, name) values
  ('ticket-attachments','$MT/a.txt'), ('ticket-attachments','stackshift-support/s/t/1_x.txt'), ('ticket-attachments','$MT/norow.txt'),
  ('ticket-attachments','$MR/a.txt'), ('ticket-attachments','stackshift-support/s/r/1_y.txt'), ('ticket-attachments','$MN/a.txt'),
  ('ticket-attachments','orphan/o.txt'), ('customer-assets','WRQ-CLIENT-0001/p/f.txt');
SQL
NA="select count(*) from attachments"; NO="select count(*) from storage.objects where bucket_id = 'ticket-attachments'"
NAMES="select string_agg(filename, ',' order by filename) from attachments"
matrix() { # $1 label, $2 expected non-test attachments, $3 expected non-test objects
  for u in $U_ADMIN $U_PM $U_DEV; do eq "$1 non-test $(as $u "select role from profiles where id = auth.uid()") attachments" "$(as $u "$NA")" "$2"; eq "$1 non-test $(as $u "select role from profiles where id = auth.uid()") objects" "$(as $u "$NO")" "$3"; done
  for u in $U_TPM $U_TDEV; do eq "$1 Test User $(as $u "select role from profiles where id = auth.uid()") attachments" "$(as $u "$NA")" 7; eq "$1 Test User $(as $u "select role from profiles where id = auth.uid()") objects" "$(as $u "$NO")" 7; done
  eq "$1 client attachments (048 role list)" "$(as $U_CLIENT "$NA")" 0; eq "$1 client objects (117 role list)" "$(as $U_CLIENT "$NO")" 0
  eq "$1 service_role attachments" "$(as service_role "$NA")" 7; eq "$1 service_role objects" "$(as service_role "$NO")" 7
}
echo "== before 225"; matrix "before:" 7 7
echo "== negative: 225b before 225"; eq "225b refuses without 225" "$(Q -f supabase/manual/225b_ticket_attachments_storage_test_hidden.sql 2>&1 | grep -o 'apply migration 225' | head -1)" "apply migration 225"
echo "== apply 225"; out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/225_ticket_attachments_test_data_hidden.sql 2>&1 | grep -i error); eq "225 applies" "${out:-OK}" OK
eq "post-check raises without 225b" "$(Q -f _docs/task/572-post-apply-check.sql 2>&1 | grep -o 'Run supabase/manual/225b' | head -1)" "Run supabase/manual/225b"
matrix "225 only:" 5 7
eq "non-test pm sees which attachments" "$(as $U_PM "$NAMES")" "aN,aOrphanRow,aR,aRS,aTask"
echo "== 225b as a non-owner, then as the privileged role"; Q -c "create role migrator nologin; alter table storage.objects owner to supabase_auth_admin;" >/dev/null 2>&1
Q -c "create role supabase_storage_admin nologin" >/dev/null 2>&1; Q -c "alter table storage.objects owner to supabase_storage_admin; grant usage on schema storage, public to migrator; grant create on schema storage to migrator;" >/dev/null
eq "225b as a non-owner fails with 'must be owner'" "$({ echo 'set role migrator;'; cat supabase/manual/225b_ticket_attachments_storage_test_hidden.sql; } | Q 2>&1 | grep -o 'must be owner' | head -1)" "must be owner"
eq "  … and created nothing (one transaction)" "$(Q -c "select count(*) from pg_policies where policyname like 'ticket_attachments_test%'")" 0
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/225b_ticket_attachments_storage_test_hidden.sql 2>&1 | grep -i error); eq "225b as the SQL editor's privileged role applies (no membership pre-check)" "${out:-OK}" OK
eq "post-apply check passes" "$(Q -f _docs/task/572-post-apply-check.sql 2>&1 | grep -o '572 post-apply check: OK')" "572 post-apply check: OK"
echo "== after 225 + 225b"; matrix "after:" 5 4
eq "non-test pm sees which objects" "$(as $U_PM "select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'ticket-attachments'")" "$MR/a.txt,$MN/a.txt,orphan/o.txt,stackshift-support/s/r/1_y.txt"
eq "other bucket untouched (customer-assets row count as superuser policy-free)" "$(Q -c "select count(*) from storage.objects where bucket_id='customer-assets'")" 1
echo "== writes (non-test pm)"
eq "insert attachments row onto a test message refused" "$(as $U_PM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('inbox_message','$MT','$MT/n.txt','n')" | grep -o 'row-level security' )" "row-level security"
eq "insert attachments row onto a real message allowed" "$(as $U_PM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('inbox_message','$MR','$MR/n.txt','n') returning 'ok'")" ok
eq "update a test row reaches 0 rows" "$(as $U_PM "with u as (update attachments set filename = 'x' where filename = 'aT' returning 1) select count(*) from u")" 0
eq "delete a test row reaches 0 rows" "$(as $U_PM "with d as (delete from attachments where filename in ('aT','aTS') returning 1) select count(*) from d")" 0
eq "delete a real row works (control)" "$(as $U_PM "with d as (delete from attachments where filename = 'aR' returning 1) select count(*) from d")" 1
eq "upload into a test message folder refused" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('ticket-attachments','$MT/up.txt')" | grep -o 'row-level security')" "row-level security"
eq "upload to a test thread's registered stackshift path refused" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('ticket-attachments','stackshift-support/s/t/1_x.txt')" | grep -o 'row-level security')" "row-level security"
eq "upload into a real message folder allowed" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('ticket-attachments','$MR/up.txt') returning 'ok'")" ok
eq "delete a test object reaches 0 rows" "$(as $U_PM "with d as (delete from storage.objects where name like '$MT/%' returning 1) select count(*) from d")" 0
eq "developer upload anywhere still refused by 117 (role list unchanged)" "$(as $U_DEV "insert into storage.objects (bucket_id, name) values ('ticket-attachments','$MR/dev.txt')" | grep -o 'row-level security')" "row-level security"
echo "== writes (Test User pm)"
eq "Test User inserts onto a test message" "$(as $U_TPM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('inbox_message','$MT','$MT/n.txt','n') returning 'ok'")" ok
eq "Test User uploads into a test folder" "$(as $U_TPM "insert into storage.objects (bucket_id, name) values ('ticket-attachments','$MT/up.txt') returning 'ok'")" ok
echo "== helpers"
eq "anon cannot execute is_test_inbox_message" "$(as anon "select public.is_test_inbox_message('$MT')" | grep -o 'permission denied')" "permission denied"
eq "anon cannot execute is_test_ticket_attachment_path" "$(as anon "select public.is_test_ticket_attachment_path('x')" | grep -o 'permission denied')" "permission denied"
eq "path helper: bad uuid prefix does not error" "$(Q -c "select public.is_test_ticket_attachment_path('not-a-uuid/x'), public.is_test_ticket_attachment_path(''), public.is_test_ticket_attachment_path('$MT')")" "f|f|t"
Q -c "update customers set is_test = false where customer_id = 'WRQ-CLIENT-0001'" >/dev/null
eq "no test customers: non-test pm sees all objects (short-circuit)" "$(as $U_PM "$NO")" 7
eq "no test customers: non-test pm sees all attachments" "$(as $U_PM "$NA")" 7
Q -c "update customers set is_test = true where customer_id = 'WRQ-CLIENT-0001'" >/dev/null
echo "== re-run"
out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/225_ticket_attachments_test_data_hidden.sql 2>&1 | grep -i error); eq "225 re-run" "${out:-OK}" OK
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/225b_ticket_attachments_storage_test_hidden.sql 2>&1 | grep -i error); eq "225b re-run" "${out:-OK}" OK
matrix "re-run:" 5 4
echo "== rollback (225b then 225, verbatim from the headers)"
sed -n '/Rollback (verbatim)/,/────────$/p' supabase/manual/225b_ticket_attachments_storage_test_hidden.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "225b rollback ran" || bad "225b rollback"
sed -n '/Rollback (verbatim/,/────────$/p' supabase/migrations/225_ticket_attachments_test_data_hidden.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "225 rollback ran" || bad "225 rollback"
matrix "rolled back:" 7 7
eq "post-check raises after rollback" "$(Q -f _docs/task/572-post-apply-check.sql 2>&1 | grep -o 'migration 225 not applied')" "migration 225 not applied"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
$B/pg_ctl -D "$R/pg" -m fast stop >/dev/null
[ $FAIL = 0 ]
