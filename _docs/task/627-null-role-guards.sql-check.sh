#!/usr/bin/env bash
# Task 627 — migration 246 (six SECURITY DEFINER role guards refuse a NULL role) on a throwaway local Postgres 17 (loopback TCP) built from the REAL
# chain 001-245 (extension-dependent migrations fail and are skipped; each skip is listed). 246 is held back, then applied.
# Proves, for apply_programme_dates, apply_programme_kickoff, correct_baseline, add_deadline_reason, decide_deadline_change and the acceptance_reviews
# trigger guard: BEFORE 246 a NULL-role session (a signed-in user without a profiles row) slips past the guard; AFTER 246 it gets not_permitted;
# allowed roles still pass the guard; disallowed roles are still refused; service-role writes on the trigger path still work; only the guard lines
# changed (diff of pg_get_functiondef); the revoke/grant pairs hold; re-apply is idempotent; the verbatim rollback restores the old bodies exactly.
# Usage: bash _docs/task/627-null-role-guards.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54627; FAIL=0
MIG="$D/supabase/migrations/246_null_role_guards.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 246_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg627" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg627" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg627" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg627.log" -w start >/dev/null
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
for m in 196 219 221 223 224 229 230 245; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

# Users: 1 admin, 2 pm, 3 developer, 4 client, 5 super_admin, 6 hr, 7 marketing, 8 NULL role (profiles row removed), 9 developer (a different person)
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','8','9']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','pm'),('3','developer'),('4','client'),('5','super_admin'),('6','hr'),('7','marketing'),('9','developer')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
delete from profiles where id = '00000000-0000-0000-0000-000000000008';
SQL
eq "user 8 has no profile, get_my_role() is NULL for it" "$(P -c "begin; set local test.uid='00000000-0000-0000-0000-000000000008'; select coalesce(get_my_role(),'NULL'); rollback;" | head -1)" "NULL"

# err <n> <sql>: run as authenticated user n; print the first known error word (or OK)
err() {
  local out; out=$(P 2>&1 <<SQL
begin; set local role authenticated; set local test.uid = '00000000-0000-0000-0000-00000000000$1'; $2; rollback;
SQL
)
  for w in not_permitted project_not_found not_found invalid_reason note_required date_required entity_not_found reason_required wrong_pairing; do
    case "$out" in *"$w"*) echo "$w"; return;; esac
  done
  case "$out" in *ERROR*) echo "ERR:$(echo "$out" | grep -m1 ERROR | cut -c1-80)";; *) echo OK;; esac
}
PID=11111111-1111-1111-1111-111111111111
DATES="select public.apply_programme_dates('$PID'::uuid, '{}'::jsonb, null, null)"
KICK="select public.apply_programme_kickoff('$PID'::uuid, now(), current_date, '{}'::jsonb, null, null)"
CORR="select public.correct_baseline('task', '$PID'::uuid, current_date, 'note')"
ADDR="select public.add_deadline_reason(999999, 'internal')"
DECIDE="select public.decide_deadline_change(999999, 'approve')"
# a deadline_changes row with no project (a project_deliverable that does not exist): decide_deadline_change reaches its admin-only branch
P -c "insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, recorded_by, reason_set_at) values ('project_deliverable','$PID','2026-01-01','2026-02-01','internal','00000000-0000-0000-0000-000000000009', now())" >/dev/null
DEC_ROW=$(P -c "select max(id) from deadline_changes")
DECIDE_REAL="select public.decide_deadline_change($DEC_ROW, 'approve')"
snap() { P -c "select p.proname||':'||md5(pg_get_functiondef(p.oid)) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('apply_programme_dates','apply_programme_kickoff','correct_baseline','add_deadline_reason','decide_deadline_change','acceptance_reviews_guard') order by 1"; }
snap > "$S/defs.before"
for fn in apply_programme_dates apply_programme_kickoff correct_baseline add_deadline_reason decide_deadline_change acceptance_reviews_guard; do
  P -c "select pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='$fn'" > "$S/$fn.before"
done

echo "== BEFORE 246: the NULL role slips past the guard (the bug)"
eq "before: apply_programme_dates, NULL role gets past the guard" "$(err 8 "$DATES")" "project_not_found"
eq "before: apply_programme_kickoff, NULL role gets past the guard" "$(err 8 "$KICK")" "project_not_found"
b=$(err 8 "$CORR"); [ "$b" != "not_permitted" ] && ok "before: correct_baseline, NULL role gets past the guard ($b)" || bad "before: correct_baseline NULL role already refused"
b=$(err 8 "$ADDR"); [ "$b" != "not_permitted" ] && ok "before: add_deadline_reason, NULL role gets past the guard ($b)" || bad "before: add_deadline_reason NULL role already refused"
eq "before: decide_deadline_change, NULL role already refused by the my_permission gate" "$(err 8 "$DECIDE_REAL")" "not_permitted"

# trigger fixture: a for_client_approval exit by user 9 on a ticket that has no project; inserted as the owner (superuser, RLS bypassed) with test.uid set
P -c "insert into status_events (entity_type, entity_id, from_status, to_status, actor_id) values ('ticket','$PID','for_client_approval','in_progress','00000000-0000-0000-0000-000000000009')" >/dev/null
EV=$(P -c "select max(id) from status_events")
review() {  # review <uid or empty> : try to record the client answer for exit $EV as that session; prints OK / not_permitted / other, then clears the row
  local out; out=$(P 2>&1 <<SQL
begin; set local test.uid = '$1'; insert into acceptance_reviews (entity_type, entity_id, exit_event_id, submission_no, outcome) values ('ticket','$PID',$EV,1,'accepted'); rollback;
SQL
)
  case "$out" in *not_permitted*) echo not_permitted;; *ERROR*) echo "ERR:$(echo "$out" | grep -m1 ERROR | cut -c1-80)";; *) echo OK;; esac
}
U=00000000-0000-0000-0000-00000000000
eq "before: trigger, NULL-role session (not actor, not owner) is not refused" "$(review ${U}8)" "OK"

echo "== apply 246"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/246.err"; then ok "246 applies on the real chain"; else bad "246 applies: $(grep -i error "$S/246.err" | head -3)"; fi
snap > "$S/defs.after"
eq "six functions re-created (bodies changed)" "$(diff <(cut -d: -f1 "$S/defs.before") <(cut -d: -f1 "$S/defs.after") >/dev/null && echo same-set)|$(diff "$S/defs.before" "$S/defs.after" | grep -c '^>')" "same-set|6"

echo "== AFTER 246"
eq "after: apply_programme_dates, NULL role refused" "$(err 8 "$DATES")" "not_permitted"
eq "after: apply_programme_kickoff, NULL role refused" "$(err 8 "$KICK")" "not_permitted"
eq "after: correct_baseline, NULL role refused" "$(err 8 "$CORR")" "not_permitted"
eq "after: add_deadline_reason, NULL role refused" "$(err 8 "$ADDR")" "not_permitted"
eq "after: decide_deadline_change, NULL role refused" "$(err 8 "$DECIDE_REAL")" "not_permitted"
eq "after: trigger, NULL-role session (not actor, not owner) raises not_permitted" "$(review ${U}8)" "not_permitted"
# allowed roles pass the guard (they reach the next check: project_not_found / entity errors, never not_permitted)
for u in "1 admin" "5 super_admin" "7 marketing"; do set -- $u; eq "after: apply_programme_dates, $2 passes the guard" "$(err $1 "$DATES")" "project_not_found"; done
for u in "2 pm" "3 developer" "4 client" "6 hr"; do set -- $u; eq "after: apply_programme_dates, $2 refused" "$(err $1 "$DATES")" "not_permitted"; done
for u in "1 admin" "5 super_admin" "2 pm"; do set -- $u; eq "after: apply_programme_kickoff, $2 passes the guard" "$(err $1 "$KICK")" "project_not_found"; done
for u in "3 developer" "4 client" "6 hr" "7 marketing"; do set -- $u; eq "after: apply_programme_kickoff, $2 refused" "$(err $1 "$KICK")" "not_permitted"; done
for u in "1 admin" "5 super_admin" "2 pm"; do set -- $u
  a=$(err $1 "$CORR"); [ "$a" != "not_permitted" ] && ok "after: correct_baseline, $2 passes the guard ($a)" || bad "after: correct_baseline, $2 refused"
  a=$(err $1 "$ADDR"); [ "$a" != "not_permitted" ] && ok "after: add_deadline_reason, $2 passes the guard ($a)" || bad "after: add_deadline_reason, $2 refused"
done
for u in "3 developer" "4 client" "6 hr" "7 marketing"; do set -- $u
  eq "after: correct_baseline, $2 refused" "$(err $1 "$CORR")" "not_permitted"
  eq "after: add_deadline_reason, $2 refused" "$(err $1 "$ADDR")" "not_permitted"
done
for u in "1 admin" "5 super_admin"; do set -- $u
  a=$(err $1 "$DECIDE_REAL"); [ "$a" != "not_permitted" ] && ok "after: decide_deadline_change, $2 passes (project-less branch) ($a)" || bad "after: decide_deadline_change, $2 refused"
done
for u in "3 developer" "4 client"; do set -- $u; eq "after: decide_deadline_change, $2 refused" "$(err $1 "$DECIDE_REAL")" "not_permitted"; done
eq "after: trigger, an admin records the answer" "$(review ${U}1)" "OK"
eq "after: trigger, the person who made the exit (actor) records it" "$(review ${U}9)" "OK"
eq "after: trigger, a developer who is neither actor nor owner is refused" "$(review ${U}3)" "not_permitted"
eq "after: trigger, service-role style write (auth.uid() null) still works" "$(review '')" "OK"

echo "== only the guard lines changed (diff of pg_get_functiondef, before vs after)"
for fn in apply_programme_dates apply_programme_kickoff correct_baseline add_deadline_reason decide_deadline_change acceptance_reviews_guard; do
  P -c "select pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='$fn'" > "$S/$fn.after"
  echo "-- $fn"; diff "$S/$fn.before" "$S/$fn.after" | grep '^[<>]' | sed 's/^/   /'
  eq "$fn: exactly one line replaced" "$(diff "$S/$fn.before" "$S/$fn.after" | grep -c '^<')|$(diff "$S/$fn.before" "$S/$fn.after" | grep -c '^>')" "1|1"
done
echo "== revoke / grant (task 564)"
for sig in "apply_programme_dates(uuid, jsonb, text, text, boolean)" "apply_programme_kickoff(uuid, timestamptz, date, jsonb, text, text, boolean)" "correct_baseline(text, uuid, date, text)" "add_deadline_reason(bigint, text, text, uuid)" "decide_deadline_change(bigint, text, text)" "acceptance_reviews_guard()"; do
  eq "$sig: anon no, public no, authenticated yes, service_role yes" "$(P -c "select has_function_privilege('anon','public.$sig','execute')::text||','||has_function_privilege('authenticated','public.$sig','execute')::text||','||has_function_privilege('service_role','public.$sig','execute')::text")" "false,true,true"
  eq "$sig: PUBLIC has no execute" "$(P -c "select count(*) from (select (aclexplode(proacl)).* from pg_proc where oid='public.$sig'::regprocedure) a where grantee = 0")" "0"
done

echo "== re-apply"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/246b.err"; then ok "246 re-applies"; else bad "246 re-apply: $(grep -i error "$S/246b.err" | head -3)"; fi
snap > "$S/defs.after2"; eq "re-apply leaves the same bodies" "$(diff "$S/defs.after" "$S/defs.after2" >/dev/null && echo same)" "same"

echo "== rollback (verbatim, read out of the migration)"
awk '/Rollback \(verbatim/{f=1;next} /^-- ──────/{if(f)exit} f{sub(/^-- ?/,"");print}' "$MIG" > "$S/rollback.sql"
if P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>"$S/rb.err"; then ok "rollback runs"; else bad "rollback: $(head -3 "$S/rb.err")"; fi
snap > "$S/defs.rolled"; eq "rollback restores all six bodies exactly (md5 of pg_get_functiondef)" "$(diff "$S/defs.before" "$S/defs.rolled" >/dev/null && echo restored)" "restored"
eq "rollback: the old behaviour is back (NULL role past the guard)" "$(err 8 "$DATES")" "project_not_found"
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/246c.err"; then ok "246 applies again after the rollback"; else bad "246 after rollback: $(grep -i error "$S/246c.err" | head -3)"; fi
snap > "$S/defs.again"; eq "after the second apply the bodies equal the first apply" "$(diff "$S/defs.after" "$S/defs.again" >/dev/null && echo same)" "same"

[ "$FAIL" = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
