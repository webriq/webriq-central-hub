#!/usr/bin/env bash
# Task 571 — per-role RLS matrix for migration 215 (test customers' Desk threads and messages) on a throwaway local Postgres
# (loopback TCP, no unix socket) built from the REAL migration chain 001-214 (+ 215 applied by the script; extension-dependent
# migrations fail and are skipped, none touch these tables). Compares before/after 215 for every role: real-customer and
# no-customer cells must not change; every non-test role (admins included) loses every test-customer cell; Test Users keep exactly
# what 211's my_permission() gives their role. Also: the inline-subquery leak regression, helper ACL, restrictive INSERT guard,
# client isolation, service_role + the unread trigger, flag flips, guard triggers still active, prerequisites raise, idempotency,
# verbatim rollback.
# Usage: bash _docs/task/571-inbox-test-data.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"; PORT=54571; FAIL=0
trap '$B/pg_ctl -D "$S/pg571" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg571" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg571" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg571.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# ── 1. Supabase stand-ins + the real chain (215 held back) ──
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
for f in $(ls "$M"/*.sql | sort); do
  case "$(basename "$f")" in 215_*) continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly (001-214), skipped (extension-dependent):$skipped"
for m in 181 196 203 211 214; do
  case " $skipped " in *" $m "*) bad "real chain: migration $m was skipped";; *) ok "real chain: migration $m applied";; esac
done
eq "real chain has the 211 + client policies on inbox" "$(P -c "select count(*) from pg_policies where tablename='inbox'")" 6
eq "211 guard triggers present" "$(P -c "select count(*) from pg_trigger where tgname in ('inbox_guard_update','inbox_messages_guard_update')")" 2

# ── 2. seed ──
# ids: 1 admin, 2 super_admin, 3 pm, 4 developer, 5 hr, 6 marketing, 7 client of C1, 8 client of CT (not a Test User),
#      9 Test User super_admin, a Test User developer, b Test User pm, c Test User client of CT
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9','a','b','c']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client'),('8','client'),('9','super_admin'),('a','developer'),('b','pm'),('c','client')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
update profiles set customer_id='C1' where id='00000000-0000-0000-0000-000000000007';
update profiles set customer_id='CT' where id in ('00000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-00000000000c');
-- is_test_user is writable only by the service role (181 guard)
begin; set local role service_role;
update profiles set is_test_user = true where id in ('00000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c');
commit;
insert into inbox (id, customer_id, subject, channel) values
 ('a1000000-0000-0000-0000-000000000001','C1','real thread','email'),
 ('b1000000-0000-0000-0000-000000000001','CT','test thread','email'),
 ('c1000000-0000-0000-0000-000000000001',null,'unmatched thread','email');
insert into inbox_messages (id, inbox_id, author_type, body, visibility) values
 ('a2000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001','client','hi','public'),
 ('a2000000-0000-0000-0000-000000000002','a1000000-0000-0000-0000-000000000001','staff','note','internal'),
 ('b2000000-0000-0000-0000-000000000001','b1000000-0000-0000-0000-000000000001','client','hi','public'),
 ('b2000000-0000-0000-0000-000000000002','b1000000-0000-0000-0000-000000000001','staff','note','internal'),
 ('c2000000-0000-0000-0000-000000000001','c1000000-0000-0000-0000-000000000001','client','hi','public'),
 ('c2000000-0000-0000-0000-000000000002','c1000000-0000-0000-0000-000000000001','staff','note','internal');
SQL
eq "seed: 3 threads / 6 messages" "$(P -c "select (select count(*) from inbox)||'/'||(select count(*) from inbox_messages)")" "3/6"
eq "seed: 4 Test Users" "$(P -c "select count(*) from profiles where is_test_user")" 4

# ── 3. harness ──
id_of() { case $1 in admin) echo 1;; super_admin) echo 2;; pm) echo 3;; developer) echo 4;; hr) echo 5;; marketing) echo 6;; client) echo 7;; testclientnot) echo 8;; tuadmin) echo 9;; tudev) echo a;; tupm) echo b;; tuclient) echo c;; esac; }
try() {  # try <who> <sql> -> allow if the last output line is 1
  local who=$1 sql=$2 pre out
  case $who in
    service_role) pre="set local role service_role;";;
    postgres) pre="";;
    *) pre="set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-00000000000$(id_of "$who")',true);";;
  esac
  out=$(P -v ON_ERROR_STOP=1 2>/dev/null <<SQL
begin; $pre
$sql
rollback;
SQL
) || { echo deny; return; }
  [ "$(echo "$out" | tail -1)" = "1" ] && echo allow || echo deny
}
upd() { echo "with u as (update $1 set $2 where $3 returning 1) select count(*) from u;"; }
# per thread: $1 prefix letter, $2 customer id literal (or null), $3 tag
mk() {
  local p=$1 c=$2 tag=$3 t="${1}1000000-0000-0000-0000-000000000001" m1="${1}2000000-0000-0000-0000-000000000001" m2="${1}2000000-0000-0000-0000-000000000002"
  echo "$tag-inbox-read|select count(*) from inbox where id='$t';"
  echo "$tag-inbox-count|select count(*) from inbox where id='$t' and unread_count >= 0;"
  echo "$tag-inbox-insert|with i as (insert into inbox (customer_id, subject, channel) values ($c,'n','email') returning 1) select count(*) from i;"
  echo "$tag-inbox-update-status|$(upd inbox "status='closed'" "id='$t'")"
  echo "$tag-inbox-update-seen|$(upd inbox "seen_at=now()" "id='$t'")"
  echo "$tag-inbox-delete|with d as (delete from inbox where id='$t' returning 1) select count(*) from d;"
  echo "$tag-msg-read-public|select count(*) from inbox_messages where id='$m1';"
  echo "$tag-msg-read-internal|select count(*) from inbox_messages where id='$m2';"
  echo "$tag-msg-insert-public|with i as (insert into inbox_messages (inbox_id, author_type, body, visibility) values ('$t','staff','n','public') returning 1) select count(*) from i;"
  echo "$tag-msg-insert-internal|with i as (insert into inbox_messages (inbox_id, author_type, body, visibility) values ('$t','staff','n','internal') returning 1) select count(*) from i;"
  echo "$tag-msg-insert-noreturn|insert into inbox_messages (inbox_id, author_type, body, visibility) values ('$t','staff','n','public'); select 1;"
  echo "$tag-msg-update|$(upd inbox_messages "body='n'" "id='$m1'")"
  echo "$tag-msg-delete|with d as (delete from inbox_messages where id='$m2' returning 1) select count(*) from d;"
}
OPS=()
while IFS= read -r line; do OPS+=("$line"); done < <(mk a "'C1'" real; mk b "'CT'" test; mk c "null" nocust)
op() { local o; for o in "${OPS[@]}"; do [ "${o%%|*}" = "$1" ] && { echo "${o#*|}"; return; }; done; }
ROLES=(admin super_admin pm developer hr marketing client testclientnot tuadmin tudev tupm tuclient)
NONTEST='admin|super_admin|pm|developer|hr|marketing|client|testclientnot'
matrix() { for r in "${ROLES[@]}"; do for o in "${OPS[@]}"; do echo "$r ${o%%|*} $(try "$r" "${o#*|}")"; done; done; }
CNT() { P -c "select count(*) from pg_policies where schemaname='public' and tablename in ('inbox','inbox_messages') and policyname ~ '_test_(hidden|insert_guard)$'"; }
NOPS=${#OPS[@]}

echo "== before 215 (the real 001-214 state)"
matrix > "$S/m571_before.txt"
eq "matrix cells (12 roles x $NOPS ops)" "$(wc -l < "$S/m571_before.txt" | tr -d ' ')" $((12 * NOPS))
eq "leak existed: admin, super_admin and pm read the test thread" "$(grep -E '^(admin|super_admin|pm) test-inbox-read ' "$S/m571_before.txt" | grep -c allow)" 3
eq "leak existed: admin reads the test thread's messages" "$(grep -E '^admin test-msg-read-(public|internal) ' "$S/m571_before.txt" | grep -c allow)" 2
eq "211 baseline: developer reads nothing (desk.view_inbox none)" "$(grep -E '^developer (real|test|nocust)-(inbox|msg)-read' "$S/m571_before.txt" | grep -c allow)" 0

echo "== apply 215"
P -v ON_ERROR_STOP=1 -f "$M/215_inbox_test_data_hidden.sql" >/dev/null 2>"$S/err215.txt" && ok "215 applies" || bad "215 failed: $(head -3 "$S/err215.txt")"
P -v ON_ERROR_STOP=1 -f "$M/215_inbox_test_data_hidden.sql" >/dev/null 2>&1 && ok "215 re-apply is clean (idempotent)" || bad "215 re-apply failed"
eq "policies created (2 per table x 2 tables)" "$(CNT)" 4
eq "all four are restrictive, to authenticated" "$(P -c "select count(*) from pg_policies where policyname ~ '^inbox(_messages)?_test_(hidden|insert_guard)$' and permissive='RESTRICTIVE' and roles='{authenticated}'")" 4
eq "no permissive test-user policy was added" "$(P -c "select count(*) from pg_policies where tablename in ('inbox','inbox_messages') and policyname like '%test_user_all'")" 0
eq "211 + client policies still there (inbox 6+2, inbox_messages 6+2)" "$(P -c "select count(*) from pg_policies where tablename='inbox'")/$(P -c "select count(*) from pg_policies where tablename='inbox_messages'")" "8/8"
eq "211 guard triggers untouched" "$(P -c "select count(*) from pg_trigger where tgname in ('inbox_guard_update','inbox_messages_guard_update')")" 2
echo "== helper is_test_inbox"
eq "real / test / no-customer thread / unknown id / null" "$(P -c "select is_test_inbox('a1000000-0000-0000-0000-000000000001')::text||is_test_inbox('b1000000-0000-0000-0000-000000000001')::text||is_test_inbox('c1000000-0000-0000-0000-000000000001')::text||is_test_inbox('ffffffff-0000-0000-0000-000000000000')::text||coalesce(is_test_inbox(null)::text,'null')")" "falsetruefalsefalsefalse"
eq "SECURITY DEFINER" "$(P -c "select prosecdef from pg_proc where proname='is_test_inbox'")" t
eq "authenticated can call it" "$(P -c "begin; set local role authenticated; select is_test_inbox('b1000000-0000-0000-0000-000000000001'); rollback;" | grep -c '^t$')" 1
eq "service_role can call it" "$(P -c "begin; set local role service_role; select is_test_inbox('b1000000-0000-0000-0000-000000000001'); rollback;" | grep -c '^t$')" 1
eq "anon is denied (564)" "$(P -c "begin; set local role anon; select is_test_inbox('b1000000-0000-0000-0000-000000000001'); rollback;" 2>&1 | grep -c 'permission denied')" 1
eq "ACL has no PUBLIC entry" "$(P -c "select (proacl::text like '%,=X/%' or proacl::text like '{=X/%')::text from pg_proc where proname='is_test_inbox'")" false

echo "== defaults: before vs after"
matrix > "$S/m571_after.txt"
eq "real-customer cells unchanged for every role (incl. Test Users and clients)" "$(diff <(grep -E ' real-' "$S/m571_before.txt") <(grep -E ' real-' "$S/m571_after.txt") | wc -l | tr -d ' ')" 0
eq "no-customer thread cells unchanged for every role" "$(diff <(grep -E ' nocust-' "$S/m571_before.txt") <(grep -E ' nocust-' "$S/m571_after.txt") | wc -l | tr -d ' ')" 0
NT=$(grep -E "^($NONTEST) test-" "$S/m571_after.txt")
eq "non-test roles (admins, pm and a non-test client of the test customer included): every test-customer cell is deny" "$(echo "$NT" | grep -c ' allow$')" 0
eq "  ... that is $(echo "$NT" | wc -l | tr -d ' ') cells" "$(echo "$NT" | wc -l | tr -d ' ')" $((8 * 13))
eq "Test Users: test-customer cells identical to before 215 (211's keys decide)" "$(diff <(grep -E '^(tuadmin|tudev|tupm|tuclient) test-' "$S/m571_before.txt") <(grep -E '^(tuadmin|tudev|tupm|tuclient) test-' "$S/m571_after.txt") | wc -l | tr -d ' ')" 0
eq "Test User super_admin: reads the test thread and its messages" "$(grep -E '^tuadmin test-(inbox-read|msg-read-public|msg-read-internal) ' "$S/m571_after.txt" | grep -c allow)" 3
eq "Test User developer: still nothing (no bypass of 211: desk.view_inbox none)" "$(grep -E '^tudev test-' "$S/m571_after.txt" | grep -c allow)" 0
eq "Test User pm: reads the test thread (desk.view_inbox all)" "$(try tupm "$(op test-inbox-read)")" allow
eq "Test User client of CT reads its own test thread" "$(try tuclient "$(op test-inbox-read)")" allow
eq "non-test client of CT is hidden from its own test thread (181 behaviour)" "$(try testclientnot "$(op test-inbox-read)")" deny
eq "client of C1 still reads its own real thread" "$(try client "$(op real-inbox-read)")" allow
eq "client of C1 reads no test / unmatched cell, before or after" "$(grep -E '^client (nocust|test)-' "$S/m571_after.txt" | grep -c allow)/$(grep -E '^client (nocust|test)-' "$S/m571_before.txt" | grep -c allow)" "0/0"

echo "== restrictive INSERT guard"
eq "pm: insert a thread for a test customer denied" "$(try pm "$(op test-inbox-insert)")" deny
eq "pm: insert a message on a test thread denied (RETURNING)" "$(try pm "$(op test-msg-insert-public)")" deny
eq "pm: insert a message on a test thread denied (no RETURNING: guard, not just SELECT)" "$(try pm "$(op test-msg-insert-noreturn)")" deny
eq "pm: insert for a real customer still allowed" "$(try pm "$(op real-inbox-insert)")" allow
eq "pm: insert for no customer still allowed" "$(try pm "$(op nocust-inbox-insert)")" allow
eq "pm: real internal note still allowed" "$(try pm "$(op real-msg-insert-internal)")" allow
eq "Test User pm: insert a test message allowed" "$(try tupm "$(op test-msg-insert-public)")" allow

echo "== regression: an inline subquery in the inbox_messages policy LEAKS; is_test_inbox() does not"
LEAK=$(P -v ON_ERROR_STOP=1 2>&1 <<'SQL' | tail -1
begin;
drop policy inbox_messages_test_hidden on public.inbox_messages;
create policy naive_hidden on public.inbox_messages as restrictive for select to authenticated
  using (not coalesce((select is_test_customer(i.customer_id) from public.inbox i where i.id = inbox_id), false) or get_my_is_test_user());
set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-000000000001',true);
select count(*) from inbox_messages where inbox_id='b1000000-0000-0000-0000-000000000001';
rollback;
SQL
)
eq "naive inline-subquery policy: admin still reads the test thread's messages (the leak)" "$LEAK" 2
eq "real policy: admin reads none of them" "$(P -c "begin; set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-000000000001',true); select count(*) from inbox_messages where inbox_id='b1000000-0000-0000-0000-000000000001'; rollback;" | tail -1)" 0
eq "admin sees no message of the test customer even by joining through inbox" "$(P -c "begin; set local role authenticated; select set_config('test.uid','00000000-0000-0000-0000-000000000001',true); select count(*) from inbox_messages m join inbox i on i.id=m.inbox_id where i.customer_id='CT'; rollback;" | tail -1)" 0

echo "== service_role / postgres are not filtered (pollers, webhooks, adminClient routes) and the unread trigger still fires"
eq "service_role reads the test thread" "$(try service_role "$(op test-inbox-read)")" allow
eq "service_role reads the test thread's messages" "$(try service_role "$(op test-msg-read-public)")" allow
eq "service_role inserts a message on a test thread" "$(try service_role "$(op test-msg-insert-public)")" allow
eq "service_role updates the test thread" "$(try service_role "$(op test-inbox-update-status)")" allow
eq "a client message inserted by service_role bumps unread_count on the test thread (seed's client message made it 1, so 2)" "$(P -c "begin; set local role service_role; insert into inbox_messages (inbox_id, author_type, body, visibility) values ('b1000000-0000-0000-0000-000000000001','client','x','public'); select unread_count from inbox where id='b1000000-0000-0000-0000-000000000001'; rollback;" | tail -1)" 2
eq "postgres reads the test thread" "$(try postgres "$(op test-inbox-read)")" allow

echo "== is_test flag flips are followed (flag the real customer, then unflag)"
P -c "update customers set is_test=true where customer_id='C1'" >/dev/null
eq "flagged: pm no longer sees C1's thread" "$(try pm "$(op real-inbox-read)")" deny
eq "flagged: pm no longer sees C1's messages" "$(try pm "$(op real-msg-read-public)")" deny
eq "flagged: Test User super_admin sees it" "$(try tuadmin "$(op real-inbox-read)")" allow
P -c "update customers set is_test=false where customer_id='C1'" >/dev/null
eq "unflagged: pm sees it again" "$(try pm "$(op real-inbox-read)")" allow

echo "== 211's guard triggers and keys still decide (restrictive policies don't replace them, Test Users don't bypass them)"
eq "Test User developer: a seen_at update on a test thread is still denied" "$(try tudev "$(op test-inbox-update-seen)")" deny
eq "pm: a seen_at update on a real thread is still allowed" "$(try pm "$(op real-inbox-update-seen)")" allow
P -c "update role_permissions set scope='none' where role='pm' and action='desk.set_status'" >/dev/null
eq "desk.set_status=none: pm status change on a real thread denied" "$(try pm "$(op real-inbox-update-status)")" deny
eq "desk.set_status=none: Test User pm status change on a test thread denied (not bypassed)" "$(try tupm "$(op test-inbox-update-status)")" deny
P -c "update role_permissions set scope='all' where role='pm' and action='desk.set_status'" >/dev/null

echo "== prerequisites raise"
for pair in "my_permission(text)|196" "is_test_customer(text)|203" "get_my_is_test_user()|181"; do
  fn=${pair%%|*}; n=${pair##*|}
  OUT=$(P -v ON_ERROR_STOP=1 2>&1 <<SQL
begin; drop function public.${fn} cascade;
\i $M/215_inbox_test_data_hidden.sql
rollback;
SQL
)
  eq "215 raises without $fn (migration $n)" "$(echo "$OUT" | grep -c "Migration 215 needs migration")" 1
done

echo "== rollback block restores the pre-215 matrix"
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M/215_inbox_test_data_hidden.sql" | grep -E '^-- ' | sed -e 's/^-- //' | grep -vE '^(─|Rollback)' > "$S/rollback215.sql"
P -v ON_ERROR_STOP=1 -f "$S/rollback215.sql" >/dev/null 2>"$S/errrb215.txt" && ok "rollback SQL runs" || bad "rollback failed: $(head -3 "$S/errrb215.txt")"
eq "no 215 object left" "$(CNT)/$(P -c "select count(*) from pg_proc where proname='is_test_inbox'")" "0/0"
eq "is_test_customer kept (203/205 policies use it)" "$(P -c "select count(*) from pg_proc where proname='is_test_customer'")" 1
matrix > "$S/m571_rolled.txt"
diff "$S/m571_before.txt" "$S/m571_rolled.txt" >/dev/null && ok "after rollback the matrix equals the pre-215 matrix" || { bad "rollback matrix differs"; diff "$S/m571_before.txt" "$S/m571_rolled.txt" | head; }
P -v ON_ERROR_STOP=1 -f "$M/215_inbox_test_data_hidden.sql" >/dev/null 2>&1 && ok "re-apply after rollback is clean" || bad "re-apply after rollback failed"
matrix > "$S/m571_reapplied.txt"
diff "$S/m571_after.txt" "$S/m571_reapplied.txt" >/dev/null && ok "re-applied matrix equals the first after-215 matrix" || bad "re-applied matrix differs"

echo; [ $FAIL = 0 ] && echo "ALL CHECKS PASSED" || { echo "FAILURES"; exit 1; }
