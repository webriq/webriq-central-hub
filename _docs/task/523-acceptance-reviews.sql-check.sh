#!/usr/bin/env bash
# Task 523 - real-chain check for migration 223 (acceptance_reviews, acceptance_reviews_guard, set_status_with_acceptance)
# on a throwaway local Postgres 17 built from the REAL chain (001-222 from the tree + 220 via EXTRA_MIGRATIONS until 533 is on allen-branch).
# Usage: EXTRA_MIGRATIONS=<dir with 220> bash _docs/task/523-acceptance-reviews.sql-check.sh <fresh-scratch-dir>   (Postgres 17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations"
PORT=54523; FAIL=0
mkdir -p "$S"
trap '$B/pg_ctl -D "$S/pg523" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg523" -U "$(whoami)" >/dev/null 2>&1 || { echo "initdb failed (scratch dir must be fresh)"; exit 1; }
$B/pg_ctl -D "$S/pg523" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg523.log" -w start >/dev/null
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
  { [ "$n" -le 195 ] || [ "$n" -ge 223 ]; } && continue
  Q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$S/err-$n.txt" || skipped="$skipped $n"
done
echo "196-222 applied from the tree (+ extra) (skipped so far:$skipped)"

for rel in status_events tasks tickets project_members role_permissions; do
  eq "real chain has $rel" "$(Q -c "select count(*) from pg_class where relname='$rel' and relkind='r'")" "1"
done
eq "217 (log_status_event), 181 (is_test_project) and 214 (tasks_guard_update) present" "$(Q -c "select (select count(*) from pg_proc where proname='log_status_event') || ',' || (select count(*) from pg_proc where proname='is_test_project') || ',' || (select count(*) from pg_trigger where tgname='tasks_guard_update')")" "1,1,1"
eq "no acceptance_reviews before 223" "$(Q -c "select count(*) from pg_class where relname='acceptance_reviews'")" "0"

U_PM=00000000-0000-0000-0000-0000000000a1   # project owner pm
U_PM2=00000000-0000-0000-0000-0000000000a2  # another pm (not owner, not the actor)
U_AD=00000000-0000-0000-0000-0000000000a3   # admin
U_D1=00000000-0000-0000-0000-0000000000d1   # developer assignee
U_D2=00000000-0000-0000-0000-0000000000d2   # developer, not on the task
U_TU=00000000-0000-0000-0000-0000000000e1   # test user
P1=b0000000-0000-0000-0000-000000000001; PT=b0000000-0000-0000-0000-0000000000f1
T1=c0000000-0000-0000-0000-000000000001; T2=c0000000-0000-0000-0000-000000000002; T3=c0000000-0000-0000-0000-000000000003
T4=c0000000-0000-0000-0000-000000000004; T5=c0000000-0000-0000-0000-000000000005; T6=c0000000-0000-0000-0000-000000000006
TT=c0000000-0000-0000-0000-0000000000f1; K1=d0000000-0000-0000-0000-000000000001; CK=c0000000-0000-0000-0000-0000000000c1
cat <<SQL | Q -v ON_ERROR_STOP=1 >/dev/null 2>"$S/err-fix.txt" || { echo "fixtures failed"; cat "$S/err-fix.txt"; exit 1; }
insert into auth.users (id, email) values ('$U_PM','pm@x'),('$U_PM2','pm2@x'),('$U_AD','ad@x'),('$U_D1','d1@x'),('$U_D2','d2@x'),('$U_TU','tu@x') on conflict do nothing;
update profiles set role='pm' where id in ('$U_PM','$U_PM2'); update profiles set role='admin' where id='$U_AD';
update profiles set role='developer' where id in ('$U_D1','$U_D2','$U_TU'); set role service_role; update profiles set is_test_user=true where id='$U_TU'; reset role;
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-0523','Acme') on conflict do nothing;
insert into projects (id, name, is_test, customer_id, project_type, project_id) values ('$P1','Acme site',false,'WRQ-CLIENT-0523','Content Site','ENT-0523-PROJ-01'),('$PT','Test project',true,'WRQ-CLIENT-0523','Content Site','ENT-0523-PROJ-02');
insert into project_members (project_id, user_id, is_owner) values ('$P1','$U_PM',true),('$P1','$U_PM2',false),('$P1','$U_D1',false),('$PT','$U_TU',true);
insert into tasks (id, project_id, title, status, kind, assignees, created_by, checklist_key) values
 ('$T1','$P1','T1 flow','for_client_approval','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$T2','$P1','T2 unreviewed first exit','for_client_approval','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$T3','$P1','T3 developer exit','for_client_approval','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$T4','$P1','T4 not an exit','in_progress','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$T5','$P1','T5 late records','for_client_approval','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$T6','$P1','T6 service role','for_client_approval','task',array['$U_D1']::uuid[],'$U_PM',null),
 ('$CK','$P1','CK checklist','for_client_approval','checklist',null,'$U_PM','ck-523'),
 ('$TT','$PT','TT test project','for_client_approval','task',array['$U_TU']::uuid[],'$U_TU',null);
insert into tickets (id, project_id, title, status) values ('$K1','$P1','K1 filed ticket','for_client_approval');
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
SEQ() { local uid=$1 role=$2; shift 2; local arr="" s; for s in "$@"; do arr="${arr:+$arr,}\$s\$$s\$s\$"; done; local u="null"; [ "$uid" != "null" ] && u="'$uid'"; Q -c "select t_seq($u,'$role',array[$arr])"; }
RUN() { Q -c "select t_run('$1', \$q\$$2\$q\$)"; }
# a persistent (committed) status change as a given session: service-role writes with a fixed actor are done through SET LOCAL in one psql transaction
AS() { local uid=$1 role=$2 stmt=$3; Q -v ON_ERROR_STOP=1 <<SQL2 >/dev/null 2>&1
begin; select set_config('test.uid','$uid',true); set local role $role; $stmt; commit;
SQL2
}
RPC() { echo "select set_status_with_acceptance('$1','$2','$3',$4,$5,$6,$7)"; }
REV() { Q -c "select coalesce(string_agg(submission_no || ':' || outcome || ':' || coalesce(return_reason,'-'), ',' order by submission_no), '-') from acceptance_reviews where entity_id='$1'"; }
EX() { Q -c "select count(*) from status_events where entity_id='$1' and from_status='for_client_approval'"; }
ST() { Q -c "select status from tasks where id='$1'"; }

# ── Apply 223 ──
Q -v ON_ERROR_STOP=1 -f "$M/223_acceptance_reviews.sql" >/dev/null 2>"$S/err-223.txt" && ok "223 applies on the real chain" || { bad "223 failed: $(cat "$S/err-223.txt")"; exit 1; }
eq "table + guard + RPC exist" "$(Q -c "select (select count(*) from pg_class where relname='acceptance_reviews') || ',' || (select count(*) from pg_trigger where tgname='acceptance_reviews_guard') || ',' || (select count(*) from pg_proc where proname='set_status_with_acceptance')")" "1,1,1"
eq "grants: no anon/PUBLIC execute on the RPC and the guard; no update/delete grant on the table" "$(Q -c "select has_function_privilege('anon','public.set_status_with_acceptance(text,uuid,text,text,text,text,boolean)','execute')::text || ',' || has_function_privilege('anon','public.acceptance_reviews_guard()','execute')::text || ',' || has_table_privilege('authenticated','public.acceptance_reviews','update')::text || ',' || has_table_privilege('authenticated','public.acceptance_reviews','delete')::text")" "false,false,false,false"

# ── A1: the RPC as the project pm (session) ──
eq "pm, no outcome, require=false: the status saves, no review, one exit event" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress null null null false)" "select status || '|' || (select count(*) from acceptance_reviews where entity_id='$T1') || '|' || (select count(*) from status_events where entity_id='$T1' and from_status='for_client_approval') from tasks where id='$T1'")" "in_progress|0|1"
eq "pm, no outcome, require=TRUE: acceptance_required (P0001), status unchanged" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress null null null true)")" "ERR:P0001"
eq "  (undone: T1 still for_client_approval)" "$(ST $T1)" "for_client_approval"
eq "major_correction without a reason: return_reason_required (22023)" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress "'major_correction'" null null true)")" "ERR:22023"
eq "accepted with a reason: invalid_return_reason (22023)" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress "'accepted'" "'new_scope'" null true)")" "ERR:22023"
eq "unknown outcome: invalid_outcome (22023)" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress "'great'" null null true)")" "ERR:22023"
eq "major_correction/not_as_instructed: one review, submission_no 1, recorded_by the pm, status saved" "$(SEQ $U_PM authenticated "$(RPC task $T1 in_progress "'major_correction'" "'not_as_instructed'" "'Wrong colours'" true)" "select (select submission_no || ':' || outcome || ':' || return_reason || ':' || (recorded_by = '$U_PM')::text || ':' || note from acceptance_reviews where entity_id='$T1') || '|' || (select status from tasks where id='$T1')")" "1:major_correction:not_as_instructed:true:Wrong colours|in_progress"
# make exits persistent for the ordinal tests: committed writes as the pm
AS $U_PM authenticated "$(RPC task $T1 in_progress "'major_correction'" "'not_as_instructed'" "'Wrong colours'" true)"
eq "committed: T1 has review 1" "$(REV $T1)" "1:major_correction:not_as_instructed"
AS $U_PM authenticated "update tasks set status='for_client_approval' where id='$T1'"
eq "the second exit writes submission_no 2" "$(SEQ $U_PM authenticated "$(RPC task $T1 closed "'accepted'" null null true)" "select string_agg(submission_no || ':' || outcome, ',' order by submission_no) from acceptance_reviews where entity_id='$T1'")" "1:major_correction,2:accepted"
# an unreviewed first exit still advances the ordinal
AS $U_PM authenticated "$(RPC task $T2 in_progress null null null false)"
AS $U_PM authenticated "update tasks set status='for_client_approval' where id='$T2'"
eq "T2: first exit unreviewed, second reviewed -> submission_no 2 (exits are counted, not reviews)" "$(SEQ $U_PM authenticated "$(RPC task $T2 in_progress "'accepted_minor'" null null true)" "select string_agg(submission_no || ':' || outcome, ',') from acceptance_reviews where entity_id='$T2'")" "2:accepted_minor"
eq "an outcome sent for a status change that is NOT an exit is ignored (no review, status saved)" "$(SEQ $U_PM authenticated "$(RPC task $T4 ready_for_qa "'accepted'" null null true)" "select status || '|' || (select count(*) from acceptance_reviews where entity_id='$T4') from tasks where id='$T4'")" "ready_for_qa|0"
eq "same status: changed=false, no raise even with require=true" "$(SEQ $U_PM authenticated "$(RPC task $T4 in_progress null null null true)")" '{"status": "in_progress", "changed": false}'

# ── developers: never blocked, never reviewing ──
eq "developer assignee leaves for_client_approval with no outcome (require=false): saves, no review" "$(SEQ $U_D1 authenticated "$(RPC task $T3 in_progress null null null false)" "select status || '|' || (select count(*) from acceptance_reviews where entity_id='$T3') from tasks where id='$T3'")" "in_progress|0"
eq "developer sending an outcome: refused by the insert policy (42501) and the status change rolls back with it" "$(SEQ $U_D1 authenticated "$(RPC task $T3 in_progress "'accepted'" null null false)")" "ERR:42501"
AS $U_D1 authenticated "$(RPC task $T3 in_progress null null null false)"
eq "committed developer exit: status in_progress, an exit event exists, no review (it is 'missing')" "$(ST $T3) $(EX $T3) $(REV $T3)" "in_progress 1 -"
EV3=$(Q -c "select id from status_events where entity_id='$T3' and from_status='for_client_approval'")
eq "missing outcomes = exit events with no review" "$(Q -c "select count(*) from status_events e where e.entity_type='task' and e.entity_id='$T3' and e.from_status='for_client_approval' and not exists (select 1 from acceptance_reviews r where r.exit_event_id=e.id)")" "1"

# ── the late record: direct insert as the session ──
INS() { echo "insert into acceptance_reviews (exit_event_id, outcome) values ($1, '$2')"; }
eq "a pm who is not the owner and not the actor can't record (42501 from the guard)" "$(RUN $U_PM2 "$(INS $EV3 accepted)")" "ERR:42501"
eq "a developer can't insert (42501, RLS)" "$(RUN $U_D2 "$(INS $EV3 accepted)")" "ERR:42501"
eq "the project owner pm records the developer's exit: submission_no 1, recorded_by stamped" "$(SEQ $U_PM authenticated "$(INS $EV3 accepted)" "select submission_no || ':' || (recorded_by='$U_PM')::text from acceptance_reviews where exit_event_id=$EV3")" "1:true"
eq "an admin can record it as well" "$(RUN $U_AD "$(INS $EV3 accepted_minor)")" "rows=1"
eq "an exit is recorded once: a second insert is a unique violation (23505)" "$(SEQ $U_PM authenticated "$(INS $EV3 accepted)" "$(INS $EV3 accepted)")" "ERR:23505"
eq "a forged recorded_by is overwritten by the session" "$(SEQ $U_PM authenticated "insert into acceptance_reviews (exit_event_id, outcome, recorded_by) values ($EV3, 'accepted', '$U_D1')" "select (recorded_by='$U_PM')::text from acceptance_reviews where exit_event_id=$EV3")" "true"
eq "major_correction with no return_reason: check constraint (23514)" "$(RUN $U_PM "insert into acceptance_reviews (exit_event_id, outcome) values ($EV3, 'major_correction')")" "ERR:23514"
eq "accepted with a return_reason: check constraint (23514)" "$(RUN $U_PM "insert into acceptance_reviews (exit_event_id, outcome, return_reason) values ($EV3, 'accepted', 'new_scope')")" "ERR:23514"
# an event that is not an exit
ENTER=$(Q -c "select id from status_events where entity_id='$T1' and from_status is distinct from 'for_client_approval' and to_status='for_client_approval' order by id limit 1")
[ -z "$ENTER" ] && ENTER=$(Q -c "select id from status_events where entity_id='$T1' and to_status='for_client_approval' order by id desc limit 1")
eq "an event that is not an exit from for_client_approval is refused (22023 not_an_exit)" "$(RUN $U_AD "$(INS ${ENTER:-0} accepted)")" "ERR:22023"
eq "an unknown event id is refused (22023)" "$(RUN $U_AD "$(INS 999999999 accepted)")" "ERR:22023"
eq "entity_type/entity_id that disagree with the event are refused (22023 entity_mismatch)" "$(RUN $U_AD "insert into acceptance_reviews (entity_type, entity_id, exit_event_id, outcome) values ('ticket', '$K1', $EV3, 'accepted')")" "ERR:22023"
eq "no update or delete for the pm: permission denied (42501)" "$(RUN $U_PM "update acceptance_reviews set outcome='accepted' where true") $(RUN $U_PM "delete from acceptance_reviews where true")" "ERR:42501 ERR:42501"

# ── service role (the route's adminClient): keeps recorded_by ──
AS $U_PM authenticated "update tasks set status='for_client_approval' where id='$T6'"
Q -v ON_ERROR_STOP=1 -c "update tasks set status='in_progress' where id='$T6'" >/dev/null
EV6=$(Q -c "select id from status_events where entity_id='$T6' and from_status='for_client_approval' order by id desc limit 1")
Q -v ON_ERROR_STOP=1 -c "insert into acceptance_reviews (exit_event_id, outcome, recorded_by) values ($EV6, 'new_request', '$U_PM2')" >/dev/null 2>&1 && eq "service role insert keeps the recorded_by it passes and checks no role" "$(Q -c "select (recorded_by='$U_PM2')::text || ':' || submission_no from acceptance_reviews where exit_event_id=$EV6")" "true:1" || bad "service role insert failed"

# ── tickets and checklist rows ──
eq "a filed ticket works through the same RPC (pm, outcome)" "$(SEQ $U_PM authenticated "$(RPC ticket $K1 closed "'accepted'" null null true)" "select status || '|' || (select entity_type || ':' || submission_no from acceptance_reviews where entity_id='$K1') from tickets where id='$K1'")" "closed|ticket:1"
eq "a checklist row (service role; sessions can't see them): the exit is not reviewed and require=true does not raise" "$(SEQ null service_role "$(RPC task $CK closed "'accepted'" null null true)" "select status || '|' || (select count(*) from acceptance_reviews where entity_id='$CK') from tasks where id='$CK'")" "closed|0"
Q -v ON_ERROR_STOP=1 -c "update tasks set status='in_progress' where id='$CK'" >/dev/null
CKEV=$(Q -c "select id from status_events where entity_id='$CK' and from_status='for_client_approval' order by id desc limit 1")
eq "a direct insert for a checklist exit is refused (22023)" "$(Q -c "select t_run('$U_AD', \$q\$insert into acceptance_reviews (exit_event_id, outcome) values ($CKEV, 'accepted')\$q\$)")" "ERR:22023"
eq "RPC: unknown entity (P0002) and bad entity type (22023)" "$(SEQ $U_PM authenticated "$(RPC task 00000000-0000-0000-0000-00000000dead closed null null null false)") $(SEQ $U_PM authenticated "$(RPC project $T1 closed null null null false)")" "ERR:P0002 ERR:22023"

# ── RLS read, R19-style test data ──
AS $U_TU authenticated "update tasks set status='for_client_approval' where id='$TT'"
AS $U_TU authenticated "$(RPC task $TT closed "'accepted'" null null true)"
eq "a Test User sees the review on the test project's task" "$(RUN $U_TU "select 1 from acceptance_reviews where entity_id='$TT' having count(*) = 1")" "rows=1"
eq "other staff (pm, developer, admin) do not see the test project's review" "$(SEQ $U_PM authenticated "select count(*)::text from acceptance_reviews where entity_id='$TT'") $(SEQ $U_D2 authenticated "select count(*)::text from acceptance_reviews where entity_id='$TT'") $(SEQ $U_AD authenticated "select count(*)::text from acceptance_reviews where entity_id='$TT'")" "0 0 0"
eq "staff read the real reviews: a developer sees T1's committed review" "$(SEQ $U_D2 authenticated "select count(*)::text from acceptance_reviews where entity_id='$T1'")" "1"
eq "a client / anon role reads nothing (no grant)" "$(Q -c "select has_table_privilege('anon','public.acceptance_reviews','select')::text")" "false"

# ── mutation: the guard is what computes submission_no and gates who records ──
Q -v ON_ERROR_STOP=1 -c "alter table acceptance_reviews disable trigger acceptance_reviews_guard" >/dev/null
eq "MUTATION guard disabled: a bare insert fails (submission_no is not computed, 23502)" "$(Q -c "select t_run('$U_AD', \$q\$insert into acceptance_reviews (exit_event_id, outcome) values (999, 'accepted')\$q\$)")" "ERR:23502"
Q -v ON_ERROR_STOP=1 -c "alter table acceptance_reviews enable trigger acceptance_reviews_guard" >/dev/null

# ── idempotent re-apply, verbatim rollback ──
Q -v ON_ERROR_STOP=1 -f "$M/223_acceptance_reviews.sql" >/dev/null 2>&1 && ok "223 re-applies cleanly (idempotent)" || bad "223 re-apply failed"
eq "re-apply keeps the rows and one guard trigger" "$(Q -c "select (select count(*) from acceptance_reviews) || ',' || (select count(*) from pg_trigger where tgname='acceptance_reviews_guard')")" "$(Q -c "select count(*) from acceptance_reviews"),1"
ROLLBACK_SQL=$(awk '/^-- ─── Rollback \(verbatim\)/{f=1;next} /^-- ───────/{f=0} f && /^-- /{sub(/^-- /,""); print}' "$M/223_acceptance_reviews.sql")
NEV=$(Q -c "select count(*) from status_events")
Q -v ON_ERROR_STOP=1 -c "begin;" -c "$ROLLBACK_SQL" -c "commit;" >/dev/null 2>"$S/err-rb.txt" && ok "rollback block runs" || bad "rollback block failed: $(cat "$S/err-rb.txt")"
eq "rollback: table, guard function and RPC are gone" "$(Q -c "select (select count(*) from pg_class where relname='acceptance_reviews') + (select count(*) from pg_proc where proname in ('set_status_with_acceptance','acceptance_reviews_guard'))")" "0"
eq "rollback: status history kept, 217's exit triggers intact" "$(Q -c "select (select count(*) from status_events) = $NEV") $(Q -c "select count(*) from pg_trigger where tgname='tasks_status_event_upd'")" "t 1"
Q -v ON_ERROR_STOP=1 -c "update tasks set status='open' where id='$T4'" >/dev/null && ok "status writes still work after the rollback"
Q -v ON_ERROR_STOP=1 -f "$M/223_acceptance_reviews.sql" >/dev/null 2>&1 && ok "223 applies again after a rollback" || bad "223 after rollback failed"

echo
if [ "$FAIL" = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
