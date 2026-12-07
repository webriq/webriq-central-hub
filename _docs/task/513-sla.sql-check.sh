#!/usr/bin/env bash
# Task 513 - real-chain check for migration 218 (sla_policies + first_response_at stamped from Hub replies) on a throwaway local
# Postgres 17 (loopback TCP) built from the REAL migration chain (supabase/migrations/001-217; the few migrations needing
# pg_cron / vector / vault fail and are skipped - none touch inbox, inbox_messages or the permissions tables).
# Proves: D3 seed + RLS; first PUBLIC STAFF message stamps once; internal / client / system / llm_draft / Zoho Desk (zohoSource) don't;
# the Sent-folder ingest (zoho-mail-sent) DOES (decided by Allen 2026-12-07), flip = one WHEN line; keep-earliest (null or later never
# replaces, earlier wins) incl. poll-style upserts; coexistence with 211's guard + SECURITY DEFINER stamp; every priority has a policy;
# grants (564); idempotent re-apply; verbatim rollback; applies without 215.
# Usage: bash _docs/task/513-sla.sql-check.sh <fresh-scratch-dir>  (Postgres 17 at /opt/homebrew/opt/postgresql@17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"
PORT=54518; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg513" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg513" -U "$(whoami)" >/dev/null 2>&1 || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg513" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg513.log" -w start >/dev/null
PD() { local db=$1; shift; PGTZ=UTC $B/psql -h 127.0.0.1 -p $PORT -d "$db" -X -qAt "$@"; }
P() { PD postgres "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }

# ── 1. Supabase stand-ins + the real chain, in stages (template databases keep it cheap) ──
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin; create role authenticator login noinherit;
create database t195;
SQL
PD t195 -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL'
create schema extensions; create schema auth; create schema storage; create schema realtime; create schema vault; create schema graphql;
create extension if not exists pgcrypto schema extensions; create extension if not exists "uuid-ossp" schema extensions;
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
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL
applied=0; skipped=""
for f in $(ls "$M"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  [ "$n" -gt 195 ] && break
  if PD t195 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $n"; fi
done
echo "001-195: $applied applied cleanly, skipped (extension-dependent):$skipped"
for db in main no215 flip; do P -c "create database $db template t195" >/dev/null; done
DB=main; Q() { PD $DB "$@"; }
# main = the whole chain below 218 (incl. 215 and 216, and 217 when present); no215 = without 215; flip = like main (for the one-line flip proof)
for f in $(ls "$M"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  { [ "$n" -le 195 ] || [ "$n" -ge 218 ]; } && continue
  Q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$S/err-$n.txt" || skipped="$skipped $n"
  PD flip -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1
  [ "$n" != "215" ] && PD no215 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1
done
echo "196-217 applied (skipped so far:$skipped)"
for rel in inbox inbox_messages profiles role_permissions; do
  eq "real chain has $rel" "$(Q -c "select count(*) from pg_class where relname='$rel' and relkind='r'")" "1"
done
eq "211 applied (inbox_guard_update present)" "$(Q -c "select count(*) from pg_trigger where tgname='inbox_guard_update'")" "1"
eq "215 applied in main (is_test_inbox)" "$(Q -c "select count(*) from pg_proc where proname='is_test_inbox'")" "1"
eq "215 absent in no215" "$(PD no215 -c "select count(*) from pg_proc where proname='is_test_inbox'")" "0"
eq "no sla_policies before 218" "$(Q -c "select count(*) from pg_class where relname='sla_policies'")" "0"

# ── 2. Fixtures (superuser) ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_PM=00000000-0000-0000-0000-0000000000a3; U_D1=00000000-0000-0000-0000-0000000000d1
U_HR=00000000-0000-0000-0000-0000000000b2; U_MK=00000000-0000-0000-0000-0000000000b1; U_CL=00000000-0000-0000-0000-0000000000b3
fixtures() { cat <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_PM','pm@x'),('$U_D1','d1@x'),('$U_HR','hr@x'),('$U_MK','mk@x'),('$U_CL','cl@x') on conflict do nothing;
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9101','Real Co') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id='$U_D1';
update profiles set role='hr' where id='$U_HR'; update profiles set role='marketing' where id='$U_MK'; update profiles set role='client', customer_id='WRQ-CLIENT-9101' where id='$U_CL';
insert into inbox (id, subject, status, priority, channel, requester_email, created_at) values
 ('a0000000-0000-0000-0000-000000000001','A: stamps once','open','normal','email','c@x','2026-11-01 00:00:00+00'),
 ('a0000000-0000-0000-0000-000000000002','B: never stamped','open','high','email','c@x','2026-11-01 00:00:00+00'),
 ('a0000000-0000-0000-0000-000000000003','C: backdated','open','low','email','c@x','2026-11-01 00:00:00+00'),
 ('a0000000-0000-0000-0000-000000000004','D: mail ingest','open','critical','email','c@x','2026-11-01 00:00:00+00'),
 ('a0000000-0000-0000-0000-000000000005','E: definer','open','normal','email','c@x','2026-11-01 00:00:00+00'),
 ('a0000000-0000-0000-0000-000000000006','F: guard','open','normal','email','c@x','2026-11-01 00:00:00+00');
create function public.t_run(uid uuid, stmt text) returns text language plpgsql as \$\$
declare n int; res text;
begin
  begin
    perform set_config('test.uid', coalesce(uid::text, ''), true);
    set local role authenticated;
    execute stmt; get diagnostics n = row_count;
    res := 'rows=' || n;
    raise exception 'T_UNDO';
  exception when others then
    if sqlerrm = 'T_UNDO' then return res; end if;
    return 'ERR:' || sqlstate;
  end;
end \$\$;
create function public.t_seq(uid uuid, role_name text, stmts text[]) returns text language plpgsql as \$\$
declare res text; i int;
begin
  begin
    perform set_config('test.uid', coalesce(uid::text, ''), true);
    execute 'set local role ' || quote_ident(role_name);
    for i in 1 .. array_length(stmts, 1) - 1 loop execute stmts[i]; end loop;
    execute stmts[array_length(stmts, 1)] into res;
    raise exception 'T_UNDO';
  exception when others then
    if sqlerrm = 'T_UNDO' then return coalesce(res, ''); end if;
    return 'ERR:' || sqlstate;
  end;
end \$\$;
SQL
}
fixtures | Q -v ON_ERROR_STOP=1 >/dev/null 2>"$S/err-fixtures.txt"
[ -s "$S/err-fixtures.txt" ] && { echo "fixtures failed:"; cat "$S/err-fixtures.txt"; exit 1; }
fixtures | PD no215 -v ON_ERROR_STOP=1 >/dev/null 2>&1
fixtures | PD flip -v ON_ERROR_STOP=1 >/dev/null 2>&1
IA=a0000000-0000-0000-0000-000000000001; IB=a0000000-0000-0000-0000-000000000002; IC=a0000000-0000-0000-0000-000000000003
ID=a0000000-0000-0000-0000-000000000004; IE=a0000000-0000-0000-0000-000000000005; IF=a0000000-0000-0000-0000-000000000006
FR() { Q -c "select coalesce(first_response_at::text,'null') from inbox where id='$1'"; }
# msg <inbox> <author> <visibility> <created_at> [source_meta-json]
msg() { local sm="${5:-}"; [ -z "$sm" ] && sm='{}'; echo "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at, source_meta) values ('$1','$2','$3','m','$4','$sm'::jsonb)"; }
ins() { Q -v ON_ERROR_STOP=1 -c "$(msg "$@")" >/dev/null 2>>"$S/err-ins.txt" || bad "insert failed: $*"; }
# seq <uid|null> <role> <stmt>... : last stmt is a select returning text
SEQ() { local uid=$1 role=$2; shift 2; local arr="" s; for s in "$@"; do arr="${arr:+$arr,}\$s\$$s\$s\$"; done; local u="null"; [ "$uid" != "null" ] && u="'$uid'"; Q -c "select t_seq($u,'$role',array[$arr])"; }
R() { Q -c "select t_run('$1', \$q\$$2\$q\$)"; }

eq "before 218: nothing stamps" "$(ins $IA staff public '2026-12-01 10:00:00+00'; FR $IA)" "null"
Q -c "delete from inbox_messages where inbox_id='$IA'" >/dev/null

ORIG_POL=$(Q -c "select coalesce(with_check,'') from pg_policies where policyname='inbox_messages_client_insert'")
eq "pre-218: inbox_messages_client_insert has no author_type check" "$(echo "$ORIG_POL" | grep -c author_type)" "0"
# ── 3. Apply 218 ──
Q -v ON_ERROR_STOP=1 -f "$M/218_sla_first_response.sql" >/dev/null 2>"$S/err-218.txt" && ok "218 applies on the real chain" || { bad "218 failed: $(cat "$S/err-218.txt")"; exit 1; }

# ── 4. sla_policies: seed (D3 + R1 window), constraints, RLS ──
eq "seed: the four D3 rows" "$(Q -c "select string_agg(severity||':'||response_value||' '||response_unit||'/'||resolution_value||' '||resolution_unit, ' | ' order by case severity when 'critical' then 1 when 'high' then 2 when 'normal' then 3 else 4 end) from sla_policies")" "critical:60 window_minutes/240 window_minutes | high:240 window_minutes/1 business_days | normal:1 business_days/3 business_days | low:1 business_days/5 business_days"
eq "seed: every row has the R1 window 07:00-19:00 Asia/Manila" "$(Q -c "select string_agg(distinct window_start||'-'||window_end||' '||timezone, ',') from sla_policies")" "07:00:00-19:00:00 Asia/Manila"
eq "constraint: unknown severity refused" "$(Q -v ON_ERROR_STOP=0 -c "insert into sla_policies (severity, response_value, response_unit, resolution_value, resolution_unit) values ('urgent',1,'window_minutes',1,'window_minutes')" 2>&1 | grep -c 'violates check constraint')" "1"
eq "constraint: bad unit refused" "$(Q -v ON_ERROR_STOP=0 -c "insert into sla_policies (severity, response_value, response_unit, resolution_value, resolution_unit) values ('low',1,'hours',1,'window_minutes')" 2>&1 | grep -c 'violates check constraint')" "1"
eq "constraint: zero value refused" "$(Q -v ON_ERROR_STOP=0 -c "update sla_policies set response_value=0 where severity='low'" 2>&1 | grep -c 'violates check constraint')" "1"
eq "RLS read: admin, pm, developer, hr, marketing read the 4 rows" "$(for u in $U_ADM $U_PM $U_D1 $U_HR $U_MK; do SEQ $u authenticated 'select count(*)::text from sla_policies'; done | tr '\n' ' ')" "4 4 4 4 4 "
eq "RLS read: client reads nothing" "$(SEQ $U_CL authenticated 'select count(*)::text from sla_policies')" "0"
eq "RLS read: anon is refused (no grant)" "$(SEQ null anon 'select count(*)::text from sla_policies')" "ERR:42501"
eq "RLS write: pm, developer, hr, marketing, client can't update or insert" "$(for u in $U_PM $U_D1 $U_HR $U_MK $U_CL; do R $u "update sla_policies set response_value=99"; R $u "insert into sla_policies (severity, response_value, response_unit, resolution_value, resolution_unit) values ('low',1,'window_minutes',1,'window_minutes')"; done | sort -u | tr '\n' ' ')" "ERR:42501 rows=0 "
eq "RLS write: admin updates one row" "$(R $U_ADM "update sla_policies set response_value=45 where severity='critical'")" "rows=1"

# ── 5. Stamp from Hub replies ──
ins $IB client public '2026-12-01 09:00:00+00'
ins $IB staff internal '2026-12-01 09:05:00+00'
ins $IB system public '2026-12-01 09:06:00+00'
ins $IB llm_draft public '2026-12-01 09:07:00+00'
ins $IB staff public '2026-12-01 09:08:00+00' '{"zohoSource":"thread"}'
ins $IB staff public '2026-12-01 09:09:00+00' '{"zohoSource":"comment"}'
eq "client / internal note / system / llm_draft / Zoho Desk thread / Zoho Desk comment don't stamp" "$(FR $IB)" "null"
ins $IA client public '2026-12-01 09:00:00+00'
ins $IA staff internal '2026-12-01 09:30:00+00'
eq "A: still null after a client message and an internal note" "$(FR $IA)" "null"
ins $IA staff public '2026-12-01 10:00:00+00'
eq "A: the first public staff reply stamps its created_at" "$(FR $IA)" "2026-12-01 10:00:00+00"
ins $IA staff public '2026-12-01 11:00:00+00'
eq "A: a second public staff reply leaves it" "$(FR $IA)" "2026-12-01 10:00:00+00"
ins $IA client public '2026-12-01 12:00:00+00'; ins $IA staff internal '2026-12-01 08:00:00+00'
eq "A: a later client message / an earlier internal note don't move it" "$(FR $IA)" "2026-12-01 10:00:00+00"
ins $IC staff public '2026-12-02 12:00:00+00'
eq "C: stamped from the first insert" "$(FR $IC)" "2026-12-02 12:00:00+00"
ins $IC staff public '2026-12-02 15:00:00+00'
eq "C: a later message does not replace it" "$(FR $IC)" "2026-12-02 12:00:00+00"
ins $IC staff public '2026-12-02 09:00:00+00'
eq "C: an EARLIER backdated message wins (out-of-order insert)" "$(FR $IC)" "2026-12-02 09:00:00+00"
ins $ID staff public '2026-12-03 08:00:00+00' '{"source":"zoho-mail-sent","contentType":"text/html"}'
eq "D: a zoho-mail-sent staff public message STAMPS (decided by Allen 2026-12-07)" "$(FR $ID)" "2026-12-03 08:00:00+00"
eq "D: a zohoSource (Zoho Desk) staff public message does not stamp (a fresh row stays null)" "$(ins $IF staff public '2026-12-03 07:00:00+00' '{"zohoSource":"thread"}'; FR $IF)" "null"

# ── 5b. Anti-gaming: a user session counts at now(); only no-session inserts keep their created_at; never before the ticket ──
Q -c "insert into inbox (id, subject, status, priority, channel, requester_email, created_at) values ('a0000000-0000-0000-0000-0000000000a7','G: gaming','open','normal','email','c@x','2026-12-01 00:00:00+00'),('a0000000-0000-0000-0000-0000000000a8','H: clamp','open','normal','email','c@x','2026-12-02 00:00:00+00')" >/dev/null
IG=a0000000-0000-0000-0000-0000000000a7; IH=a0000000-0000-0000-0000-0000000000a8
Q -c "insert into role_permissions (role, action, scope) values ('developer','desk.reply','all'),('developer','desk.view_inbox','all') on conflict (role, action) do update set scope=excluded.scope" >/dev/null
eq "can authenticated insert a backdated inbox_messages row at all? yes (211 policy has no created_at check)" "$(SEQ $U_D1 authenticated "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IG','staff','public','x','2020-01-01 00:00:00+00')" "select count(*)::text from inbox_messages where inbox_id='$IG'")" "1"
eq "gaming: a developer session inserting a BACKDATED public message stamps now(), not the backdated time" "$(SEQ $U_D1 authenticated "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IG','staff','public','x','2020-01-01 00:00:00+00')" "select (first_response_at > now() - interval '1 minute' and first_response_at <= now())::text from inbox where id='$IG'")" "true"
eq "gaming: the same backdated insert via service_role (no session) keeps its created_at (clamped to the ticket's created_at)" "$(SEQ null service_role "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IG','staff','public','x','2026-12-01 05:00:00+00')" "select first_response_at::text from inbox where id='$IG'")" "2026-12-01 05:00:00+00"
eq "service-role backdated insert still LOWERS an existing stamp" "$(SEQ null service_role "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IG','staff','public','x','2026-12-03 00:00:00+00')" "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IG','staff','public','x','2026-12-01 02:00:00+00')" "select first_response_at::text from inbox where id='$IG'")" "2026-12-01 02:00:00+00"
eq "clamp: an ingest time before inbox.created_at is clamped to the ticket's created_at" "$(SEQ null service_role "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at, source_meta) values ('$IH','staff','public','x','2020-01-01 00:00:00+00','{\"source\":\"zoho-mail-sent\"}')" "select first_response_at::text from inbox where id='$IH'")" "2026-12-02 00:00:00+00"
Q -c "delete from role_permissions where role='developer' and action in ('desk.reply','desk.view_inbox')" >/dev/null

# ── 5c. QA 9a/9c/9d: client-forged staff messages, direct thread inserts with a stamp, internal -> public flips ──
U_CL2=$U_CL
Q -c "insert into inbox (id, subject, status, priority, channel, requester_email, customer_id, created_at) values ('a0000000-0000-0000-0000-0000000000c1','K: client thread','open','normal','email','c@x','WRQ-CLIENT-9101','2026-11-01 00:00:00+00')" >/dev/null
IK=a0000000-0000-0000-0000-0000000000c1
CINS() { echo "insert into inbox_messages (inbox_id, author_type, author_id, visibility, body) values ('$IK','$1',$2,'$3','x')"; }
eq "9d: a client inserting author_type='staff' on its own thread is refused" "$(R $U_CL "$(CINS staff null public)")" "ERR:42501"
eq "9d: a normal client message still works (and does not stamp)" "$(SEQ $U_CL authenticated "$(CINS client null public)" "select coalesce(first_response_at::text,'null') from inbox where id='$IK'")" "null"
eq "9d: the client message lands: rows=1" "$(R $U_CL "$(CINS client null public)")" "rows=1"
eq "9d: author_id = the client's own id is allowed" "$(R $U_CL "$(CINS client "'$U_CL'" public)")" "rows=1"
eq "9d: author_id set to a STAFF user's id is refused (it was settable before)" "$(R $U_CL "$(CINS client "'$U_PM'" public)")" "ERR:42501"
eq "9d: a client internal message and a message on another customer's thread are still refused" "$(R $U_CL "$(CINS client null internal)") $(R $U_CL "insert into inbox_messages (inbox_id, author_type, visibility, body) values ('$IB','client','public','x')")" "ERR:42501 ERR:42501"
eq "9d: a client 'system'/'llm_draft' message is refused too" "$(R $U_CL "$(CINS system null public)") $(R $U_CL "$(CINS llm_draft null public)")" "ERR:42501 ERR:42501"
# defense in depth: even with a permissive policy, a client session can't stamp
Q -c "create policy tmp_client_any on inbox_messages for insert to authenticated with check (true)" >/dev/null
eq "9d defense: with the policy hole re-opened, the stamp still ignores a client session" "$(SEQ $U_CL authenticated "$(CINS staff null public)" "select coalesce(first_response_at::text,'null') from inbox where id='$IK'")" "null"
eq "9d defense: the same insert by a pm session still stamps (the guard is client/unknown only)" "$(SEQ $U_PM authenticated "insert into inbox_messages (inbox_id, author_type, author_id, visibility, body) values ('$IK','staff','$U_PM','public','x')" "select (first_response_at is not null)::text from inbox where id='$IK'")" "true"
Q -c "drop policy tmp_client_any on inbox_messages" >/dev/null
NEWP=$(Q -c "select with_check from pg_policies where policyname='inbox_messages_client_insert'")
eq "policy text: the new with_check = the old one plus author_type / author_id, nothing removed" "$(echo "$NEWP" | grep -c "author_type = 'client'") $(echo "$NEWP" | grep -c "author_id = .*uid()") $(echo "$NEWP" | grep -c "get_my_role() = 'client'.*visibility = 'public'") $(echo "$NEWP" | grep -c "customer_id = get_my_customer_id()")" "1 1 1 1"
# 9c: a session thread insert can't carry a stamp
INSTHR="insert into inbox (id, subject, status, priority, channel, requester_email, first_response_at) values ('a0000000-0000-0000-0000-0000000000c2','pm thread','open','normal','email','c@x','2026-01-01 00:00:00+00')"
eq "9c: a pm session inserting a thread with first_response_at set gets null" "$(SEQ $U_PM authenticated "$INSTHR" "select coalesce(first_response_at::text,'null') from inbox where id='a0000000-0000-0000-0000-0000000000c2'")" "null"
eq "9c: service_role (trusted) keeps its first_response_at on insert" "$(SEQ null service_role "$INSTHR" "select first_response_at::text from inbox where id='a0000000-0000-0000-0000-0000000000c2'")" "2026-01-01 00:00:00+00"
eq "9c: a session insert without the column is unaffected" "$(R $U_PM "insert into inbox (subject, status, priority, channel, requester_email) values ('plain','open','normal','email','c@x')")" "rows=1"
eq "9c: BEFORE INSERT order (clear trigger before trg_generate_ticket_id)" "$(Q -c "select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='public.inbox'::regclass and not tgisinternal and tgtype & 2 = 2 and tgtype & 4 = 4")" "inbox_clear_first_response_insert < trg_generate_ticket_id"
# 9a: flipping internal -> public
Q -c "insert into inbox (id, subject, status, priority, channel, requester_email, created_at) values ('a0000000-0000-0000-0000-0000000000f2','L: flip','open','normal','email','c@x','2019-01-01 00:00:00+00')" >/dev/null
IL=a0000000-0000-0000-0000-0000000000f2
ins $IL staff internal '2020-01-01 00:00:00+00'
ins $IL client internal '2020-01-02 00:00:00+00'
ins $IL staff internal '2020-01-03 00:00:00+00' '{"zohoSource":"comment"}'
eq "9a: internal messages (staff, client, Zoho Desk comment) don't stamp" "$(FR $IL)" "null"
Q -c "update inbox_messages set visibility='public' where inbox_id='$IL' and author_type='client'" >/dev/null
Q -c "update inbox_messages set visibility='public' where inbox_id='$IL' and source_meta ? 'zohoSource'" >/dev/null
eq "9a: flipping a client message or a Zoho Desk comment to public doesn't stamp" "$(FR $IL)" "null"
Q -c "update inbox_messages set body='edit' where inbox_id='$IL' and author_type='staff' and visibility='internal' and not (source_meta ? 'zohoSource')" >/dev/null
eq "9a: editing a staff internal note (no visibility change) doesn't stamp" "$(FR $IL)" "null"
Q -c "update inbox_messages set visibility='public' where inbox_id='$IL' and author_type='staff' and not (source_meta ? 'zohoSource')" >/dev/null
eq "9a: flipping a staff internal note to public stamps now(), not its 2020 created_at" "$(Q -c "select (first_response_at > now() - interval '1 minute' and first_response_at <= now())::text from inbox where id='$IL'")" "true"
eq "9a: via a pm session too (update policy allows it)" "$(SEQ $U_PM authenticated "update inbox_messages set visibility='public' where inbox_id='$IB' and author_type='staff' and visibility='internal'" "select (first_response_at is not null)::text from inbox where id='$IB'")" "true"

# ── 6. Keep-earliest vs direct and poll-style writes (service_role, as adminClient) ──
eq "service_role: setting it to null keeps the stamp" "$(SEQ null service_role "update inbox set first_response_at=null where id='$IA'" "select first_response_at::text from inbox where id='$IA'")" "2026-12-01 10:00:00+00"
eq "service_role: setting a LATER time keeps the stamp" "$(SEQ null service_role "update inbox set first_response_at='2026-12-05 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'")" "2026-12-01 10:00:00+00"
eq "service_role: setting an EARLIER time wins" "$(SEQ null service_role "update inbox set first_response_at='2026-11-30 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'")" "2026-11-30 00:00:00+00"
eq "a row with no stamp can still be set by a writer" "$(SEQ null service_role "update inbox set first_response_at='2026-12-04 00:00:00+00' where id='$IB'" "select first_response_at::text from inbox where id='$IB'")" "2026-12-04 00:00:00+00"
Q -v ON_ERROR_STOP=1 -c "insert into inbox (id, external_id, subject, status, priority, channel, requester_email, created_at) values ('a0000000-0000-0000-0000-0000000000f1','ZD-1','poll row','open','normal','email','c@x','2026-11-01 00:00:00+00')" >/dev/null 2>"$S/err-ext.txt" || bad "external_id insert failed: $(head -2 "$S/err-ext.txt")"
ins a0000000-0000-0000-0000-0000000000f1 staff public '2026-12-06 07:00:00+00'
UPS="insert into inbox (external_id, subject, status, priority, channel, requester_email, first_response_at) values ('ZD-1','poll row','open','high','email','c@x', %s) on conflict (external_id) do update set subject=excluded.subject, status=excluded.status, priority=excluded.priority, first_response_at=excluded.first_response_at"
eq "poll upsert with first_response_at = null can't clear the stamp (other columns still update)" "$(SEQ null service_role "$(printf "$UPS" null)" "select first_response_at::text || ' ' || priority from inbox where external_id='ZD-1'")" "2026-12-06 07:00:00+00 high"
eq "poll upsert with a LATER Zoho customerResponseTime can't overwrite it" "$(SEQ null service_role "$(printf "$UPS" "'2026-12-09 00:00:00+00'")" "select first_response_at::text from inbox where external_id='ZD-1'")" "2026-12-06 07:00:00+00"
eq "poll insert of a fresh row without the column leaves null" "$(SEQ null service_role "insert into inbox (external_id, subject, status, priority, channel, requester_email) values ('ZD-2','n','open','low','email','c@x')" "select coalesce(first_response_at::text,'null') from inbox where external_id='ZD-2'")" "null"

# ── 6b. 511 (migration 217, status_events): first_response_at changes write no status event ──
eq "217 applied (status_events present)" "$(Q -c "select count(*) from pg_class where relname='status_events' and relkind='r'")" "1"
EV0=$(Q -c "select count(*) from status_events where entity_type='inbox' and entity_id='$IA'")
eq "217 logged the inbox insert (fixture sanity: at least 1 event)" "$([ "$EV0" -ge 1 ] && echo yes || echo no)" "yes"
Q -v ON_ERROR_STOP=1 -c "update inbox set first_response_at='2026-11-20 00:00:00+00' where id='$IA'" >/dev/null
Q -v ON_ERROR_STOP=1 -c "update inbox set first_response_at=null where id='$IA'" >/dev/null
ins $IA staff public '2026-11-19 00:00:00+00'
eq "a first_response_at-only update and a stamping reply write no status_events row" "$(Q -c "select count(*) from status_events where entity_type='inbox' and entity_id='$IA'")" "$EV0"
eq "(the stamp did move it: earlier reply wins)" "$(FR $IA)" "2026-11-19 00:00:00+00"
eq "a status change still logs one event (217 untouched)" "$(Q -c "update inbox set status='on_hold' where id='$IA'; select count(*) from status_events where entity_type='inbox' and entity_id='$IA'" | tail -1)" "$((EV0 + 1))"
Q -c "update inbox set status='open' where id='$IA'" >/dev/null

# ── 7. Coexistence with 211's guard ──
eq "trigger order: inbox_guard_update < inbox_keep_first_response < trg_generate_ticket_id (BEFORE UPDATE, name order)" "$(Q -c "select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='public.inbox'::regclass and not tgisinternal and tgtype & 2 = 2 and tgtype & 16 = 16")" "inbox_guard_update < inbox_keep_first_response"
eq "trg_generate_ticket_id is insert-only" "$(Q -c "select ((tgtype & 16) = 0)::text from pg_trigger where tgname='trg_generate_ticket_id' and tgrelid='public.inbox'::regclass")" "true"
Q -c "insert into role_permissions (role, action, scope) values ('developer','desk.reply','all'),('developer','desk.set_status','none'),('developer','desk.view_inbox','all') on conflict (role, action) do update set scope=excluded.scope" >/dev/null
DEVINS="insert into inbox_messages (inbox_id, author_type, author_id, visibility, body, created_at) values ('$IE','staff','$U_D1','public','hi','2026-12-07 06:00:00+00')"
eq "definer: a developer with desk.reply but without desk.set_status replies; the stamp lands (at now(): a user session)" "$(SEQ $U_D1 authenticated "$DEVINS" "select (first_response_at > now() - interval '1 minute')::text from inbox where id='$IE'")" "true"
eq "the same developer can't change first_response_at or status directly (211 guard still bites)" "$(R $U_D1 "update inbox set first_response_at='2026-12-01 00:00:00+00' where id='$IF'") $(R $U_D1 "update inbox set status='closed' where id='$IF'")" "ERR:42501 ERR:42501"
Q -c "update role_permissions set scope='all' where role='developer' and action='desk.set_status'" >/dev/null
eq "with desk.set_status the developer's direct write passes 211's guard but is DISCARDED here (earlier / later / from null: unchanged)" "$(SEQ $U_D1 authenticated "update inbox set first_response_at='2026-01-01 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'") $(SEQ $U_D1 authenticated "update inbox set first_response_at='2026-12-30 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'") $(SEQ $U_D1 authenticated "update inbox set first_response_at='2026-01-01 00:00:00+00' where id='$IF'" "select coalesce(first_response_at::text,'null') from inbox where id='$IF'")" "2026-11-19 00:00:00+00 2026-11-19 00:00:00+00 null"
Q -c "delete from role_permissions where role='developer' and action in ('desk.reply','desk.set_status','desk.view_inbox')" >/dev/null
eq "a pm status update on a stamped row works and leaves the stamp" "$(SEQ $U_PM authenticated "update inbox set status='on_hold' where id='$IA'" "select first_response_at::text from inbox where id='$IA'")" "2026-11-19 00:00:00+00"

# ── 7b. PMs and admins can't edit their own SLA input (direct session writes are discarded silently) ──
for who in "$U_PM:pm" "$U_ADM:admin"; do
  u=${who%%:*}; n=${who##*:}
  eq "$n direct UPDATE earlier / later / from null: first_response_at unchanged" "$(SEQ $u authenticated "update inbox set first_response_at='2026-01-01 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'") $(SEQ $u authenticated "update inbox set first_response_at='2026-12-30 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'") $(SEQ $u authenticated "update inbox set first_response_at='2026-01-01 00:00:00+00' where id='$IF'" "select coalesce(first_response_at::text,'null') from inbox where id='$IF'")" "2026-11-19 00:00:00+00 2026-11-19 00:00:00+00 null"
  eq "$n PATCH carrying first_response_at still saves its other columns (no error)" "$(SEQ $u authenticated "update inbox set first_response_at='2026-01-01 00:00:00+00', subject='patched' where id='$IA'" "select subject || ' ' || first_response_at::text from inbox where id='$IA'")" "patched 2026-11-19 00:00:00+00"
  eq "$n reply: the stamp lands (at now())" "$(SEQ $u authenticated "insert into inbox_messages (inbox_id, author_type, author_id, visibility, body) values ('$IF','staff','$u','public','hi')" "select (first_response_at > now() - interval '1 minute')::text from inbox where id='$IF'")" "true"
done
eq "service_role EARLIER write still wins (trusted writer keeps least())" "$(SEQ null service_role "update inbox set first_response_at='2026-01-01 00:00:00+00' where id='$IA'" "select first_response_at::text from inbox where id='$IA'")" "2026-01-01 00:00:00+00"
eq "trigger fires on any change (WHEN has no old-not-null condition)" "$(Q -c "select pg_get_triggerdef(oid) like '%WHEN ((new.first_response_at IS DISTINCT FROM old.first_response_at))%' and pg_get_triggerdef(oid) not like '%old.first_response_at IS NOT NULL%' from pg_trigger where tgname='inbox_keep_first_response'")" "t"

# ── 8. Every inbox row resolves to a policy ──
eq "inbox.priority values in fixtures" "$(Q -c "select string_agg(distinct priority, ',' order by priority) from inbox")" "critical,high,low,normal"
eq "every inbox row (all priorities) resolves to a policy: 0 unmatched" "$(Q -c "select count(*) from inbox i left join sla_policies p on p.severity = i.priority where p.severity is null")" "0"
eq "inbox.priority is NOT NULL and constrained to the four policy values" "$(Q -c "select (select is_nullable from information_schema.columns where table_name='inbox' and column_name='priority') || ',' || (select count(*) from pg_constraint where conrelid='public.inbox'::regclass and pg_get_constraintdef(oid) like '%low%normal%high%critical%')")" "NO,1"

# ── 9. Grants (564) ──
for fn in "inbox_stamp_first_response()" "inbox_keep_first_response()"; do
  eq "grants $fn: anon no, authenticated yes, service_role yes" "$(Q -c "select has_function_privilege('anon','public.$fn','execute')::text || ',' || has_function_privilege('authenticated','public.$fn','execute')::text || ',' || has_function_privilege('service_role','public.$fn','execute')::text")" "false,true,true"
done
eq "no PUBLIC execute on the two functions" "$(Q -c "select count(*) from pg_proc p where p.proname in ('inbox_stamp_first_response','inbox_keep_first_response') and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type='EXECUTE')")" "0"
eq "the stamp function is SECURITY DEFINER with a fixed search_path" "$(Q -c "select prosecdef::text || ',' || (proconfig::text like '%search_path=public%')::text from pg_proc where proname='inbox_stamp_first_response'")" "true,true"

# ── 10. Idempotent re-apply; an admin edit survives ──
Q -c "update sla_policies set response_value=45 where severity='critical'" >/dev/null
Q -v ON_ERROR_STOP=1 -f "$M/218_sla_first_response.sql" >/dev/null 2>&1 && ok "218 re-applies cleanly (idempotent)" || bad "218 re-apply failed"
eq "re-apply: the admin edit (critical 45) survives, still 4 rows" "$(Q -c "select response_value from sla_policies where severity='critical'") $(Q -c "select count(*) from sla_policies")" "45 4"
eq "re-apply: four triggers and one client policy" "$(Q -c "select count(*) from pg_trigger where tgname in ('inbox_messages_stamp_first_response','inbox_messages_stamp_first_response_visibility','inbox_keep_first_response','inbox_clear_first_response_insert')") $(Q -c "select count(*) from pg_policies where policyname='inbox_messages_client_insert'")" "4 1"

# ── 11. The sent-folder condition is one isolated WHEN line; flip proof on a second database ──
eq "static: one commented zoho-mail-sent line and one zohoSource exclusion line in each of the two stamp triggers" "$(grep -c "^    -- and coalesce(new.source_meta ->> 'source', '') <> 'zoho-mail-sent'" "$M/218_sla_first_response.sql") $(grep -c "^    and not coalesce(new.source_meta ? 'zohoSource', false)" "$M/218_sla_first_response.sql")" "2 2"
sed "s/^    -- and coalesce(new.source_meta ->> 'source'/    and coalesce(new.source_meta ->> 'source'/" "$M/218_sla_first_response.sql" > "$S/218_flipped.sql"
eq "the flip changes exactly the two commented lines (insert trigger and visibility trigger)" "$(diff "$M/218_sla_first_response.sql" "$S/218_flipped.sql" | grep -c '^>')" "2"
PD flip -v ON_ERROR_STOP=1 -f "$S/218_flipped.sql" >/dev/null 2>&1 && ok "flipped 218 applies" || bad "flipped 218 failed"
PD flip -c "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at, source_meta) values ('$ID','staff','public','m','2026-12-03 08:00:00+00','{\"source\":\"zoho-mail-sent\"}')" >/dev/null
eq "flipped: a zoho-mail-sent message no longer stamps" "$(PD flip -c "select coalesce(first_response_at::text,'null') from inbox where id='$ID'")" "null"
PD flip -c "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at, source_meta) values ('$ID','staff','public','m','2026-12-03 09:00:00+00','{}')" >/dev/null
eq "flipped: a Hub reply still stamps" "$(PD flip -c "select first_response_at::text from inbox where id='$ID'")" "2026-12-03 09:00:00+00"

# ── 12. Applies without 215 ──
PD no215 -v ON_ERROR_STOP=1 -f "$M/218_sla_first_response.sql" >/dev/null 2>"$S/err-no215.txt" && ok "218 applies on a chain without 215" || bad "218 without 215 failed: $(cat "$S/err-no215.txt")"
PD no215 -c "insert into inbox_messages (inbox_id, author_type, visibility, body, created_at) values ('$IA','staff','public','m','2026-12-01 10:00:00+00')" >/dev/null
eq "without 215: the stamp works too" "$(PD no215 -c "select first_response_at::text from inbox where id='$IA'")" "2026-12-01 10:00:00+00"

# ── 13. Verbatim rollback ──
STAMP0=$(Q -c "select count(*) from inbox where first_response_at is not null")
ROLLBACK_SQL=$(awk '/^-- ─── Rollback \(verbatim\)/{f=1;next} /^-- ───────/{f=0} f && /^-- /{sub(/^-- /,""); print}' "$M/218_sla_first_response.sql")
Q -v ON_ERROR_STOP=1 -c "begin;" -c "$ROLLBACK_SQL" -c "commit;" >/dev/null 2>"$S/err-rb.txt" && ok "rollback block runs" || bad "rollback block failed: $(cat "$S/err-rb.txt")"
eq "rollback: table, all four triggers and both functions are gone" "$(Q -c "select (select count(*) from pg_class where relname='sla_policies') + (select count(*) from pg_trigger where tgname in ('inbox_messages_stamp_first_response','inbox_messages_stamp_first_response_visibility','inbox_keep_first_response','inbox_clear_first_response_insert')) + (select count(*) from pg_proc where proname in ('inbox_stamp_first_response','inbox_keep_first_response'))")" "0"
eq "rollback: inbox_messages_client_insert is back to its pre-218 text" "$(Q -c "select coalesce(with_check,'') = \$q\$$ORIG_POL\$q\$ from pg_policies where policyname='inbox_messages_client_insert'")" "t"
eq "rollback: stamps already written are kept" "$(Q -c "select count(*) from inbox where first_response_at is not null")" "$STAMP0"
eq "rollback: 211's inbox_guard_update is still there" "$(Q -c "select count(*) from pg_trigger where tgname='inbox_guard_update'")" "1"
ins $IF staff public '2026-12-08 00:00:00+00'
eq "rollback: a new public staff reply no longer stamps" "$(FR $IF)" "null"
Q -v ON_ERROR_STOP=1 -f "$M/218_sla_first_response.sql" >/dev/null 2>&1 && ok "218 applies again after a rollback" || bad "218 after rollback failed"
eq "re-applied: seed is back (4 rows)" "$(Q -c "select count(*) from sla_policies")" "4"

echo
if [ "$FAIL" = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
