#!/usr/bin/env bash
# Task 628 — migration 250 (desk_scheduled_replies: RLS, the guard trigger, the delivery claim, the guarded 5-minute cron job) on a throwaway local
# Postgres 17 (loopback TCP) built from the REAL chain 001-248 (extension-dependent migrations fail and are skipped; each skip is listed). 250 is held back,
# then applied. pg_cron and Vault are stubbed AFTER the chain so the guarded cron step can be exercised.
# Proves: RLS per role (admin / super_admin / pm read, insert and update; developer / hr / marketing / client / anon get nothing), the insert guard
# (created_by = the caller, status 'scheduled'), test-data hiding (a Test User sees and creates rows on a test ticket; everyone else does not), no delete,
# the guard trigger (only the author edits, only while scheduled; a session may only cancel; delivery states are service-role only), the atomic claim (two
# racing deliveries, one winner), the version guard against a stale QStash delivery, the not-yet-due guard, the stuck-'sending' sweep, ON DELETE CASCADE,
# the cron job '*/5 * * * *' (Vault, nothing hardcoded, updated in place, guarded skips), idempotent re-apply and the verbatim rollback.
# Usage: bash _docs/task/628-schedule-send.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54629; FAIL=0
MIG="$D/supabase/migrations/250_desk_scheduled_replies.sql"; DOWN="$D/supabase/rollbacks/250_down.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 250_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg628" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg628" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg628" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg628.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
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
for f in $(ls "$S"/mig/*.sql | sort); do
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly, skipped (extension-dependent):$skipped"
for m in 147 181 196 211 215 248; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

# Users: 1 admin, 2 pm, 3 developer, 4 client, 5 super_admin, 6 hr, 7 marketing, 8 pm + Test User, 9 pm (a second author)
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing'),('8','pm'),('9','pm')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('WRQ-CLIENT-6281','Real Co', false), ('WRQ-CLIENT-6282','Test Co', true);
insert into inbox (id, subject, channel, ticket_id, customer_id) values
  ('aaaaaaaa-0000-4000-8000-000000000001','Real ticket','email','TKT-6281','WRQ-CLIENT-6281'),
  ('aaaaaaaa-0000-4000-8000-000000000002','Test ticket','email','TKT-6282','WRQ-CLIENT-6282');
SQL
# is_test_user is service-role only (migration 181's guard)
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
begin; set local role service_role; update profiles set is_test_user = true where id = '00000000-0000-0000-0000-000000000008'; commit;
SQL
REAL=aaaaaaaa-0000-4000-8000-000000000001; TEST=aaaaaaaa-0000-4000-8000-000000000002
U=00000000-0000-0000-0000-00000000000
eq "before: no desk_scheduled_replies" "$(P -c "select to_regclass('public.desk_scheduled_replies') is null")" "t"
# Stub pg_cron and Vault (a local cluster has neither), AFTER the chain.
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.alter_job(j bigint, schedule text default null, command text default null) returns void language sql as $$ update cron.job set schedule = coalesce(alter_job.schedule, job.schedule), command = coalesce(alter_job.command, job.command) where jobid = j $$;
create function cron.unschedule(n text) returns boolean language sql as $$ with d as (delete from cron.job where jobname = n returning 1) select exists (select 1 from d) $$;
create table vault.secrets (name text, decrypted_secret text);
create view vault.decrypted_secrets as select * from vault.secrets;
insert into vault.secrets values ('app_base_url','https://x'),('cron_secret_key','s');
SQL

echo "== apply 250"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/250.err"; then ok "250 applies on the real chain"; else bad "250 applies: $(grep -i error "$S/250.err" | head -3)"; fi
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/250b.err"; then ok "250 re-applies (idempotent)"; else bad "250 re-apply: $(grep -i error "$S/250b.err" | head -3)"; fi
eq "table has RLS on and no delete grant for authenticated" "$(P -c "select relrowsecurity::text from pg_class where oid='public.desk_scheduled_replies'::regclass")|$(P -c "select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name='desk_scheduled_replies' and grantee='authenticated'")" "true|INSERT,SELECT,UPDATE"
eq "anon holds nothing" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='desk_scheduled_replies' and grantee='anon'")" "0"

# run <n> <sql>: run as authenticated user n; prints rows, or ERR:<first error line>
as() {
  local out; out=$(P 2>&1 <<SQL
begin; set local role authenticated; set local test.uid = '${U}$1'; $2; rollback;
SQL
)
  if echo "$out" | grep -q 'ERROR'; then echo "ERR:$(echo "$out" | grep -m1 ERROR | sed 's/ERROR:  //' | cut -c1-200)"; else echo "$out" | grep -v -E '^(BEGIN|ROLLBACK|SET)$' | head -1; fi
}
asanon() { P 2>&1 <<SQL | grep -m1 -o 'permission denied' || echo allowed
begin; set local role anon; $1; rollback;
SQL
}
ROW() { echo "insert into desk_scheduled_replies (inbox_id, created_by, mode, body_html, to_emails, send_at) values ('$1', '${U}$2', 'reply', '<p>hi</p>', '{c@x.com}', now() + interval '2 hours')"; }
# seed: a real-ticket row by user 2 and a test-ticket row by user 8 (as the owner, so RLS doesn't apply)
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, to_emails, send_at) values
 ('bbbbbbbb-0000-4000-8000-000000000001','$REAL','${U}2','reply','<p>real</p>','{c@x.com}', now() + interval '2 hours'),
 ('bbbbbbbb-0000-4000-8000-000000000002','$TEST','${U}8','reply','<p>test</p>','{c@x.com}', now() + interval '2 hours')" >/dev/null

echo "== RLS per role (desk.reply: admin, super_admin and pm yes; developer, hr, marketing, client no)"
for u in "1 admin" "5 super_admin" "2 pm" "9 pm"; do set -- $u
  eq "$2 reads the real-ticket row" "$(as $1 "select count(*) from desk_scheduled_replies where inbox_id='$REAL'")" "1"
  eq "$2 inserts a row on the real ticket" "$(as $1 "$(ROW $REAL $1) returning 1")" "1"
done
for u in "3 developer" "4 client" "6 hr" "7 marketing"; do set -- $u
  eq "$2 reads nothing" "$(as $1 "select count(*) from desk_scheduled_replies")" "0"
  case "$(as $1 "$(ROW $REAL $1)")" in ERR:*row-level*) ok "$2 cannot insert (row-level security)";; *) bad "$2 insert not refused";; esac
  eq "$2 updates nothing" "$(as $1 "with u as (update desk_scheduled_replies set status='cancelled' returning 1) select count(*) from u")" "0"
done
eq "anon is refused" "$(asanon "select count(*) from desk_scheduled_replies")" "permission denied"
case "$(as 2 "$(ROW $REAL 9)")" in ERR:*row-level*) ok "insert guard: created_by must be the caller";; *) bad "created_by spoof accepted";; esac
case "$(as 2 "insert into desk_scheduled_replies (inbox_id, created_by, mode, body_html, send_at, status) values ('$REAL','${U}2','reply','<p>x</p>', now() + interval '2 hours', 'sent')")" in ERR:*row-level*) ok "insert guard: status must be 'scheduled'";; *) bad "status sent accepted on insert";; esac
case "$(as 2 "delete from desk_scheduled_replies")" in ERR:*permission*) ok "authenticated cannot delete (no grant; Cancel is a status)";; *) bad "delete not refused";; esac

echo "== test-data hiding (migration 215 posture)"
eq "a non-test pm sees no row on the test ticket" "$(as 2 "select count(*) from desk_scheduled_replies where inbox_id='$TEST'")" "0"
eq "an admin sees no row on the test ticket either (admins included)" "$(as 1 "select count(*) from desk_scheduled_replies where inbox_id='$TEST'")" "0"
eq "a Test User (pm) sees it" "$(as 8 "select count(*) from desk_scheduled_replies where inbox_id='$TEST'")" "1"
eq "a Test User can schedule on the test ticket" "$(as 8 "$(ROW $TEST 8) returning 1")" "1"
case "$(as 2 "$(ROW $TEST 2)")" in ERR:*row-level*) ok "a non-test pm cannot schedule on the test ticket";; *) bad "non-test pm scheduled on a test ticket";; esac
eq "a Test User sees nothing hidden on the real ticket too (rows still visible)" "$(as 8 "select count(*) from desk_scheduled_replies where inbox_id='$REAL'")" "$(P -c "select count(*) from desk_scheduled_replies where inbox_id='$REAL'")"

echo "== guard trigger (session writers)"
R1=bbbbbbbb-0000-4000-8000-000000000001   # authored by user 2
eq "the author edits body, recipients and time" "$(as 2 "update desk_scheduled_replies set body_html='<p>edited</p>', send_at = now() + interval '3 hours', version = version + 1 returning version")" "2"
case "$(as 9 "update desk_scheduled_replies set body_html='<p>hijack</p>' where id='$R1'")" in ERR:*only\ the\ author*) ok "a non-author cannot edit";; *) bad "non-author edit accepted";; esac
eq "a non-author may cancel (any desk.reply holder)" "$(as 9 "update desk_scheduled_replies set status='cancelled' where id='$R1' returning status")" "cancelled"
case "$(as 2 "update desk_scheduled_replies set created_by='${U}9' where id='$R1'")" in ERR:*not\ editable*) ok "created_by cannot change";; *) bad "created_by change accepted";; esac
case "$(as 2 "update desk_scheduled_replies set inbox_id='$TEST' where id='$R1'")" in ERR:*) ok "inbox_id cannot change";; *) bad "inbox_id change accepted";; esac
case "$(as 2 "update desk_scheduled_replies set mode='forward' where id='$R1'")" in ERR:*not\ editable*) ok "mode cannot change";; *) bad "mode change accepted";; esac
case "$(as 2 "update desk_scheduled_replies set status='sent' where id='$R1'")" in ERR:*only\ delivery*) ok "a session cannot mark a row sent";; *) bad "session set sent";; esac
case "$(as 2 "update desk_scheduled_replies set status='sending' where id='$R1'")" in ERR:*only\ delivery*) ok "a session cannot claim a row (sending)";; *) bad "session set sending";; esac
case "$(as 2 "update desk_scheduled_replies set claimed_at=now() where id='$R1'")" in ERR:*not\ editable*) ok "claimed_at is service-only";; *) bad "claimed_at change accepted";; esac
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, send_at, status) values ('bbbbbbbb-0000-4000-8000-000000000003','$REAL','${U}2','reply','<p>done</p>', now() - interval '1 hour', 'sent')" >/dev/null
R3=bbbbbbbb-0000-4000-8000-000000000003
case "$(as 2 "update desk_scheduled_replies set body_html='<p>late</p>' where id='$R3'")" in ERR:*no\ longer\ scheduled*) ok "a sent row cannot be edited";; *) bad "sent row edit accepted";; esac
case "$(as 2 "update desk_scheduled_replies set status='cancelled' where id='$R3'")" in ERR:*only\ delivery*) ok "a sent row cannot be cancelled";; *) bad "sent row cancel accepted";; esac
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, send_at, status, error) values ('bbbbbbbb-0000-4000-8000-000000000004','$REAL','${U}2','reply','<p>f</p>', now() - interval '1 hour', 'failed', 'x')" >/dev/null
eq "a failed row can be dismissed (cancelled) by any desk.reply holder" "$(as 9 "update desk_scheduled_replies set status='cancelled' where id='bbbbbbbb-0000-4000-8000-000000000004' returning status")" "cancelled"
eq "the service role / owner is unrestricted (delivery writes sending / sent)" "$(P -c "update desk_scheduled_replies set status='sent', claimed_at=now() where id='$R3' returning status")" "sent"

# F1: the forward fields are frozen for the author and everyone else
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, to_emails, forward_message_id, expected_attachments, send_at) values
 ('dddddddd-0000-4000-8000-000000000001','$REAL','${U}2','forward','<p>n</p>','{f@x.com}','0b1c2d3e-0000-4000-8000-000000000001', 2, now() + interval '2 hours')" >/dev/null
FW=dddddddd-0000-4000-8000-000000000001
for who in "2 the author" "9 a non-author"; do set -- $who; n=$1; shift
  case "$(as $n "update desk_scheduled_replies set forward_message_id=null where id='$FW'")" in ERR:*not\ editable*) ok "F1: $* cannot change forward_message_id";; *) bad "F1: $* changed forward_message_id";; esac
  case "$(as $n "update desk_scheduled_replies set expected_attachments=0 where id='$FW'")" in ERR:*not\ editable*) ok "F1: $* cannot change expected_attachments";; *) bad "F1: $* changed expected_attachments";; esac
done
eq "F1: the author can still edit the note and time of a forward" "$(as 2 "update desk_scheduled_replies set body_html='<p>n2</p>', version = version + 1 where id='$FW' returning version")" "2"
eq "F1: delivery (service role / owner) may still set them" "$(P -c "update desk_scheduled_replies set expected_attachments=1 where id='$FW' returning expected_attachments")" "1"
# F4: delivery releases a claim it cannot use (ticket lookup failed) back to 'scheduled'
P -c "update desk_scheduled_replies set status='sending', claimed_at=now() where id='$FW'" >/dev/null
eq "F4: delivery can release a 'sending' claim back to 'scheduled' (claimed_at cleared)" "$(P -c "update desk_scheduled_replies set status='scheduled', claimed_at=null where id='$FW' and status='sending' returning status||':'||coalesce(claimed_at::text,'null')")" "scheduled:null"
eq "F4: a released row is claimable again by the cron" "$(P -c "update desk_scheduled_replies set send_at = now() - interval '1 minute' where id='$FW'; update desk_scheduled_replies set status='sending', claimed_at=now() where id='$FW' and status='scheduled' and send_at <= now() returning id" | grep -c dddddddd)" "1"
P -c "delete from desk_scheduled_replies where id='$FW'" >/dev/null

echo "== atomic claim"
P -c "delete from desk_scheduled_replies" >/dev/null
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, send_at) values
 ('cccccccc-0000-4000-8000-000000000001','$REAL','${U}2','reply','<p>due</p>', now() - interval '1 minute'),
 ('cccccccc-0000-4000-8000-000000000002','$REAL','${U}2','reply','<p>future</p>', now() + interval '1 hour')" >/dev/null
CLAIM() { echo "update desk_scheduled_replies set status='sending', claimed_at=now() where id='$1' and status='scheduled' $2 returning id"; }
eq "claim 1: the first delivery wins" "$(P -c "$(CLAIM cccccccc-0000-4000-8000-000000000001 "and version = 1 and send_at <= now()")" | head -1)" "cccccccc-0000-4000-8000-000000000001"
eq "claim 2: the second delivery of the same row gets nothing" "$(P -c "$(CLAIM cccccccc-0000-4000-8000-000000000001 "and version = 1 and send_at <= now()")" | wc -l | tr -d ' ')" "0"
eq "not due yet: QStash/cron claim gets nothing" "$(P -c "$(CLAIM cccccccc-0000-4000-8000-000000000002 "and send_at <= now()")" | wc -l | tr -d ' ')" "0"
P -c "update desk_scheduled_replies set version = 2 where id='cccccccc-0000-4000-8000-000000000002'" >/dev/null
eq "stale QStash delivery (version 1 after an edit to 2) gets nothing, even when forced due" "$(P -c "update desk_scheduled_replies set send_at = now() - interval '1 second' where id='cccccccc-0000-4000-8000-000000000002'; $(CLAIM cccccccc-0000-4000-8000-000000000002 "and version = 1 and send_at <= now()")" | grep -c cccccccc)" "0"
eq "the current version claims it" "$(P -c "$(CLAIM cccccccc-0000-4000-8000-000000000002 "and version = 2 and send_at <= now()")" | head -1)" "cccccccc-0000-4000-8000-000000000002"
# two racing deliveries, each its own psql process holding a conditional update on the same row
P -c "insert into desk_scheduled_replies (id, inbox_id, created_by, mode, body_html, send_at) values ('cccccccc-0000-4000-8000-000000000003','$REAL','${U}2','reply','<p>race</p>', now() - interval '1 minute')" >/dev/null
for i in 1 2 3 4 5 6; do
  ( P -c "$(CLAIM cccccccc-0000-4000-8000-000000000003 "and send_at <= now()")" > "$S/race.$i" 2>&1 ) &
done
wait
eq "six racing deliveries: exactly one wins" "$(cat "$S"/race.* | grep -c cccccccc-0000-4000-8000-000000000003)" "1"
echo "== stuck 'sending' sweep (never re-claimed, only failed)"
P -c "update desk_scheduled_replies set claimed_at = now() - interval '16 minutes' where id='cccccccc-0000-4000-8000-000000000001'" >/dev/null
eq "the sweep fails a row stuck 16 min and leaves a fresh one" "$(P -c "update desk_scheduled_replies set status='failed', error='interrupted' where status='sending' and claimed_at < now() - interval '15 minutes' returning id" | wc -l | tr -d ' ')|$(P -c "select count(*) from desk_scheduled_replies where status='sending'")" "1|2"
echo "== cascade"
eq "deleting the ticket removes its scheduled rows" "$(P -c "delete from inbox where id='$REAL'; select count(*) from desk_scheduled_replies where inbox_id='$REAL'")" "0"

echo "== cron job"
eq "cron: one job, */5 * * * *" "$(P -c "select count(*)||','||min(schedule) from cron.job where jobname='desk-scheduled-replies'")" "1,*/5 * * * *"
eq "cron: URL and secret from Vault, nothing hardcoded" "$(P -c "select (command like '%/api/cron/desk-scheduled-replies%' and command like '%app_base_url%' and command like '%cron_secret_key%' and command !~ 'https?://')::text from cron.job where jobname='desk-scheduled-replies'")" "true"
P -c "update cron.job set schedule='0 0 * * *' where jobname='desk-scheduled-replies'" >/dev/null; P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "cron: re-apply fixes the schedule in place (still one job)" "$(P -c "select count(*)||','||min(schedule) from cron.job where jobname='desk-scheduled-replies'")" "1,*/5 * * * *"
echo "== guarded cron"
P -c "delete from cron.job" >/dev/null; P -c "delete from vault.secrets" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/n1.err"; eq "no Vault secrets: NOTICE, no job, migration still commits" "$(grep -c 'Vault secrets app_base_url' "$S/n1.err")|$(P -c "select count(*) from cron.job")|$(P -c "select to_regclass('public.desk_scheduled_replies') is not null")" "1|0|t"
P -c "insert into vault.secrets values ('app_base_url','https://x'),('cron_secret_key','s')" >/dev/null; P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "secrets back: re-apply schedules it" "$(P -c "select count(*) from cron.job where jobname='desk-scheduled-replies'")" "1"

echo "== rollback (supabase/rollbacks/250_down.sql)"
P -c "insert into desk_scheduled_replies (inbox_id, created_by, mode, body_html, send_at) values ('$TEST','${U}8','reply','<p>x</p>', now() + interval '2 hours')" >/dev/null
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/rb.err"; then ok "rollback runs"; else bad "rollback: $(head -3 "$S/rb.err")"; fi
eq "rollback: table, guard function and cron job gone; the inbox untouched" "$(P -c "select (to_regclass('public.desk_scheduled_replies') is null)::text||','||(select count(*) from pg_proc where proname='desk_scheduled_replies_guard')||','||(select count(*) from cron.job where jobname='desk-scheduled-replies')||','||(select count(*) from inbox)")" "true,0,0,1"
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1; then ok "rollback is idempotent"; else bad "rollback second run failed"; fi
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/250c.err"; then ok "250 applies again after the rollback"; else bad "250 after rollback: $(grep -i error "$S/250c.err" | head -3)"; fi

[ "$FAIL" = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
