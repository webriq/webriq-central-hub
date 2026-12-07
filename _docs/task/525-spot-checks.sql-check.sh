#!/bin/bash
# Task 525 — migration 229 + manual step 229b on a throwaway local Postgres 17 (loopback TCP, no unix socket), real chain 001–226 replayed
# over Supabase stubs (auth, storage, cron, vault). Covers: seed templates (and that a re-run keeps an operator's edit), RLS and grants (staff read,
# client / anon nothing, no direct writes), spot_check_mark_line() as every role (pm not on the project, pm on it, admin, admin on it, developer even
# with the key granted, pm with the key off, client), auto (R8) line, locked month, note rule, invalid input, atomic merge under two parallel
# sessions, passed computation, the md5 draw order against the TypeScript pickSample, 229b (fail-loud, idempotent), the post-apply check, re-run and
# the verbatim rollback. Usage: bash _docs/task/525-spot-checks.sql-check.sh <fresh-empty-dir>   (stops the cluster at the end; deletes nothing)
R=$1; B=/opt/homebrew/opt/postgresql@17/bin; PORT=54627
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
for f in supabase/migrations/*.sql; do n=$(basename $f | cut -c1-3); [ "$n" \> "226" ] && continue
  out=$(Q -v ON_ERROR_STOP=1 -1 -f $f 2>&1 >/dev/null | grep -i "error" | head -1); [ -n "$out" ] && echo "chain: $(basename $f): $out"; done > $R/chain-errors.txt
echo "chain errors: $(wc -l < $R/chain-errors.txt)"; cat $R/chain-errors.txt
Q() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -qAt "$@"; }
FAIL=0; ok() { echo "PASS  $1"; }; bad() { echo "FAIL  $1"; FAIL=1; }
eq() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
# asx <uid|role> <sql>: one statement in a rolled-back transaction as that user; prints the ERROR token if it failed, else the last output line
asx() { local who=$1; shift; local o; o=$({ echo "begin;"; if [ "$who" = service_role ] || [ "$who" = anon ]; then echo "set local role $who;"; else echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; fi; echo "$*;"; echo "rollback;"; } | Q 2>&1 | grep -v '^$')
  local e; e=$(echo "$o" | grep -o 'ERROR:  [a-z_ ]*' | head -1 | sed 's/ERROR:  //'); if [ -n "$e" ]; then echo "$e"; else echo "$o" | grep -v "^ROLLBACK\|^BEGIN\|^SET" | tail -1; fi; }
# asc: same but COMMITS (state-building steps)
asc() { local who=$1; shift; { echo "begin;"; echo "set local role authenticated; set local request.jwt.claim.sub = '$who';"; echo "$*;"; echo "commit;"; } | Q 2>&1 | grep -v '^$' | grep -o 'ERROR:  [a-z_ ]*' | head -1 | sed 's/ERROR:  //'; }

U_ADMIN=00000000-0000-0000-0000-0000000000a1; U_ADMIN_M=00000000-0000-0000-0000-0000000000a4; U_PM1=00000000-0000-0000-0000-0000000000a2; U_PM2=00000000-0000-0000-0000-0000000000b2
U_DEV=00000000-0000-0000-0000-0000000000a3; U_CLIENT=00000000-0000-0000-0000-0000000000c1
P1=40000000-0000-0000-0000-0000000000a1; P2=40000000-0000-0000-0000-0000000000a2
I1=50000000-0000-0000-0000-0000000000a1; I2=50000000-0000-0000-0000-0000000000a2; I3=50000000-0000-0000-0000-0000000000a3; I4=50000000-0000-0000-0000-0000000000a4; I5=50000000-0000-0000-0000-0000000000a5
LINES='[{"key":"has_due_date","label":"D","required":true},{"key":"thorough","label":"T","required":true},{"key":"docs","label":"Docs","required":false}]'
Q -v ON_ERROR_STOP=1 -1 >/dev/null <<SQL || { echo "seed failed"; exit 1; }
insert into auth.users (id, email) values ('$U_ADMIN','a@x'),('$U_ADMIN_M','am@x'),('$U_PM1','p1@x'),('$U_PM2','p2@x'),('$U_DEV','d@x'),('$U_CLIENT','c@x') on conflict do nothing;
insert into profiles (id, role) values ('$U_ADMIN','admin'),('$U_ADMIN_M','admin'),('$U_PM1','pm'),('$U_PM2','pm'),('$U_DEV','developer'),('$U_CLIENT','client')
  on conflict (id) do update set role = excluded.role;
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-0001','Acme');
insert into projects (id, name, is_test, customer_id, project_type, project_id) values
  ('$P1','Project one',false,'WRQ-CLIENT-0001','Content Site','ENT-0525-PROJ-01'),('$P2','Project two',false,'WRQ-CLIENT-0001','Content Site','ENT-0525-PROJ-02');
insert into project_members (project_id, user_id, is_owner) values ('$P1','$U_PM1',true),('$P1','$U_ADMIN_M',false);
SQL
echo "== before 229 (post-apply check must raise)"
eq "post-check raises before 229" "$(Q -f _docs/task/525-post-apply-check.sql 2>&1 | grep -o 'migration 229 not applied')" "migration 229 not applied"
echo "== apply 229"; out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/229_spot_checks.sql 2>&1 | grep -i error); eq "229 applies" "${out:-OK}" OK
eq "3 templates seeded" "$(Q -c "select count(*) from checklist_templates")" 3
eq "every non-support template has the R8 has_due_date line" "$(Q -c "select string_agg(work_type, ',' order by work_type) from checklist_templates where lines @> '[{\"key\":\"has_due_date\"}]'")" "general_task,stackshift_i_build"
Q -c "update checklist_templates set lines = '[{\"key\":\"edited\",\"label\":\"E\",\"required\":true}]' where work_type = 'support_fix'" >/dev/null
Q -v ON_ERROR_STOP=1 -f supabase/migrations/229_spot_checks.sql >/dev/null 2>&1
eq "re-run keeps an operator's template edit" "$(Q -c "select lines -> 0 ->> 'key' from checklist_templates where work_type = 'support_fix'")" edited
Q -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into spot_checks (month, due_on, population, sample_size) values ('2026-12-01', '2099-01-01', 5, 5), ('2026-11-01', '2020-01-01', 1, 1);
insert into spot_check_items (id, month, entity_type, entity_id, project_id, work_type, lines, auto, results) values
  ('$I1','2026-12-01','task',gen_random_uuid(),'$P1','general_task','$LINES','{}','{}'),
  ('$I2','2026-12-01','task',gen_random_uuid(),'$P2','general_task','$LINES','{"has_due_date":"r8_no_due_date"}','{"has_due_date":"fail"}'),
  ('$I3','2026-12-01','inbox',gen_random_uuid(),null,'general_task','$LINES','{}','{}'),
  ('$I4','2026-11-01','task',gen_random_uuid(),'$P2','general_task','$LINES','{}','{}'),
  ('$I5','2026-12-01','task',gen_random_uuid(),'$P2','general_task','$LINES','{}','{}');
SQL
mark() { echo "select spot_check_mark_line('$1', $2)"; }
echo "== RLS and grants"
for u in $U_ADMIN $U_PM1 $U_DEV; do eq "staff $(asx $u "select role from profiles where id = auth.uid()") reads the sample" "$(asx $u "select count(*) from spot_check_items")" 5; done
eq "staff reads spot_checks" "$(asx $U_PM1 "select count(*) from spot_checks")" 2
eq "staff reads templates" "$(asx $U_DEV "select count(*) from checklist_templates")" 3
eq "client reads nothing" "$(asx $U_CLIENT "select count(*) from spot_check_items")" 0
eq "anon is denied" "$(asx anon "select count(*) from spot_check_items" | grep -o 'permission denied' | head -1)" "permission denied"
eq "pm cannot update an item directly" "$(asx $U_PM2 "update spot_check_items set passed = true" | grep -o 'permission denied' | head -1)" "permission denied"
eq "pm cannot insert directly" "$(asx $U_PM2 "insert into spot_checks (month, due_on, population, sample_size) values ('2027-01-01','2027-02-01',0,0)" | grep -o 'permission denied' | head -1)" "permission denied"
eq "admin cannot edit a template through the API role either" "$(asx $U_ADMIN "update checklist_templates set active = false" | grep -o 'permission denied' | head -1)" "permission denied"
eq "service_role writes (the draw)" "$(asx service_role "insert into spot_checks (month, due_on, population, sample_size) values ('2027-01-01','2027-02-01',0,0) returning 'ok'")" ok
echo "== who may mark (D6, locked rule + the key)"
eq "pm NOT on the project marks a line" "$(asx $U_PM2 "$(mark $I1 "'has_due_date','pass'")" | grep -o '"passed": null')" '"passed": null'
eq "pm ON the project is refused (own_project)" "$(asx $U_PM1 "$(mark $I1 "'has_due_date','pass'")")" own_project
eq "admin NOT on the project marks" "$(asx $U_ADMIN "$(mark $I1 "'thorough','pass'")" | grep -o '"complete": false')" '"complete": false'
eq "admin ON the project is refused too (hard-coded)" "$(asx $U_ADMIN_M "$(mark $I1 "'has_due_date','pass'")")" own_project
eq "developer refused" "$(asx $U_DEV "$(mark $I1 "'has_due_date','pass'")")" not_reviewer
eq "client refused" "$(asx $U_CLIENT "$(mark $I1 "'has_due_date','pass'")")" not_reviewer
Q -c "update role_permissions set scope = 'all' where role = 'developer' and action = 'performance.spot_check'" >/dev/null
eq "developer refused EVEN WITH the key granted in the grid" "$(asx $U_DEV "$(mark $I1 "'has_due_date','pass'")")" not_reviewer
Q -c "update role_permissions set scope = 'none' where role = 'developer' and action = 'performance.spot_check'" >/dev/null
Q -c "update role_permissions set scope = 'none' where role = 'pm' and action = 'performance.spot_check'" >/dev/null
eq "pm with the key switched off is refused" "$(asx $U_PM2 "$(mark $I1 "'has_due_date','pass'")")" not_reviewer
eq "admin always passes the key" "$(asx $U_ADMIN "$(mark $I1 "'thorough','pass'")" | grep -o '"complete": false')" '"complete": false'
Q -c "update role_permissions set scope = 'all' where role = 'pm' and action = 'performance.spot_check'" >/dev/null
eq "a pm on project one may review an item with NO project (inbox)" "$(asx $U_PM1 "$(mark $I3 "'has_due_date','pass'")" | grep -o '"complete": false')" '"complete": false'
echo "== state: commit marks and check passed / note rule"
eq "mark 1 (commit)" "$(asc $U_PM2 "$(mark $I1 "'has_due_date','pass'")")" ""
eq "mark 2 (commit)" "$(asc $U_PM2 "$(mark $I1 "'thorough','pass'")")" ""
eq "passed is still null with a line missing" "$(Q -c "select coalesce(passed::text,'null') from spot_check_items where id = '$I1'")" null
eq "last line (optional, pass) completes it: passed = true" "$(Q -c "select 1" >/dev/null; asc $U_PM2 "$(mark $I1 "'docs','pass'")"; Q -c "select passed from spot_check_items where id = '$I1'")" t
eq "reviewer and reviewed_at are stamped" "$(Q -c "select reviewer_id = '$U_PM2' and reviewed_at is not null from spot_check_items where id = '$I1'")" t
eq "a failed OPTIONAL last line needs a note (note_required)" "$(asx $U_PM2 "$(mark $I1 "'docs','fail'")")" note_required
eq "…and the failed mark was NOT saved" "$(Q -c "select results ->> 'docs' from spot_check_items where id = '$I1'")" pass
eq "note first (not complete yet is not needed here: note-only call)" "$(asc $U_PM2 "select spot_check_mark_line('$I1', null, null, 'docs missing')")" ""
eq "now the failing optional line is accepted; passed stays true (optional)" "$(asc $U_PM2 "$(mark $I1 "'docs','fail'")"; Q -c "select passed from spot_check_items where id = '$I1'")" t
eq "a required line fails -> passed = false" "$(asc $U_PM2 "$(mark $I1 "'thorough','fail'")"; Q -c "select passed from spot_check_items where id = '$I1'")" f
eq "clearing the note on a complete failed item is refused" "$(asx $U_PM2 "select spot_check_mark_line('$I1', null, null, '  ')")" note_required
eq "re-marking changes the result (until the lock)" "$(asc $U_PM2 "$(mark $I1 "'thorough','pass'")"; Q -c "select passed from spot_check_items where id = '$I1'")" t
echo "== R8 auto line"
eq "the pre-set has_due_date line cannot be changed" "$(asx $U_PM2 "$(mark $I2 "'has_due_date','pass'")")" auto_line
eq "an R8 item: other lines marked, last one completes it as failed -> note_required without a note" "$(asc $U_PM2 "$(mark $I2 "'thorough','pass'")"; asx $U_PM2 "$(mark $I2 "'docs','pass'")")" note_required
eq "with a note it completes as passed = false" "$(asc $U_PM2 "select spot_check_mark_line('$I2', null, null, 'no due date set')"; asc $U_PM2 "$(mark $I2 "'docs','pass'")"; Q -c "select passed from spot_check_items where id = '$I2'")" f
echo "== lock (R7 is the loader's rule; the database refuses writes after due_on)"
eq "locked month refuses a mark" "$(asx $U_PM2 "$(mark $I4 "'has_due_date','pass'")")" locked
eq "locked month refuses a note" "$(asx $U_PM2 "select spot_check_mark_line('$I4', null, null, 'x')")" locked
Q -c "update spot_checks set due_on = (now() at time zone 'Asia/Manila')::date where month = '2026-12-01'" >/dev/null
eq "due_on itself is still open" "$(asx $U_PM2 "$(mark $I3 "'thorough','pass'")" | grep -o '"complete": false')" '"complete": false'
Q -c "update spot_checks set due_on = (now() at time zone 'Asia/Manila')::date - 1 where month = '2026-12-01'" >/dev/null
eq "the day after due_on is locked" "$(asx $U_PM2 "$(mark $I3 "'thorough','pass'")")" locked
Q -c "update spot_checks set due_on = '2099-01-01' where month = '2026-12-01'" >/dev/null
echo "== input"
eq "unknown line" "$(asx $U_PM2 "$(mark $I3 "'nope','pass'")")" invalid_line
eq "bad result" "$(asx $U_PM2 "$(mark $I3 "'thorough','maybe'")")" invalid_result
eq "no line and no note" "$(asx $U_PM2 "select spot_check_mark_line('$I3')")" invalid_line
eq "unknown item" "$(asx $U_PM2 "$(mark 99999999-9999-9999-9999-999999999999 "'thorough','pass'")")" not_found
echo "== atomic merge under two parallel sessions (row lock, no lost line)"
( { echo "begin; set local role authenticated; set local request.jwt.claim.sub = '$U_PM2';"; mark $I5 "'has_due_date','pass'"; echo ";"; echo "select pg_sleep(2); commit;"; } | Q >/dev/null 2>&1 ) &
sleep 0.7
{ echo "begin; set local role authenticated; set local request.jwt.claim.sub = '$U_ADMIN';"; mark $I5 "'thorough','pass'"; echo ";"; echo "commit;"; } | Q >/dev/null 2>&1
wait
eq "both lines are in results" "$(Q -c "select (results ? 'has_due_date') and (results ? 'thorough') from spot_check_items where id = '$I5'")" t
echo "== helpers / ACLs"
eq "anon cannot execute the RPC" "$(asx anon "$(mark $I3 "'thorough','pass'")" | grep -o 'permission denied' | head -1)" "permission denied"
eq "public has no execute" "$(Q -c "select has_function_privilege('public', 'public.spot_check_mark_line(uuid,text,text,text)', 'execute')")" f
echo "== the md5 draw order: SQL vs TypeScript pickSample (40 candidates, k = 10)"
SQLORD=$(Q -c "with t as (select case when i % 3 = 0 then 'inbox' else 'task' end as entity_type, ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0')) as entity_id from generate_series(1, 40) i)
  select string_agg(entity_id, ',' order by k, entity_type || entity_id) from (select entity_type, entity_id, md5(entity_type || entity_id || '2026-12-01') k from t order by k, entity_type || entity_id limit 10) s")
TSORD=$(npx tsx -e "import { pickSample } from './src/lib/scorecard/spot-check.ts'; const pop = Array.from({ length: 40 }, (_, k) => { const i = k + 1; return { entity_type: i % 3 === 0 ? 'inbox' : 'task', entity_id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0') }; }); console.log(pickSample(pop, '2026-12').map((x) => x.entity_id).join(','))")
eq "same ten ids in the same order" "$TSORD" "$SQLORD"
eq "single md5 key agrees" "$(npx tsx src/lib/scorecard/spot-check.check.ts --key task 00000000-0000-4000-8000-000000000001 2026-12 | tail -1)" "$(Q -c "select md5('task' || '00000000-0000-4000-8000-000000000001' || '2026-12-01')")"
echo "== 229b (cron): fail-loud, idempotent, no hard-coded secret"
Q -c "drop function if exists cron.schedule(text, text, text); create function cron.schedule(n text, s text, c text) returns bigint language sql as \$\$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint \$\$;
  create function cron.alter_job(j bigint, schedule text default null, command text default null) returns void language sql as \$\$ update cron.job set schedule = coalesce(alter_job.schedule, cron.job.schedule), command = coalesce(alter_job.command, cron.job.command) where jobid = j \$\$;
  create or replace function cron.unschedule(n text) returns boolean language sql as \$\$ delete from cron.job where jobname = n returning true \$\$;" >/dev/null 2>&1
nocreate() { sed '/^create extension/d' supabase/manual/229b_spot_check_draw_cron.sql; }   # pg_cron / pg_net are not installable here; the rest runs verbatim
eq "229b refuses without the Vault secrets" "$(nocreate | Q -v ON_ERROR_STOP=1 2>&1 | grep -o 'Vault secrets app_base_url / cron_secret_key are missing' | head -1)" "Vault secrets app_base_url / cron_secret_key are missing"
eq "post-check raises without the job" "$(Q -f _docs/task/525-post-apply-check.sql 2>&1 | grep -o 'Run supabase/manual/229b' | head -1)" "Run supabase/manual/229b"
Q -c "insert into vault.secrets (name, secret) values ('app_base_url','https://example.invalid'),('cron_secret_key','s3cret')" >/dev/null
out=$(nocreate | Q -v ON_ERROR_STOP=1 2>&1 | grep -i error); eq "229b creates the job" "${out:-OK}" OK
eq "the job is at 16:30 UTC with Vault reads and no literal secret" "$(Q -c "select schedule || '|' || (command like '%vault.decrypted_secrets%')::text || '|' || (command like '%s3cret%' or command like '%example.invalid%')::text from cron.job where jobname = 'spot-check-draw'")" "30 16 * * *|true|false"
out=$(nocreate | Q -v ON_ERROR_STOP=1 2>&1 | grep -i error); eq "229b re-run (alter_job path)" "${out:-OK}" OK
eq "still exactly one job" "$(Q -c "select count(*) from cron.job where jobname = 'spot-check-draw'")" 1
eq "post-apply check passes" "$(Q -f _docs/task/525-post-apply-check.sql 2>&1 | grep -o '525 post-apply check: OK')" "525 post-apply check: OK"
echo "== re-run 229 keeps the sample and the grants"
out=$(Q -v ON_ERROR_STOP=1 -f supabase/migrations/229_spot_checks.sql 2>&1 | grep -i error); eq "229 re-run" "${out:-OK}" OK
eq "sample intact after re-run" "$(asx $U_DEV "select count(*) from spot_check_items")" 5
eq "post-apply check still passes" "$(Q -f _docs/task/525-post-apply-check.sql 2>&1 | grep -o '525 post-apply check: OK')" "525 post-apply check: OK"
echo "== rollback (229b then 229, verbatim from the headers)"
sed -n '/Rollback (verbatim)/,/────────$/p' supabase/manual/229b_spot_check_draw_cron.sql | grep '^-- select' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "229b rollback ran" || bad "229b rollback"
eq "job gone" "$(Q -c "select count(*) from cron.job where jobname = 'spot-check-draw'")" 0
sed -n '/Rollback (verbatim/,/────────$/p' supabase/migrations/229_spot_checks.sql | grep '^-- drop' | sed 's/^-- //' | Q -v ON_ERROR_STOP=1 >/dev/null && ok "229 rollback ran" || bad "229 rollback"
eq "tables and function gone" "$(Q -c "select count(*) from pg_class where relname in ('spot_checks','spot_check_items','checklist_templates')") $(Q -c "select count(*) from pg_proc where proname = 'spot_check_mark_line'")" "0 0"
eq "post-check raises after rollback" "$(Q -f _docs/task/525-post-apply-check.sql 2>&1 | grep -o 'migration 229 not applied')" "migration 229 not applied"
echo; [ $FAIL = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
$B/pg_ctl -D "$R/pg" -m fast stop >/dev/null
[ $FAIL = 0 ]
