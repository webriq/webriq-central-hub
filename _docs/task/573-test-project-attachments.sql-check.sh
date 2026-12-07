#!/bin/bash
# Task 573 — migration 226 + manual step 226b on a throwaway local Postgres 17 (loopback TCP, no unix socket), real chain 001–225
# replayed over Supabase stubs (auth, storage, cron, vault). Matrix: non-test admin/pm/developer vs Test User pm/developer vs client vs
# service_role, for task / issue / comment (task and ticket comments) / project attachments, both buckets (project-assets, ticket-attachments),
# the three path layouts (tasks|issues|comments/<id>/…), a registered zoho/ path, unmapped and malformed paths, orphans, writes (insert guard,
# update/delete reach), 226b as a non-owner (fails, applies nothing), helper ACLs, the no-test-data short-circuit, a few thousand stub
# objects with timings and index-use plans, re-run, the post-apply check, and the verbatim rollbacks.
# Usage: bash _docs/task/573-test-project-attachments.sql-check.sh <fresh-empty-dir>   (stops the cluster at the end; deletes nothing)
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54626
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
for f in supabase/migrations/*.sql; do n=$(basename $f | cut -c1-3); [ "$n" \> "225" ] && continue
  out=$(Q -v ON_ERROR_STOP=1 -1 -f $f 2>&1 >/dev/null | grep -i "error" | head -1); [ -n "$out" ] && echo "chain: $(basename $f): $out"; done > $R/chain-errors.txt
echo "chain errors: $(wc -l < $R/chain-errors.txt)"
echo "chain errors: $(wc -l < $R/chain-errors.txt)"; cat $R/chain-errors.txt
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
FAIL=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; FAIL=1; }
eq() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
as() { local who=$1; shift; { echo "begin;"; if [ "$who" = service_role ] || [ "$who" = anon ]; then echo "set local role $who;"; else echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; fi; echo "$*;"; echo "rollback;"; } | Q 2>&1 | grep -v '^$' | tail -1 | sed 's/^psql:<stdin>:[0-9]*: //'; }

U_ADMIN=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a2; U_DEV=00000000-0000-0000-0000-0000000000a3
U_TPM=00000000-0000-0000-0000-0000000000b2; U_TDEV=00000000-0000-0000-0000-0000000000b3; U_CLIENT=00000000-0000-0000-0000-0000000000c1
PT=30000000-0000-0000-0000-0000000000a1; PR=30000000-0000-0000-0000-0000000000a2          # test / real project
TT=31000000-0000-0000-0000-0000000000a1; TR=31000000-0000-0000-0000-0000000000a2          # tasks
KT=32000000-0000-0000-0000-0000000000a1; KR=32000000-0000-0000-0000-0000000000a2          # tickets
CT=33000000-0000-0000-0000-0000000000a1; CR=33000000-0000-0000-0000-0000000000a2          # task comments
KCT=34000000-0000-0000-0000-0000000000a1; KCR=34000000-0000-0000-0000-0000000000a2        # ticket comments
Q -v ON_ERROR_STOP=1 -1 >/dev/null <<SQL || { echo "seed failed"; exit 1; }
grant usage on schema storage to authenticated, service_role, anon;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
insert into auth.users (id, email) values ('$U_ADMIN','a@x'),('$U_PM','p@x'),('$U_DEV','d@x'),('$U_TPM','tp@x'),('$U_TDEV','td@x'),('$U_CLIENT','c@x') on conflict do nothing;
insert into profiles (id, role) values ('$U_ADMIN','admin'),('$U_PM','pm'),('$U_DEV','developer'),('$U_TPM','pm'),('$U_TDEV','developer'),('$U_CLIENT','client')
  on conflict (id) do update set role = excluded.role;
set session_replication_role = replica; update profiles set is_test_user = (id in ('$U_TPM','$U_TDEV')); reset session_replication_role;
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-0001','Acme');
update profiles set customer_id = 'WRQ-CLIENT-0001' where id = '$U_CLIENT';
insert into projects (id, name, is_test, customer_id, project_type, project_id) values
  ('$PT','Test project',true,'WRQ-CLIENT-0001','Content Site','ENT-0573-PROJ-01'),('$PR','Real project',false,'WRQ-CLIENT-0001','Content Site','ENT-0573-PROJ-02');
insert into tasks (id, project_id, title, status) values ('$TT','$PT','task t','todo'),('$TR','$PR','task r','todo');
insert into tickets (id, project_id, title, status) values ('$KT','$PT','ticket t','open'),('$KR','$PR','ticket r','open');
insert into task_comments (id, task_id, author_id, body) values ('$CT','$TT','$U_PM','c'),('$CR','$TR','$U_PM','c');
insert into ticket_comments (id, ticket_id, author_id, body) values ('$KCT','$KT','$U_PM','c'),('$KCR','$KR','$U_PM','c');
insert into attachments (entity_type, entity_id, storage_path, filename) values
  ('task','$TT','tasks/$TT/a.txt','aTaskT'),        ('task','$TR','tasks/$TR/a.txt','aTaskR'),
  ('issue','$KT','issues/$KT/a.txt','aIssT'),       ('issue','$KR','issues/$KR/a.txt','aIssR'),
  ('comment','$CT','comments/$CT/a.txt','aComT'),   ('comment','$CR','comments/$CR/a.txt','aComR'),
  ('comment','$KCT','comments/$KCT/a.txt','aKComT'),('comment','$KCR','comments/$KCR/a.txt','aKComR'),
  ('project','$PT','projects/$PT/p.txt','aProjT'),  ('project','$PR','projects/$PR/p.txt','aProjR'),
  ('task','$TT','zoho/123/z.txt','aZohoT'),         ('task','$TR','zoho/456/z.txt','aZohoR'),
  ('task', gen_random_uuid(),'tasks/orphan.txt','aOrphan'), ('inbox_message', gen_random_uuid(),'zz/orphan.txt','aInboxOrphan');
insert into storage.objects (bucket_id, name) values
  ('project-assets','tasks/$TT/a.txt'),('project-assets','tasks/$TT/norow.txt'),('project-assets','tasks/$TR/a.txt'),
  ('project-assets','issues/$KT/a.txt'),('project-assets','issues/$KR/a.txt'),
  ('project-assets','comments/$CT/a.txt'),('project-assets','comments/$KCT/a.txt'),('project-assets','comments/$CR/a.txt'),
  ('project-assets','zoho/123/z.txt'),('project-assets','zoho/456/z.txt'),('project-assets','projects/$PT/p.txt'),
  ('project-assets','stackshift-orders/incoming/o.json'),('project-assets','tasks/not-a-uuid/x.txt'),('project-assets','orphan/o.txt'),
  ('ticket-attachments','tasks/$TT/other-bucket.txt'),('customer-assets','tasks/$TT/other-bucket2.txt');
SQL
NA="select count(*) from attachments"; NO="select count(*) from storage.objects where bucket_id = 'project-assets'"
NAMES="select string_agg(filename, ',' order by filename) from attachments"
NONAMES="select string_agg(name, ',' order by name) from storage.objects where bucket_id = 'project-assets'"
matrix() { # $1 label, $2 expected non-test attachments, $3 expected non-test objects
  for u in $U_ADMIN $U_PM $U_DEV; do eq "$1 non-test $(as $u "select role from profiles where id = auth.uid()") attachments" "$(as $u "$NA")" "$2"; eq "$1 non-test $(as $u "select role from profiles where id = auth.uid()") objects" "$(as $u "$NO")" "$3"; done
  for u in $U_TPM $U_TDEV; do eq "$1 Test User $(as $u "select role from profiles where id = auth.uid()") attachments" "$(as $u "$NA")" 14; eq "$1 Test User $(as $u "select role from profiles where id = auth.uid()") objects" "$(as $u "$NO")" 14; done
  eq "$1 client attachments (048 role list)" "$(as $U_CLIENT "$NA")" 0; eq "$1 client objects (050 role list)" "$(as $U_CLIENT "$NO")" 0
  eq "$1 service_role attachments" "$(as service_role "$NA")" 14; eq "$1 service_role objects" "$(as service_role "$NO")" 14
}
echo "== before 226"; matrix "before:" 14 14
echo "== negative: 226b before 226"; eq "226b refuses without 226" "$(Q -f supabase/manual/226b_project_assets_storage_test_hidden.sql 2>&1 | grep -o 'apply migration 226' | head -1)" "apply migration 226"
echo "== apply 226"; out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/226_test_project_attachments_hidden.sql 2>&1 | grep -i error); eq "226 applies" "${out:-OK}" OK
eq "post-check raises without 226b" "$(Q -f _docs/task/573-post-apply-check.sql 2>&1 | grep -o 'Run supabase/manual/226b' | head -1)" "Run supabase/manual/226b"
matrix "226 only:" 8 14
eq "non-test pm sees which attachments" "$(as $U_PM "$NAMES")" "aComR,aInboxOrphan,aIssR,aKComR,aOrphan,aProjR,aTaskR,aZohoR"
eq "Test User pm sees the test rows" "$(as $U_TPM "select count(*) from attachments where filename in ('aTaskT','aIssT','aComT','aKComT','aProjT','aZohoT')")" 6
echo "== 226b as a non-owner, then as the privileged role"
Q -c "create role migrator nologin" >/dev/null 2>&1; Q -c "create role supabase_storage_admin nologin" >/dev/null 2>&1
Q -c "alter table storage.objects owner to supabase_storage_admin; grant usage on schema storage, public to migrator; grant create on schema storage to migrator;" >/dev/null
eq "226b as a non-owner fails with 'must be owner'" "$({ echo 'set role migrator;'; cat supabase/manual/226b_project_assets_storage_test_hidden.sql; } | Q 2>&1 | grep -o 'must be owner' | head -1)" "must be owner"
eq "  … and created nothing (one transaction)" "$(Q -c "select count(*) from pg_policies where policyname like 'project_assets_test%'")" 0
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/226b_project_assets_storage_test_hidden.sql 2>&1 | grep -i error); eq "226b as the SQL editor's privileged role applies (no membership pre-check)" "${out:-OK}" OK
eq "post-apply check passes" "$(Q -f _docs/task/573-post-apply-check.sql 2>&1 | grep -o '573 post-apply check: OK')" "573 post-apply check: OK"
echo "== after 226 + 226b"; matrix "after:" 8 7
eq "non-test pm sees which objects" "$(as $U_PM "$NONAMES")" "comments/$CR/a.txt,issues/$KR/a.txt,orphan/o.txt,stackshift-orders/incoming/o.json,tasks/$TR/a.txt,tasks/not-a-uuid/x.txt,zoho/456/z.txt"
eq "other buckets untouched (ticket-attachments / customer-assets rows still there for non-test pm)" "$(as $U_PM "select count(*) from storage.objects where bucket_id in ('ticket-attachments','customer-assets')")" "$(as service_role "select count(*) from storage.objects where bucket_id in ('ticket-attachments','customer-assets')")"
echo "== writes (non-test pm)"
eq "insert attachments row onto a test task refused" "$(as $U_PM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('task','$TT','tasks/$TT/n.txt','n')" | grep -o 'row-level security')" "row-level security"
eq "insert attachments row onto a test ticket comment refused" "$(as $U_PM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('comment','$KCT','comments/$KCT/n.txt','n')" | grep -o 'row-level security')" "row-level security"
eq "insert attachments row onto a real task allowed" "$(as $U_PM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('task','$TR','tasks/$TR/n.txt','n') returning 'ok'")" ok
eq "update a test row reaches 0 rows" "$(as $U_PM "with u as (update attachments set filename = 'x' where filename = 'aTaskT' returning 1) select count(*) from u")" 0
eq "delete test rows reaches 0 rows" "$(as $U_PM "with d as (delete from attachments where filename in ('aTaskT','aIssT','aProjT') returning 1) select count(*) from d")" 0
eq "delete a real row works (control)" "$(as $U_PM "with d as (delete from attachments where filename = 'aTaskR' returning 1) select count(*) from d")" 1
eq "upload into a test task folder refused" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('project-assets','tasks/$TT/up.txt')" | grep -o 'row-level security')" "row-level security"
eq "upload to a registered zoho/ path of a test task refused" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('project-assets','zoho/123/z.txt')" | grep -o 'row-level security')" "row-level security"
eq "upload into a real task folder allowed" "$(as $U_PM "insert into storage.objects (bucket_id, name) values ('project-assets','tasks/$TR/up.txt') returning 'ok'")" ok
eq "developer upload into a test folder refused (115's permissive policy no longer reaches it)" "$(as $U_DEV "insert into storage.objects (bucket_id, name) values ('project-assets','issues/$KT/dev.txt')" | grep -o 'row-level security')" "row-level security"
eq "developer upload into a real folder still allowed (115)" "$(as $U_DEV "insert into storage.objects (bucket_id, name) values ('project-assets','issues/$KR/dev.txt') returning 'ok'")" ok
eq "delete a test object reaches 0 rows" "$(as $U_PM "with d as (delete from storage.objects where name like 'tasks/$TT/%' and bucket_id = 'project-assets' returning 1) select count(*) from d")" 0
echo "== writes (Test User pm)"
eq "Test User inserts onto a test task" "$(as $U_TPM "insert into attachments (entity_type, entity_id, storage_path, filename) values ('task','$TT','tasks/$TT/n.txt','n') returning 'ok'")" ok
eq "Test User uploads into a test folder" "$(as $U_TPM "insert into storage.objects (bucket_id, name) values ('project-assets','tasks/$TT/up.txt') returning 'ok'")" ok
echo "== helpers"
eq "anon cannot execute is_test_attachment_parent" "$(as anon "select public.is_test_attachment_parent('task','$TT')" | grep -o 'permission denied')" "permission denied"
eq "anon cannot execute is_test_project_asset_path" "$(as anon "select public.is_test_project_asset_path('x')" | grep -o 'permission denied')" "permission denied"
eq "parent helper: task/issue/project/task comment/ticket comment test; real, orphan, other type false" "$(Q -c "select concat_ws(',', is_test_attachment_parent('task','$TT'), is_test_attachment_parent('issue','$KT'), is_test_attachment_parent('project','$PT'), is_test_attachment_parent('comment','$CT'), is_test_attachment_parent('comment','$KCT'), is_test_attachment_parent('task','$TR'), is_test_attachment_parent('comment','$KCR'), is_test_attachment_parent('task',gen_random_uuid()), is_test_attachment_parent('inbox_message','$TT'), is_test_attachment_parent('task',null))")" "t,t,t,t,t,f,f,f,f,f"
eq "path helper: bad uuid, empty, unmapped, short paths never error" "$(Q -c "select concat_ws(',', is_test_project_asset_path('tasks/not-a-uuid/x'), is_test_project_asset_path(''), is_test_project_asset_path('tasks'), is_test_project_asset_path('tasks/'), is_test_project_asset_path('stackshift-orders/incoming/o.json'), is_test_project_asset_path('tasks/$TT/x'), is_test_project_asset_path('zoho/123/z.txt'), is_test_project_asset_path('issues/$KR/x'))")" "f,f,f,f,f,t,t,f"
echo "== no test data: short-circuit"
Q -c "set session_replication_role = replica; update projects set is_test = false where id = '$PT'; reset session_replication_role;" >/dev/null
eq "no test projects: helper false for a former test path" "$(Q -c "select is_test_project_asset_path('tasks/$TT/a.txt')")" f
eq "no test projects: non-test pm sees all objects" "$(as $U_PM "$NO")" 14
eq "no test projects: non-test pm sees all attachments" "$(as $U_PM "$NA")" 14
Q -c "set session_replication_role = replica; update projects set is_test = true where id = '$PT'; reset session_replication_role;" >/dev/null
echo "== scale: a few thousand stub objects (a real task + registered row each, plus unregistered and zoho paths)"
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into tasks (id, project_id, title, status) select gen_random_uuid(), '$PR', 'bulk ' || g, 'todo' from generate_series(1, 3000) g;
insert into attachments (entity_type, entity_id, storage_path, filename) select 'task', t.id, 'tasks/' || t.id || '/f.txt', 'bulk' from tasks t where t.title like 'bulk %';
insert into storage.objects (bucket_id, name) select 'project-assets', 'tasks/' || t.id || '/f.txt' from tasks t where t.title like 'bulk %';
insert into attachments (entity_type, entity_id, storage_path, filename) select 'task', t.id, 'zoho/' || (1000 + row_number() over ())::text || '/z.bin', 'bulkz' from tasks t where t.title like 'bulk %' limit 2000;
insert into storage.objects (bucket_id, name) select 'project-assets', 'zoho/' || (1000 + g)::text || '/z.bin' from generate_series(1, 2000) g;
analyze attachments; analyze storage.objects; analyze tasks;
SQL
ms() { local s=$(date +%s%N); as $U_PM "$1" >/dev/null; echo $(( ($(date +%s%N) - s) / 1000000 )); }
BASE_O=$(Q -c "select count(*) from storage.objects where bucket_id='project-assets'"); echo "objects in bucket: $BASE_O, attachments: $(Q -c 'select count(*) from attachments')"
T_O=$(ms "$NO"); T_A=$(ms "$NA"); T_SR=$(s=$(date +%s%N); as service_role "$NO" >/dev/null; echo $(( ($(date +%s%N) - s) / 1000000 )))
echo "TIMING baseline service_role (no RLS, psql start-up included): ${T_SR} ms"
echo "TIMING non-test pm count(*) over project-assets (policy + helper per row): ${T_O} ms; attachments: ${T_A} ms (psql start-up included)"
echo "TIMING Test User pm (policy OR; Postgres may still evaluate the helper): $(ms2() { local s=$(date +%s%N); as $U_TPM "$1" >/dev/null; echo $(( ($(date +%s%N) - s) / 1000000 )); }; ms2 "$NO") ms"
[ "$T_O" -lt 5000 ] && ok "object scan of $BASE_O objects under 5 s" || bad "object scan too slow: ${T_O} ms"
[ "$T_A" -lt 5000 ] && ok "attachments scan under 5 s" || bad "attachments scan too slow: ${T_A} ms"
eq "non-test pm still sees all bulk objects + the 7 visible ones" "$(as $U_PM "$NO")" "$((BASE_O - 7))"
echo "-- plans of the per-row lookups (must be primary-key / storage_path index probes):"
PLAN=$(Q -c "explain select 1 from attachments a where a.storage_path = 'zoho/1001/z.bin' and a.entity_type in ('task','issue','comment','project')")
echo "$PLAN" | head -4; echo "$PLAN" | grep -q attachments_storage_path_idx && ok "storage_path lookup uses attachments_storage_path_idx" || bad "storage_path lookup does not use the index"
for q in "select project_id from tasks where id = '99999999-9999-9999-9999-999999999999'" "select project_id from tickets where id = '99999999-9999-9999-9999-999999999999'" "select c.id from task_comments c join tasks t on t.id = c.task_id where c.id = '99999999-9999-9999-9999-999999999999'" "select c.id from ticket_comments c join tickets k on k.id = c.ticket_id where c.id = '99999999-9999-9999-9999-999999999999'" "select is_test from projects where id = '99999999-9999-9999-9999-999999999999'"; do
  P=$(Q -c "explain $q" | head -3 | tr '\n' ' '); echo "$P" | grep -qi "index" && ok "index probe: ${q:0:60}" || bad "no index probe: $q -> $P"; done
echo "== re-run"
out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/226_test_project_attachments_hidden.sql 2>&1 | grep -i error); eq "226 re-run" "${out:-OK}" OK
out=$(Q -v ON_ERROR_STOP=1 -f supabase/manual/226b_project_assets_storage_test_hidden.sql 2>&1 | grep -i error); eq "226b re-run" "${out:-OK}" OK
eq "after re-run non-test pm still hides the test objects" "$(as $U_PM "select count(*) from storage.objects where bucket_id='project-assets' and name like 'tasks/$TT/%'")" 0
echo "== mutation: drop the guard clause of the SELECT policy -> the test rows must become visible (the check really detects it)"
Q -c "alter policy attachments_test_parent_hidden on attachments using (true)" >/dev/null
eq "mutated policy leaks (test rows visible to non-test pm)" "$(as $U_PM "select count(*) from attachments where filename = 'aTaskT'")" 1
Q -v ON_ERROR_STOP=1 -f supabase/migrations/226_test_project_attachments_hidden.sql >/dev/null 2>&1
eq "re-applying 226 restores it" "$(as $U_PM "select count(*) from attachments where filename = 'aTaskT'")" 0
echo "== rollback (226b then 226, verbatim from the headers)"
sed -n '/Rollback (verbatim)/,/────────$/p' supabase/manual/226b_project_assets_storage_test_hidden.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "226b rollback ran" || bad "226b rollback"
sed -n '/Rollback (verbatim/,/────────$/p' supabase/migrations/226_test_project_attachments_hidden.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "226 rollback ran" || bad "226 rollback"
eq "rolled back: non-test pm sees every attachment again" "$(as $U_PM "$NA")" "$(as service_role "$NA")"
eq "rolled back: non-test pm sees every object again" "$(as $U_PM "$NO")" "$(as service_role "$NO")"
eq "rolled back: 225's inbox policies untouched" "$(Q -c "select count(*) from pg_policies where policyname in ('attachments_test_inbox_hidden','attachments_test_inbox_insert_guard')")" 2
eq "post-check raises after rollback" "$(Q -f _docs/task/573-post-apply-check.sql 2>&1 | grep -o 'migration 226 not applied')" "migration 226 not applied"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
$B/pg_ctl -D "$R/pg" -m fast stop >/dev/null
[ $FAIL = 0 ]
