#!/usr/bin/env bash
# Task 512 rule B (migration 224) — decide_deadline_change judges "in time" against the deadline IN FORCE (baseline moved by earlier APPROVED
# scope_change / client_delay extensions, oldest first). Throwaway local Postgres 17 (loopback TCP) built from the REAL chain 001-222
# (extension-dependent migrations fail and are skipped); 224 is held back, applied by the script. 223 (task 523) is not in this tree, so the
# chain is 001-222 + 224. Proves: on-time / late pairing, chains of two and three judged against the moved date, approval order (second
# before first is refused), the Manila midnight edge, internal / rejected / undecided earlier rows never move the date, non-PM callers
# refused as before (not_permitted, own_project, own_change, test data), admin ok, ACL / security definer / search_path unchanged, TS
# committedDate()/isExcused agreement on every 516 ONTIME_ITEM_FIXTURES extension case (SQL accepts exactly the pairing TS says is right and
# refuses the opposite), verbatim rollback = 221's function text (md5 of pg_get_functiondef), idempotent re-apply, prerequisite raises.
# TSDIR=<repo root> picks the tree whose src/lib/scorecard/deadline.ts is compared (default: this tree). committedDate() must be the chained version
# (task 519, commit 19bddc6); a tree without it fails the committed-date comparison on the chain fixtures, by design.
# Usage: bash _docs/task/512-ruleb-224.check.sh <fresh-unique-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17; pg_ctl stop at the end, nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="${MIGDIR:-$D/supabase/migrations}"; PORT=54524; FAIL=0
MIG="$D/supabase/migrations/224_deadline_chain_in_force.sql"
trap '$B/pg_ctl -D "$S/pg224" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg224" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg224" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg224.log" -w start >/dev/null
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
for f in $(ls "$M"/*.sql | sort); do
  case "$(basename "$f")" in 224_*) continue;; esac
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
LAST=$(ls "$M"/*.sql | sort | grep -v '/224_' | tail -1 | xargs basename | cut -d_ -f1)
echo "migrations: $applied applied cleanly (001-$LAST + 224 below; 223 is not in this tree), skipped (extension-dependent):$skipped"
for m in 196 219 221; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

U() { echo "00000000-0000-0000-0000-00000000000$1"; }
# users: 1 admin, 2 super_admin, 3 pm (OWNER of the real project), 4 developer, 5 hr, 6 marketing, 7 client, a pm (records), b pm (decides)
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-00000000000'||x)::uuid, 'u'||x||'@x' from unnest(array['1','2','3','4','5','6','7','a','b']) x on conflict do nothing;
update profiles set role = v.r from (values ('1','admin'),('2','super_admin'),('3','pm'),('4','developer'),('5','hr'),('6','marketing'),('7','client'),('a','pm'),('b','pm')) v(i,r)
  where profiles.id = ('00000000-0000-0000-0000-00000000000'||v.i)::uuid;
insert into customers (customer_id, company_name, is_test) values ('C1','Real Co',false), ('CT','Test Co',true);
insert into projects (id, customer_id, name, project_type, status, is_test) values
 ('11111111-1111-1111-1111-111111111111','C1','Real site','Content Site','active', false),
 ('22222222-2222-2222-2222-222222222222','CT','Test site','Content Site','active', true);
insert into project_members (project_id, user_id, is_owner) values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000003', true);
SQL
# nt <n> <baseline> [project]  — a task with that baseline (the 219 trigger sets baseline_due_date on insert)
nt() { P -v ON_ERROR_STOP=1 -c "insert into tasks (id, project_id, title, status, due_date) values ('a0000000-0000-0000-0000-$(printf '%012d' $1)', '${3:-11111111-1111-1111-1111-111111111111}', 'T$1', 'open', '$2')" >/dev/null; }
tid() { echo "a0000000-0000-0000-0000-$(printf '%012d' $1)"; }
# ch <task n> <recorded_at> <reason|null> <reason_set_at|null> <new_date>  — a logged change (recorded by user a); echoes its id
ch() { local r="null"; [ "$3" != "null" ] && r="'$3'"; local rs="null"; [ "$4" != "null" ] && rs="'$4'"
  P -v ON_ERROR_STOP=1 -c "insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, recorded_at, recorded_by, reason_set_at) values ('task','$(tid $1)', null, '$5', $r, '$2', '$(U a)', $rs) returning id" | head -1; }
# dec <uid> <id> <decision>  — "ok" or the error message
dec() { local out; out=$(P -c "begin; set local role authenticated; set local test.uid = '$(U $1)'; select public.decide_deadline_change($2, '$3', null); commit;" 2>&1)
  if echo "$out" | grep -q "ERROR"; then echo "$out" | grep -o "ERROR:  [a-z_]*" | head -1 | sed 's/ERROR:  //'; else echo ok; fi; }
fdef() { P -c "select md5(pg_get_functiondef('public.decide_deadline_change(bigint,text,text)'::regprocedure))"; }
acl()  { P -c "select prosecdef::text || '|' || coalesce(proacl::text,'') || '|' || coalesce(proconfig::text,'') from pg_proc where oid = 'public.decide_deadline_change(bigint,text,text)'::regprocedure"; }

# ── pre-224 (221's function): the chain case is refused, the baseline-only case works ──
nt 1 2027-01-15; x1=$(ch 1 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 1 2027-01-20T12:00:00+08 scope_change 2027-01-20T12:00:00+08 2027-01-29)
eq "before 224: first extension (in time vs baseline) approves" "$(dec b $x1 approve)" ok
eq "before 224: second extension (logged after the baseline) cannot be approved" "$(dec b $x2 approve)" wrong_pairing
FN221=$(fdef); ACL221=$(acl)
P -c "select pg_get_functiondef('public.decide_deadline_change(bigint,text,text)'::regprocedure)" > "$S/fn221.txt"

P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "224 applies" || bad "224 applies"
FN224=$(fdef)
[ "$FN224" != "$FN221" ] && ok "decide_deadline_change text changed" || bad "function text unchanged by 224"
eq "ACL, security definer and search_path unchanged" "$(acl)" "$ACL221"
eq "security definer + search_path=public" "$(acl | cut -d'|' -f1,3)" "true|{search_path=public}"
eq "execute: authenticated and service_role yes, anon no, public no" "$(P -c "select has_function_privilege('authenticated','public.decide_deadline_change(bigint,text,text)','execute')::text||has_function_privilege('service_role','public.decide_deadline_change(bigint,text,text)','execute')::text||has_function_privilege('anon','public.decide_deadline_change(bigint,text,text)','execute')::text||has_function_privilege('public','public.decide_deadline_change(bigint,text,text)','execute')::text")" "truetruefalsefalse"
eq "after 224: the 221-era second extension (first already approved) now approves" "$(dec b $x2 approve)" ok

# ── on time / late ──
nt 2 2027-01-15; a=$(ch 2 2027-01-10T12:00:00+08 client_delay 2027-01-12T12:00:00+08 2027-01-22)
eq "on time: acknowledge refused (it is excusable)" "$(dec b $a acknowledge)" wrong_pairing
eq "on time: approve" "$(dec b $a approve)" ok
nt 3 2027-01-15; a=$(ch 3 2027-01-10T12:00:00+08 client_delay 2027-01-18T12:00:00+08 2027-01-22)
eq "late vs baseline: approve refused" "$(dec b $a approve)" wrong_pairing
eq "late vs baseline: acknowledge" "$(dec b $a acknowledge)" ok
nt 4 2027-01-15; a=$(ch 4 2027-01-10T12:00:00+08 internal 2027-01-10T12:00:00+08 2027-01-22)
eq "internal reason: approve refused" "$(dec b $a approve)" wrong_pairing
eq "internal reason: acknowledge" "$(dec b $a acknowledge)" ok

# ── chains ──
nt 5 2027-01-15; x1=$(ch 5 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 5 2027-01-20T12:00:00+08 scope_change 2027-01-20T12:00:00+08 2027-01-29); x3=$(ch 5 2027-01-28T12:00:00+08 client_delay 2027-01-28T12:00:00+08 2027-02-05)
eq "chain: second before the first is approved is refused (in force is still the baseline)" "$(dec b $x2 approve)" wrong_pairing
eq "chain: first approves" "$(dec b $x1 approve)" ok
eq "chain: second approves against the first's date (01-22)" "$(dec b $x2 approve)" ok
eq "chain: third approves against the second's date (01-29)" "$(dec b $x3 approve)" ok
nt 6 2027-01-15; x1=$(ch 6 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 6 2027-01-25T12:00:00+08 scope_change 2027-01-25T12:00:00+08 2027-01-29)
dec b $x1 approve >/dev/null
eq "chain: second logged after the moved deadline (01-25 > 01-22): approve refused" "$(dec b $x2 approve)" wrong_pairing
eq "chain: ... and it can be acknowledged" "$(dec b $x2 acknowledge)" ok
nt 7 2027-01-15; x1=$(ch 7 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 7 2027-01-20T12:00:00+08 scope_change 2027-01-20T12:00:00+08 2027-01-29)
dec b $x1 reject >/dev/null
eq "a rejected earlier row does not move the date: second approve refused" "$(dec b $x2 approve)" wrong_pairing
nt 8 2027-01-15; x1=$(ch 8 2027-01-10T12:00:00+08 internal 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 8 2027-01-20T12:00:00+08 scope_change 2027-01-20T12:00:00+08 2027-01-29)
dec b $x1 acknowledge >/dev/null
eq "an acknowledged internal row does not move the date: second approve refused" "$(dec b $x2 approve)" wrong_pairing
nt 9 2027-01-15; x1=$(ch 9 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 9 2027-01-20T12:00:00+08 scope_change 2027-01-20T12:00:00+08 2027-01-29)
eq "an UNDECIDED earlier row does not move the date: second approve refused" "$(dec b $x2 approve)" wrong_pairing
nt 10 2027-01-15; x1=$(ch 10 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-12); x2=$(ch 10 2027-01-11T12:00:00+08 scope_change 2027-01-14T12:00:00+08 2027-01-20)
dec b $x1 approve >/dev/null
eq "an earlier approved row that moves the date EARLIER (01-12 < baseline) does not shrink it: second (01-14) still approves" "$(dec b $x2 approve)" ok

# ── midnight edge (Manila) ──
nt 11 2027-01-15; a=$(ch 11 2027-01-10T12:00:00+08 client_delay '2027-01-15T23:59:00+08' 2027-01-22)
eq "midnight: reason at 23:59 Manila on the baseline day (15:59Z) approves" "$(dec b $a approve)" ok
nt 12 2027-01-15; a=$(ch 12 2027-01-10T12:00:00+08 client_delay '2027-01-16T00:01:00+08' 2027-01-22)
eq "midnight: reason at 00:01 Manila the next day (16:01Z, same UTC date) is refused" "$(dec b $a approve)" wrong_pairing
nt 13 2027-01-15; x1=$(ch 13 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 13 2027-01-20T12:00:00+08 scope_change '2027-01-22T23:59:00+08' 2027-01-29)
dec b $x1 approve >/dev/null
eq "midnight: second reason at 23:59 Manila on the moved date approves" "$(dec b $x2 approve)" ok
nt 14 2027-01-15; x1=$(ch 14 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22); x2=$(ch 14 2027-01-20T12:00:00+08 scope_change '2027-01-23T00:01:00+08' 2027-01-29)
dec b $x1 approve >/dev/null
eq "midnight: second reason at 00:01 Manila the day after the moved date is refused" "$(dec b $x2 approve)" wrong_pairing

# ── callers (unchanged rules) ──
nt 15 2027-01-15; a=$(ch 15 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22)
for u in 4:developer 5:hr 6:marketing 7:client; do eq "caller ${u#*:}: refused" "$(dec ${u%%:*} $a approve)" not_permitted; done
eq "the project owner (pm 3): own_project" "$(dec 3 $a approve)" own_project
eq "the recorder (pm a): own_change" "$(dec a $a approve)" own_change
eq "admin (not owner, not recorder): approve" "$(dec 1 $a approve)" ok
eq "already decided" "$(dec b $a approve)" already_decided
nt 16 2027-01-15 22222222-2222-2222-2222-222222222222; a=$(ch 16 2027-01-10T12:00:00+08 client_delay 2027-01-10T12:00:00+08 2027-01-22)
eq "test project hidden from a non-test pm: not_found" "$(dec b $a approve)" not_found
a=$(ch 1 2027-02-01T12:00:00+08 null null 2027-02-10)
eq "a change with no reason is not decidable" "$(dec b $a approve)" not_decidable
eq "unknown id" "$(dec b 999999 approve)" not_found

# ── TS agreement: every 516 ONTIME_ITEM_FIXTURES extension case ──
cat > "$S/emit.ts.in" <<'TS'
import { ONTIME_ITEM_FIXTURES } from "$FIX";
import { committedDate, isExcused, manilaDate } from "$DL";
const at = (s: string) => (s.length === 10 ? `${s}T12:00:00+08:00` : `${s}:00+08:00`);
const out: string[] = [];
let n = 0;
for (const f of ONTIME_ITEM_FIXTURES) {
  if (!f.extensions.length) continue;
  n++;
  const exts = [...f.extensions].sort((a, b) => at(a.recordedOn).localeCompare(at(b.recordedOn)));
  const decided: { reason: string | null; decision: string; reason_set_at: string; recorded_at: string; new_date: string }[] = [];
  const steps: string[] = [];
  for (const e of exts) {
    if (!e.reason) { steps.push("skip"); continue; } // reason null: not decidable, never moves the date
    const inForce = committedDate(f.baseline, decided)!;
    const row = { reason: e.reason, decision: "approve", reason_set_at: at(e.recordedOn), recorded_at: at(e.recordedOn), new_date: e.newDate };
    const excusable = isExcused(row, inForce);
    steps.push(`${e.reason}|${at(e.recordedOn)}|${e.newDate}|${excusable ? "approve" : "acknowledge"}`);
    if (excusable) decided.push(row);
  }
  out.push(`${f.id}~${f.baseline}~${steps.join(";")}~${committedDate(f.baseline, decided)}`);
}
console.log(out.join("\n"));
TS
TSROOT="${TSDIR:-$D}"
sed -e "s|\$FIX|$D/_docs/testing/516-score-fixtures|" -e "s|\$DL|$TSROOT/src/lib/scorecard/deadline|" "$S/emit.ts.in" > "$S/emit.ts"
npx tsx "$S/emit.ts" > "$S/cases.txt" 2>"$S/emit.err" || { bad "TS emit failed: $(head -3 "$S/emit.err")"; }
n=100; cases=0; steps=0
while IFS='~' read -r id base stepstr expected; do
  [ -z "$id" ] && continue
  n=$((n+1)); cases=$((cases+1)); nt $n $base
  IFS=';' read -ra ST <<< "$stepstr"
  allok=1
  for s in "${ST[@]}"; do
    [ "$s" = skip ] && continue
    IFS='|' read -r reason recorded newd want <<< "$s"
    opp=approve; [ "$want" = approve ] && opp=acknowledge
    cid=$(ch $n "$recorded" "$reason" "$recorded" "$newd")
    steps=$((steps+1))
    r1=$(dec b $cid $opp); r2=$(dec b $cid $want)
    [ "$r1" = wrong_pairing ] && [ "$r2" = ok ] || { allok=0; bad "TS agreement $id: $reason $recorded → $newd: opposite '$opp' gave '$r1' (want wrong_pairing), '$want' gave '$r2' (want ok)"; }
  done
  sqlfinal=$(P -c "select greatest(t.baseline_due_date, coalesce(max(c.new_date) filter (where c.decision='approve' and c.reason in ('scope_change','client_delay')), t.baseline_due_date)) from tasks t left join deadline_changes c on c.entity_type='task' and c.entity_id=t.id where t.id='$(tid $n)' group by t.baseline_due_date")
  [ "$sqlfinal" = "$expected" ] || { allok=0; bad "committed date $id: SQL in force $sqlfinal, TS committedDate $expected"; }
  [ $allok = 1 ] && ok "TS/SQL agree on every decision and on the final committed date in fixture '$id' ($expected)"
done < "$S/cases.txt"
eq "fixture cases with extensions fed through SQL" "$cases" "$(grep -c . "$S/cases.txt")"
[ "$steps" -ge 10 ] && ok "decision steps compared: $steps" || bad "too few decision steps ($steps)"

# ── rollback (221's function text, verbatim), idempotent re-apply ──
awk '/^-- ─── Rollback/{f=1;next} /^-- ──────/{if(f)exit} f{sub(/^-- ?/,""); print}' "$MIG" > "$S/rollback.sql"
P -v ON_ERROR_STOP=1 -f "$S/rollback.sql" >/dev/null 2>&1 && ok "rollback block runs" || bad "rollback block runs"
eq "rollback: function text = 221's (md5 of pg_get_functiondef)" "$(fdef)" "$FN221"
eq "rollback: ACL / security definer unchanged" "$(acl)" "$ACL221"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "224 re-applies after rollback" || bad "re-apply"
eq "re-apply restores the 224 text" "$(fdef)" "$FN224"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 && ok "224 idempotent" || bad "idempotent"
eq "idempotent: same text" "$(fdef)" "$FN224"

# ── prerequisite raises ──
P -v ON_ERROR_STOP=1 -c "alter table project_deliverables rename column baseline_due_date to baseline_x" >/dev/null
out=$(P -v ON_ERROR_STOP=1 -f "$MIG" 2>&1 | grep -o "Migration 224 needs migration 221" | head -1); eq "guard: needs 221" "$out" "Migration 224 needs migration 221"
P -v ON_ERROR_STOP=1 -c "alter table project_deliverables rename column baseline_x to baseline_due_date" >/dev/null
P -v ON_ERROR_STOP=1 -c "alter function decide_deadline_change(bigint,text,text) rename to decide_x" >/dev/null
out=$(P -v ON_ERROR_STOP=1 -f "$MIG" 2>&1 | grep -o "Migration 224 needs migration 219" | head -1); eq "guard: needs 219" "$out" "Migration 224 needs migration 219"
P -v ON_ERROR_STOP=1 -c "alter function decide_x(bigint,text,text) rename to decide_deadline_change" >/dev/null

[ $FAIL = 0 ] && echo "ALL PASSED" || { echo "FAILURES"; exit 1; }
