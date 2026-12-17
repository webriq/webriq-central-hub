#!/usr/bin/env bash
# Task 638 — migration 257 (sla_policy_versions: the SLA days per severity as an append-only history) on a throwaway local Postgres (loopback TCP) built from the REAL
# chain 001-256 (extension-dependent migrations fail and are skipped; 218 sla_policies and get_my_role are in the chain).
# Proves: the seed is computed from sla_policies (and stops the migration on values the table cannot hold); the FINAL RIGHTS per role on the table and the sequence
# (SELECT/INSERT only for authenticated, nothing for anon/public, TRUNCATE and MAINTAIN included); RLS (staff read, only admin / super_admin insert, clients and anon nothing);
# set_by / set_at / effective_from are the database's whatever the request says; a save must be based on the latest row (a stale one fails with 40001) and two saves at once cannot
# both pass; the CHECKs; the table is append-only for everyone (owner and service_role included); one multi-row insert is all-or-nothing; sla_policies is read-only for browser roles;
# a re-run adds nothing; the verbatim rollback works after real edits (history gone, admin write policy back) and 257 re-applies.
# Usage: bash _docs/task/638-257.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=${PORT:-54257}; FAIL=0
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 257_*|2[6-9]*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg257" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg257" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg257" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg257.log" -w start >/dev/null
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
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now(), updated_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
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
for m in 026 196 218 245; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done


MIG="$D/supabase/migrations/257_sla_policy_versions.sql"; DOWN="$D/supabase/rollbacks/257_down.sql"
UID_="00000000-0000-0000-0000-00000000000"
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
SQL
as() { P <<SQL
begin; set local role authenticated; set local test.uid = '${UID_}$1'; $2; rollback;
SQL
}
asc() { P <<SQL
begin; set local role authenticated; set local test.uid = '${UID_}$1'; $2; commit;
SQL
}
asanon() { P <<SQL
begin; set local role anon; $1; rollback;
SQL
}
errs() { /usr/bin/grep -c "$1"; }
SLAR() { for pr in SELECT INSERT UPDATE DELETE TRUNCATE REFERENCES TRIGGER $([ "$(P -c "select current_setting('server_version_num')::int")" -ge 170000 ] && echo MAINTAIN); do [ "$(P -c "select has_table_privilege('$1', 'public.sla_policies', '$pr')")" = t ] && printf '%s ' "$pr"; done; echo; }
BEFORE_AUTH="$(SLAR authenticated | sed 's/ *$//')"; BEFORE_ANON="$(SLAR anon | sed 's/ *$//')"
eq "before 257: what authenticated and anon hold on sla_policies (recorded for the rollback)" "$BEFORE_ANON|$BEFORE_AUTH" "|SELECT INSERT UPDATE DELETE TRUNCATE REFERENCES TRIGGER MAINTAIN"
eq "before: no sla_policy_versions" "$(P -c "select to_regclass('public.sla_policy_versions') is null")" "t"
eq "baseline: 218 rows" "$(P -c "select string_agg(severity||':'||response_value||response_unit||'/'||resolution_value||resolution_unit, ',' order by severity) from sla_policies")" "critical:60window_minutes/240window_minutes,high:240window_minutes/1business_days,low:1business_days/5business_days,normal:1business_days/3business_days"

# ── the seed refuses values the table cannot hold, and changes nothing ──
P -c "update sla_policies set resolution_value = 70 where severity = 'low'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply0.out" 2>&1; rc=$?
eq "seed: a value above 60 stops the migration" "$rc/$(/usr/bin/grep -c 'Migration 257 stopped' "$S/apply0.out")" "3/1"
eq "...and nothing was created" "$(P -c "select to_regclass('public.sla_policy_versions') is null and exists (select 1 from pg_policies where policyname='sla_policies_admin_write')")" "t"
P -c "update sla_policies set resolution_value = 5 where severity = 'low'; update sla_policies set response_value = 4, response_unit='business_days', resolution_value = 2, resolution_unit='business_days' where severity = 'normal'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply0b.out" 2>&1; rc=$?
eq "seed: a fix limit shorter than the reply limit stops it" "$rc/$(/usr/bin/grep -c 'normal 4/2' "$S/apply0b.out")" "3/1"
P -c "update sla_policies set response_value = 1, resolution_value = 3 where severity = 'normal'" >/dev/null

# ── an admin's hand edit of 218's table before 257 is carried into the seed ──
P -c "update sla_policies set resolution_value = 7 where severity = 'low'" >/dev/null
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply1.out" 2>&1 && ok "257 applies" || bad "257 apply failed: $(tail -3 "$S/apply1.out")"
eq "seed: computed from sla_policies (critical 0/0, high 0/1, normal 1/3, low 1/7 from the hand edit), start 1970, no author" "$(P -c "select string_agg(severity||':'||reply_days||'/'||close_days||':'||(effective_from='1970-01-01Z')||':'||(set_by is null), ',' order by severity) from sla_policy_versions")" "critical:0/0:true:true,high:0/1:true:true,low:1/7:true:true,normal:1/3:true:true"
P -c "update sla_policies set resolution_value = 5 where severity = 'low'" >/dev/null
# put the seed back to today's days for the rest: drop and re-apply (the table is empty of edits)
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1; P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1
eq "seed again from today's rows: 0/0 0/1 1/3 1/5" "$(P -c "select string_agg(reply_days||'/'||close_days, ' ' order by array_position(array['critical','high','normal','low'], severity)) from sla_policy_versions")" "0/0 0/1 1/3 1/5"
eq "a re-run adds no row and keeps everything" "$(P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1; echo $?)/$(P -c "select count(*) from sla_policy_versions")" "0/4"

# ── final rights ──
V=$(P -c "select current_setting('server_version_num')::int")
PRIVS="SELECT INSERT UPDATE DELETE TRUNCATE REFERENCES TRIGGER"; [ "$V" -ge 170000 ] && PRIVS="$PRIVS MAINTAIN"
rights() { for pr in $PRIVS; do [ "$(P -c "select has_table_privilege('$1', 'public.sla_policy_versions', '$pr')")" = t ] && printf '%s ' "$pr"; done; echo; }
eq "rights: authenticated has SELECT and INSERT only (server $V)" "$(rights authenticated | sed 's/ *$//')" "SELECT INSERT"
eq "rights: anon has none" "$(rights anon | sed 's/ *$//')" ""
eq "rights: PUBLIC has none" "$(P -c "select count(*) from information_schema.role_table_grants where table_name='sla_policy_versions' and grantee='PUBLIC'")" "0"
eq "rights: service_role has every right" "$(rights service_role | wc -w | tr -d ' ')" "$(echo $PRIVS | wc -w | tr -d ' ')"
seqr() { for pr in USAGE SELECT UPDATE; do [ "$(P -c "select has_sequence_privilege('$1', 'public.sla_policy_versions_id_seq', '$pr')")" = t ] && printf '%s ' "$pr"; done; echo; }
eq "rights: the sequence is closed to authenticated and anon" "$(seqr authenticated | sed 's/ *$//')|$(seqr anon | sed 's/ *$//')" "|"
eq "rights: the trigger functions cannot be called by authenticated / anon" "$(P -c "select has_function_privilege('authenticated','public.sla_policy_versions_stamp()','EXECUTE') or has_function_privilege('anon','public.sla_policy_versions_guard()','EXECUTE')")" "f"
eq "rights: RLS is on" "$(P -c "select relrowsecurity from pg_class where relname='sla_policy_versions'")" "t"

# ── reading ──
for u in "1 admin" "5 super_admin" "2 pm" "3 developer" "6 hr" "7 marketing"; do set -- $u
  eq "$2 reads the 4 rows" "$(as $1 "select count(*) from sla_policy_versions" | head -1)" "4"
done
eq "client reads nothing" "$(as 4 "select count(*) from sla_policy_versions" | head -1)" "0"
eq "anon is refused" "$(asanon "select count(*) from sla_policy_versions" 2>&1 | errs 'permission denied')" "1"

# ── writing: who may insert ──
ID() { P -c "select id from sla_policy_versions where severity='$1' order by effective_from desc, id desc limit 1"; }
NORMAL=$(ID normal)
INS="insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('normal', 2, 4, $NORMAL)"
for u in "2 pm" "3 developer" "6 hr" "7 marketing" "4 client"; do set -- $u
  eq "$2 cannot insert (row-level security)" "$(as $1 "$INS" 2>&1 | errs 'row-level security')" "1"
done
eq "anon cannot insert" "$(asanon "$INS" 2>&1 | errs 'permission denied')" "1"
eq "nothing was stored by the refused inserts" "$(P -c "select count(*) from sla_policy_versions")" "4"

# ── the database sets who and when, whatever the request says ──
SPOOF="insert into sla_policy_versions (severity, reply_days, close_days, based_on, set_by, set_at, effective_from) values ('normal', 2, 4, $NORMAL, '${UID_}3', '2000-01-01', '2000-01-01') returning set_by"
eq "admin inserts; the spoofed set_by is replaced by the caller" "$(asc 1 "$SPOOF" | head -1)" "${UID_}1"
eq "...set_at and effective_from are now, not 2000" "$(P -c "select (set_at > now() - interval '1 minute') and (effective_from > now() - interval '1 minute') and effective_from >= set_at - interval '1 second' from sla_policy_versions where severity='normal' order by id desc limit 1")" "t"
eq "a super_admin inserts too (high 0/2)" "$(asc 5 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('high', 0, 2, $(ID high)) returning set_by" | head -1)" "${UID_}5"

# ── a save must be based on the latest version ──
STALE="insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('normal', 3, 5, $NORMAL)"
eq "a stale based_on fails with 'changed by someone else' (40001), nothing stored" "$(as 1 "$STALE" 2>&1 | errs 'changed by someone else')/$(P -c "select count(*) from sla_policy_versions where severity='normal'")" "1/2"
eq "a missing based_on fails the same way" "$(as 1 "insert into sla_policy_versions (severity, reply_days, close_days) values ('normal', 3, 5)" 2>&1 | errs 'changed by someone else')" "1"
eq "the right based_on works and effective_from only moves forward" "$(asc 1 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('normal', 3, 5, $(ID normal)); select (select count(*) from sla_policy_versions where severity='normal') = 3 and (select bool_and(f > lag) from (select effective_from f, lag(effective_from) over (order by id) lag from sla_policy_versions where severity='normal') x where lag is not null)" | tail -1)" "t"

# ── two saves at the same moment: only one wins ──
BASE=$(ID low)
( P >"$S/race_a.out" 2>&1 <<SQL
begin; set local role authenticated; set local test.uid = '${UID_}1';
insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('low', 2, 6, $BASE);
select pg_sleep(2);
commit;
SQL
) &
sleep 0.8
P >"$S/race_b.out" 2>&1 <<SQL
begin; set local role authenticated; set local test.uid = '${UID_}5';
insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('low', 3, 7, $BASE);
commit;
SQL
wait
eq "race: the second admin (same base) is refused after the first commits" "$(/usr/bin/grep -c 'changed by someone else' "$S/race_b.out")" "1"
eq "race: exactly one new low row, the first admin's (2/6)" "$(P -c "select count(*)||':'||max(reply_days)||'/'||max(close_days) from sla_policy_versions where severity='low' and id > $BASE")" "1:2/6"

# ── checks ──
for bad_row in "('normal', -1, 4)" "('normal', 1, 61)" "('normal', 5, 4)" "('urgent', 1, 2)"; do
  eq "refused: $bad_row" "$(as 1 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ${bad_row%)}, $(ID normal))" 2>&1 | grep -ciE 'violates check|invalid input syntax')" "1"
done
eq "0 and 60 are stored" "$(asc 1 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('critical', 0, 60, $(ID critical)) returning reply_days||'/'||close_days" | head -1)" "0/60"
# all or nothing: one valid and one invalid row in one statement
C=$(P -c "select count(*) from sla_policy_versions")
as 1 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('critical', 0, 1, $(ID critical)), ('high', 9, 3, $(ID high))" >/dev/null 2>&1
eq "a multi-row insert with one bad row stores none" "$(P -c "select count(*) from sla_policy_versions")" "$C"
eq "a multi-row insert of two severities stores both" "$(asc 1 "insert into sla_policy_versions (severity, reply_days, close_days, based_on) values ('critical', 0, 2, $(ID critical)), ('high', 0, 3, $(ID high)); select count(*) from sla_policy_versions" | tail -1)" "$((C+2))"

# ── append-only for everyone ──
eq "admin cannot update (no right)" "$(as 1 "update sla_policy_versions set close_days = 1" 2>&1 | errs 'permission denied')" "1"
eq "admin cannot delete (no right)" "$(as 1 "delete from sla_policy_versions" 2>&1 | errs 'permission denied')" "1"
eq "admin cannot truncate (no right)" "$(as 1 "truncate sla_policy_versions" 2>&1 | errs 'permission denied')" "1"
eq "the owner cannot update (trigger)" "$(P -c "update sla_policy_versions set close_days = 1" 2>&1 | errs 'append-only')" "1"
eq "the owner cannot delete (trigger)" "$(P -c "delete from sla_policy_versions" 2>&1 | errs 'append-only')" "1"
eq "the owner cannot truncate (trigger)" "$(P -c "truncate sla_policy_versions" 2>&1 | errs 'append-only')" "1"
eq "service_role cannot update or delete either" "$(P -c "set role service_role; update sla_policy_versions set close_days = 1" 2>&1 | errs 'append-only')/$(P -c "set role service_role; delete from sla_policy_versions" 2>&1 | errs 'append-only')" "1/1"
eq "service_role insert is stamped too (set_by null without a session, effective_from now)" "$(P -c "set role service_role; insert into sla_policy_versions (severity, reply_days, close_days, based_on, effective_from, set_by) values ('low', 2, 6, $(ID low), '2000-01-01', '${UID_}3') returning (set_by is null) and (effective_from > now() - interval '1 minute')" | head -1)" "t"

# ── sla_policies: read stays, write is closed ──
eq "staff still read sla_policies" "$(as 2 "select count(*) from sla_policies" | head -1)" "4"
eq "admin can no longer write sla_policies (0 rows, no policy)" "$(as 1 "update sla_policies set response_value = 9 returning severity" 2>&1 | /usr/bin/grep -c 'critical\|high\|normal\|low')" "0"
eq "rights on sla_policies after 257: authenticated SELECT only, anon none, service_role all" "$(SLAR authenticated | sed 's/ *$//')|$(SLAR anon | sed 's/ *$//')|$(SLAR service_role | wc -w | tr -d ' ')" "SELECT||8"
eq "...and the policy is gone" "$(P -c "select count(*) from pg_policies where tablename='sla_policies' and policyname='sla_policies_admin_write'")" "0"

# ── the rollback, after real edits ──
BEFORE_ROWS=$(P -c "select count(*) from sla_policy_versions")
P -v ON_ERROR_STOP=1 -f "$DOWN" >"$S/down.out" 2>&1 && ok "rollback runs after real edits ($BEFORE_ROWS rows existed)" || bad "rollback failed: $(tail -3 "$S/down.out")"
eq "rollback: table and both functions are gone" "$(P -c "select to_regclass('public.sla_policy_versions') is null and to_regprocedure('public.sla_policy_versions_stamp()') is null and to_regprocedure('public.sla_policy_versions_guard()') is null")" "t"
eq "rollback: admin write on sla_policies is back and works" "$(as 1 "update sla_policies set response_value = response_value returning severity" 2>&1 | /usr/bin/grep -c 'critical\|high\|normal\|low')" "4"
eq "rollback: authenticated holds exactly what it held before 257 (not guessed: recorded above)" "$(SLAR authenticated | sed 's/ *$//')|$(SLAR anon | sed 's/ *$//')" "$BEFORE_AUTH|$BEFORE_ANON"
eq "rollback: sla_policies still holds the 218 values (not the days saved in Settings)" "$(P -c "select string_agg(severity||':'||resolution_value, ',' order by severity) from sla_policies")" "critical:240,high:1,low:5,normal:3"
P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1 && ok "rollback is safe to run twice" || bad "rollback twice failed"
P -v ON_ERROR_STOP=1 -f "$MIG" >"$S/apply2.out" 2>&1 && ok "257 re-applies after the rollback" || bad "257 re-apply failed: $(tail -3 "$S/apply2.out")"
eq "re-applied: seed is back (4 rows from sla_policies)" "$(P -c "select count(*) from sla_policy_versions")" "4"

[ "$FAIL" = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
