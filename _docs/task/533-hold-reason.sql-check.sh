#!/usr/bin/env bash
# Task 533 - real-chain check for migration 220 (inbox.hold_reason / hold_note / hold_since, consistency trigger, reason-change event)
# on a throwaway local Postgres 17 built from the REAL migration chain (001-217 + 218 via EXTRA_MIGRATIONS until 513 is on allen-branch).
# Proves (doc A1, A3 + the trigger decisions): open -> on_hold with a reason writes one status_events row carrying reason and note;
# a reason change while on hold writes exactly one on_hold -> on_hold row; leaving on_hold clears the three columns and writes a null-reason
# row; a no-reason on_hold (poll / script) succeeds and never carries a reason; an email-poll-style reopen clears a stale reason;
# hold_since resets only when the reason changes and can't be set by a writer; 211's guard needs desk.set_status for a session write;
# trigger order; 218 untouched; idempotent re-apply; verbatim rollback.
# Usage: EXTRA_MIGRATIONS=<dir with 218> bash _docs/task/533-hold-reason.sql-check.sh <fresh-scratch-dir>   (Postgres 17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"
PORT=54533; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg533" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg533" -U "$(whoami)" >/dev/null 2>&1 || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg533" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg533.log" -w start >/dev/null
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
for db in main; do P -c "create database $db template t195" >/dev/null; done
DB=main; Q() { PD $DB "$@"; }
# the chain below 220: the tree's migrations plus any in $EXTRA_MIGRATIONS (a dir; 513's 218 until it is on allen-branch). 219 (512) is not needed.
CH="$S/chain"; mkdir -p "$CH"; cp "$M"/*.sql "$CH"/; [ -n "${EXTRA_MIGRATIONS:-}" ] && cp "$EXTRA_MIGRATIONS"/*.sql "$CH"/
for f in $(ls "$CH"/*.sql | sort); do
  n=$(basename "$f" | cut -d_ -f1)
  { [ "$n" -le 195 ] || [ "$n" -ge 220 ]; } && continue
  Q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$S/err-$n.txt" || skipped="$skipped $n"
done
echo "196-219 applied from the tree (+ extra) (skipped so far:$skipped)"

for rel in inbox status_events role_permissions; do
  eq "real chain has $rel" "$(Q -c "select count(*) from pg_class where relname='$rel' and relkind='r'")" "1"
done
eq "211 (inbox_guard_update), 215, 217 and 218 present" "$(Q -c "select (select count(*) from pg_trigger where tgname='inbox_guard_update') || ',' || (select count(*) from pg_proc where proname='is_test_inbox') || ',' || (select count(*) from pg_proc where proname='log_status_event') || ',' || (select count(*) from pg_trigger where tgname='inbox_keep_first_response')")" "1,1,1,1"
eq "no hold columns before 220" "$(Q -c "select count(*) from information_schema.columns where table_name='inbox' and column_name like 'hold_%'")" "0"

U_PM=00000000-0000-0000-0000-0000000000a3; U_D1=00000000-0000-0000-0000-0000000000d1
cat <<SQL | Q -v ON_ERROR_STOP=1 >/dev/null 2>"$S/err-fix.txt" || { echo "fixtures failed"; cat "$S/err-fix.txt"; exit 1; }
insert into auth.users (id, email) values ('$U_PM','pm@x'),('$U_D1','d1@x') on conflict do nothing;
update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id='$U_D1';
insert into inbox (id, subject, status, priority, channel, requester_email, created_at) values
 ('c0000000-0000-0000-0000-000000000001','H1: flow','open','normal','email','c@x','2026-11-01 00:00:00+00'),
 ('c0000000-0000-0000-0000-000000000002','H2: no reason','open','normal','email','c@x','2026-11-01 00:00:00+00'),
 ('c0000000-0000-0000-0000-000000000003','H3: reopen','open','normal','email','c@x','2026-11-01 00:00:00+00'),
 ('c0000000-0000-0000-0000-000000000004','H4: guard','open','normal','email','c@x','2026-11-01 00:00:00+00');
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
H1=c0000000-0000-0000-0000-000000000001; H2=c0000000-0000-0000-0000-000000000002; H3=c0000000-0000-0000-0000-000000000003; H4=c0000000-0000-0000-0000-000000000004
SEQ() { local uid=$1 role=$2; shift 2; local arr="" s; for s in "$@"; do arr="${arr:+$arr,}\$s\$$s\$s\$"; done; local u="null"; [ "$uid" != "null" ] && u="'$uid'"; Q -c "select t_seq($u,'$role',array[$arr])"; }
EV() { Q -c "select count(*) from status_events where entity_type='inbox' and entity_id='$1'"; }
LASTEV() { Q -c "select from_status||'>'||to_status||'|'||coalesce(reason,'-')||'|'||coalesce(note,'-') from status_events where entity_type='inbox' and entity_id='$1' order by at desc, id desc limit 1"; }
HOLD() { Q -c "select coalesce(status,'-')||'|'||coalesce(hold_reason,'-')||'|'||coalesce(hold_note,'-')||'|'||(hold_since is not null)::text from inbox where id='$1'"; }

# ── Apply 220 ──
Q -v ON_ERROR_STOP=1 -f "$M/220_inbox_hold_reason.sql" >/dev/null 2>"$S/err-220.txt" && ok "220 applies on the real chain" || { bad "220 failed: $(cat "$S/err-220.txt")"; exit 1; }
eq "columns hold_reason, hold_note, hold_since exist" "$(Q -c "select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name='inbox' and column_name like 'hold_%'")" "hold_note,hold_reason,hold_since"
eq "constraint: an unknown reason is refused" "$(Q -v ON_ERROR_STOP=0 -c "update inbox set status='on_hold', hold_reason='because' where id='$H1'" 2>&1 | grep -c 'violates check constraint')" "1"

# ── A1: open -> on_hold with a reason (service role, as the status route's adminClient) ──
EV0=$(EV $H1)
Q -v ON_ERROR_STOP=1 -c "update inbox set status='on_hold', hold_reason='waiting_on_client', hold_note='Hosting login, asked 10:12' where id='$H1'" >/dev/null
eq "open -> on_hold + reason: exactly one new status_events row" "$(( $(EV $H1) - EV0 ))" "1"
eq "  the row carries reason and note" "$(LASTEV $H1)" "open>on_hold|waiting_on_client|Hosting login, asked 10:12"
eq "  columns set, hold_since stamped" "$(HOLD $H1)" "on_hold|waiting_on_client|Hosting login, asked 10:12|true"
SINCE1=$(Q -c "select hold_since from inbox where id='$H1'")
# reason change while staying on hold
sleep 1; EV1=$(EV $H1)
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_reason='third_party', hold_note='Host replied late' where id='$H1'" >/dev/null
eq "reason change while on hold: exactly one new row (no duplicate)" "$(( $(EV $H1) - EV1 ))" "1"
eq "  it is on_hold>on_hold with the NEW reason and note" "$(LASTEV $H1)" "on_hold>on_hold|third_party|Host replied late"
eq "  hold_since reset to the change time" "$(Q -c "select (hold_since > '$SINCE1'::timestamptz)::text from inbox where id='$H1'")" "true"
SINCE2=$(Q -c "select hold_since from inbox where id='$H1'")
# same reason, note edit: no event, hold_since kept
EV2=$(EV $H1)
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_note='Edited note' where id='$H1'" >/dev/null
eq "note-only edit (same reason): no event, hold_since unchanged" "$(( $(EV $H1) - EV2 )) $(Q -c "select (hold_since = '$SINCE2'::timestamptz)::text from inbox where id='$H1'")" "0 true"
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_since='2020-01-01 00:00:00+00', hold_reason='third_party' where id='$H1'" >/dev/null
eq "a writer can't set hold_since (the old value is restored)" "$(Q -c "select (hold_since = '$SINCE2'::timestamptz)::text from inbox where id='$H1'")" "true"
# reason removed while on hold
EV3=$(EV $H1)
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_reason=null where id='$H1'" >/dev/null
eq "reason removed while on hold: one on_hold>on_hold row with a null reason; hold_since null (no pause)" "$(( $(EV $H1) - EV3 )) $(LASTEV $H1 | cut -d'|' -f1,2) $(Q -c "select (hold_since is null)::text from inbox where id='$H1'")" "1 on_hold>on_hold|- true"
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_reason='internal_blocker' where id='$H1'" >/dev/null
# leaving on_hold
EV4=$(EV $H1)
Q -v ON_ERROR_STOP=1 -c "update inbox set status='open' where id='$H1'" >/dev/null
eq "on_hold -> open: one row with a null reason" "$(( $(EV $H1) - EV4 )) $(LASTEV $H1)" "1 on_hold>open|-|-"
eq "  all three columns cleared" "$(HOLD $H1)" "open|-|-|false"

# ── A3: a no-reason on_hold from any other writer ──
EV5=$(EV $H2)
Q -v ON_ERROR_STOP=1 -c "update inbox set status='on_hold' where id='$H2'" >/dev/null && ok "service_role on_hold with no reason succeeds (no constraint)" || bad "no-reason on_hold failed"
eq "  its status_events row has a null reason (no pause), hold_since null" "$(( $(EV $H2) - EV5 )) $(LASTEV $H2) $(HOLD $H2)" "1 open>on_hold|-|- on_hold|-|-|false"
# status and reason in one update: only 217's row, no on_hold>on_hold duplicate
EV6=$(EV $H2)
Q -v ON_ERROR_STOP=1 -c "update inbox set status='open', hold_reason='third_party' where id='$H2'" >/dev/null
eq "setting a reason while status leaves on_hold: reason cleared, one row (open), no duplicate" "$(( $(EV $H2) - EV6 )) $(HOLD $H2)" "1 open|-|-|false"
Q -v ON_ERROR_STOP=1 -c "update inbox set status='on_hold', hold_reason='waiting_on_client', hold_note='n' where id='$H2'" >/dev/null
eq "status and reason set in the same update: exactly one new row" "$(( $(EV $H2) - EV6 - 1 ))" "1"

# ── email-poll style reopen leaves no stale reason ──
Q -v ON_ERROR_STOP=1 -c "update inbox set status='on_hold', hold_reason='waiting_on_client', hold_note='x' where id='$H3'" >/dev/null
Q -v ON_ERROR_STOP=1 -c "update inbox set status='open' where id='$H3'" >/dev/null
eq "reopening with status 'open' only (email-poll) clears reason, note and hold_since" "$(HOLD $H3)" "open|-|-|false"

Q -v ON_ERROR_STOP=1 -c "update inbox set hold_note='stale note' where id='$H3'" >/dev/null
eq "a trusted writer's note-only write on an OPEN ticket leaves hold_note null (QA G1)" "$(HOLD $H3)" "open|-|-|false"
Q -v ON_ERROR_STOP=1 -c "update inbox set hold_reason='third_party', hold_note='n' where id='$H3'" >/dev/null
eq "a hold_reason + hold_note write on an open ticket is cleared too" "$(HOLD $H3)" "open|-|-|false"

# ── 211's guard: a session write needs desk.set_status ──
Q -c "update role_permissions set scope='none' where role='developer' and action='desk.set_status'; insert into role_permissions (role, action, scope) values ('developer','desk.view_inbox','all') on conflict (role, action) do update set scope=excluded.scope" >/dev/null
eq "a developer without desk.set_status can't write hold_reason or hold_note directly (42501)" "$(Q -c "select t_run('$U_D1', \$q\$update inbox set hold_reason='third_party' where id='$H4'\$q\$)") $(Q -c "select t_run('$U_D1', \$q\$update inbox set hold_note='n' where id='$H4'\$q\$)")" "ERR:42501 ERR:42501"
eq "a pm (desk.set_status) session write of status + hold saves, the event actor is the pm" "$(SEQ $U_PM authenticated "update inbox set status='on_hold', hold_reason='waiting_on_client', hold_note='pm note' where id='$H4'" "select hold_reason || '|' || (select actor_id::text = '$U_PM' from status_events where entity_id='$H4' order by at desc, id desc limit 1)::text from inbox where id='$H4'")" "waiting_on_client|true"
eq "(the undone session write left the row alone)" "$(HOLD $H4)" "open|-|-|false"

# ── order, neighbours ──
eq "BEFORE UPDATE order: inbox_guard_update < inbox_hold_fields < inbox_keep_first_response" "$(Q -c "select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='public.inbox'::regclass and not tgisinternal and tgtype & 2 = 2 and tgtype & 16 = 16")" "inbox_guard_update < inbox_hold_fields < inbox_keep_first_response"
eq "the reason-change trigger is AFTER UPDATE OF hold_reason (log_status_event reused)" "$(Q -c "select (tgtype & 2 = 0)::text || ',' || (pg_get_triggerdef(oid) like '%UPDATE OF hold_reason%')::text || ',' || (pg_get_triggerdef(oid) like '%log_status_event(%inbox%')::text from pg_trigger where tgname='inbox_hold_reason_event'")" "true,true,true"
Q -v ON_ERROR_STOP=1 -c "update inbox set first_response_at='2026-11-05 00:00:00+00' where id='$H4'" >/dev/null
Q -v ON_ERROR_STOP=1 -c "update inbox set status='on_hold', hold_reason='third_party' where id='$H4'" >/dev/null
eq "513 untouched: first_response_at survives a hold" "$(Q -c "select first_response_at::text from inbox where id='$H4'")" "2026-11-05 00:00:00+00"
eq "grants: no PUBLIC/anon execute on inbox_hold_fields" "$(Q -c "select has_function_privilege('anon','public.inbox_hold_fields()','execute')::text")" "false"

# ── Idempotent re-apply, verbatim rollback ──
Q -v ON_ERROR_STOP=1 -f "$M/220_inbox_hold_reason.sql" >/dev/null 2>&1 && ok "220 re-applies cleanly (idempotent)" || bad "220 re-apply failed"
eq "re-apply keeps data and one of each trigger" "$(Q -c "select (select count(*) from pg_trigger where tgname in ('inbox_hold_fields','inbox_hold_reason_event')) || ',' || (select hold_reason from inbox where id='$H4')")" "2,third_party"
EVN=$(Q -c "select count(*) from status_events")
ROLLBACK_SQL=$(awk '/^-- ─── Rollback \(verbatim\)/{f=1;next} /^-- ───────/{f=0} f && /^-- /{sub(/^-- /,""); print}' "$M/220_inbox_hold_reason.sql")
Q -v ON_ERROR_STOP=1 -c "begin;" -c "$ROLLBACK_SQL" -c "commit;" >/dev/null 2>"$S/err-rb.txt" && ok "rollback block runs" || bad "rollback block failed: $(cat "$S/err-rb.txt")"
eq "rollback: columns, both triggers and the function are gone" "$(Q -c "select (select count(*) from information_schema.columns where table_name='inbox' and column_name like 'hold_%') + (select count(*) from pg_trigger where tgname in ('inbox_hold_fields','inbox_hold_reason_event')) + (select count(*) from pg_proc where proname='inbox_hold_fields')")" "0"
eq "rollback: history kept, 211/217/218 triggers intact" "$(Q -c "select (select count(*) from status_events) = $EVN") $(Q -c "select count(*) from pg_trigger where tgname in ('inbox_guard_update','inbox_keep_first_response','inbox_status_event_upd')")" "t 3"
Q -v ON_ERROR_STOP=1 -c "update inbox set status='open' where id='$H4'" >/dev/null && ok "status writes still work after the rollback"
Q -v ON_ERROR_STOP=1 -f "$M/220_inbox_hold_reason.sql" >/dev/null 2>&1 && ok "220 applies again after a rollback" || bad "220 after rollback failed"

echo
if [ "$FAIL" = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
