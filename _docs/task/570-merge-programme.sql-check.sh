#!/usr/bin/env bash
# Task 570 — project merge vs unified programme rows, on a throwaway local Postgres (loopback TCP, no unix socket) built from the REAL
# migration chain (supabase/migrations/*.sql in order; migrations that need pg_cron / vector / supabase_vault fail and are skipped — none of
# them touch the tables used here). The REAL buildPlan + runContainers + runTasks (via _docs/task/570-merge-programme.harness.ts, run
# with tsx) produce the executor's UPDATE statements; they are replayed as service_role, exactly like the execute route (adminClient).
# Each scenario runs OLD (what merge loaded before 570: the milestones/tasklists views) then NEW (project_phases/project_deliverables
# without source='programme' + the programme index), inside a transaction that is rolled back.
#   A  two post-cutover projects with identical programme names      B  diverged source (custom phase 6, renamed/source-only deliverables,
#   C  keep-both chosen on folded programme phases/deliverables          a task under a renamed deliverable, target lacks the checklist row)
# Usage: bash _docs/task/570-merge-programme.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17, node_modules)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54571; FAIL=0
TSX="$D/node_modules/.bin/tsx"
trap '$B/pg_ctl -D "$S/pg570" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg570" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg570" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg570.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt "$@"; }
ok()  { echo "PASS  $1"; }
bad() { echo "FAIL  $1"; FAIL=1; }
eq()  { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2' expected '$3'"; fi; }
ge()  { if [ "$2" -ge "$3" ] 2>/dev/null; then ok "$1 ($2)"; else bad "$1: got '$2' expected >= $3"; fi; }

# ── 1. Supabase stand-ins + the real chain ──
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
for f in $(ls "$D"/supabase/migrations/*.sql | sort); do
  if P -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then applied=$((applied+1)); else skipped="$skipped $(basename "$f" .sql | cut -d_ -f1)"; fi
done
echo "migrations: $applied applied cleanly, skipped (extension-dependent):$skipped"
for rel in project_phases project_deliverables phase_programme_state tasks milestones tasklists; do
  eq "real chain has $rel" "$(P -c "select count(*) from pg_class where relname='$rel'")" "1"
done
eq "unique index (project_id, phase_number)" "$(P -c "select count(*) from pg_indexes where indexname='project_phases_project_phase_number_uq'")" "1"

# ── 2. seed: deterministic ids so a load and a later replay see the same rows ──
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1','admin@x'), ('00000000-0000-0000-0000-0000000000a2','pm@x') on conflict do nothing;
update profiles set role='admin' where id='00000000-0000-0000-0000-0000000000a1'; update profiles set role='pm' where id='00000000-0000-0000-0000-0000000000a2';
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9001','Merge Co');
insert into projects (id, customer_id, name, project_type, status, uses_customer_phases_engine, programme_started_at) values
 ('11111111-1111-1111-1111-111111111111','WRQ-CLIENT-9001','SRC site','Content Site','active', true, now()),
 ('22222222-2222-2222-2222-222222222222','WRQ-CLIENT-9001','TGT site','Content Site','active', true, now());
do $$
declare p uuid; ph uuid; d uuid; n int; k int; tag text;
begin
  foreach p in array array['11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222']::uuid[] loop
    tag := case when p='11111111-1111-1111-1111-111111111111' then 'S' else 'T' end;
    for n in 1..5 loop
      ph := md5('ph'||tag||n)::uuid;
      insert into project_phases (id, project_id, name, source, phase_number, position, status, day_start, day_end)
        values (ph, p, 'Phase '||n, 'programme', n, n, case when n=1 then 'completed' when n=2 then 'active' else 'planned' end, (n-1)*20+1, n*20);
      insert into phase_programme_state (phase_id) values (ph);
      for k in 1..2 loop
        d := md5('dl'||tag||n||k)::uuid;
        insert into project_deliverables (id, project_id, phase_id, name, source, deliverable_key, position, status)
          values (d, p, ph, 'P'||n||' deliverable '||k, 'programme', 'p'||n||'k'||k, k, 'pending');
        if n = 2 then insert into tasks (id, project_id, title, milestone_id, tasklist_id, status) values (md5('tk'||tag||n||k)::uuid, p, tag||' task P2 d'||k, ph, d, 'open'); end if;
        if n = 1 and k = 1 then insert into tasks (id, project_id, title, milestone_id, tasklist_id, kind, checklist_key, status) values (md5('tk'||tag||'chk')::uuid, p, tag||' checklist', ph, d, 'checklist', 'kickoff_call', 'open'); end if;
      end loop;
    end loop;
    insert into project_phases (id, project_id, name, source) values (md5('manual'||tag)::uuid, p, 'Manual milestone '||tag, 'manual');
  end loop;
end $$;
SQL
SP() { P -c "select md5('ph'||'S'||$1)::uuid"; }; SD() { P -c "select md5('dl'||'S'||$1||$2)::uuid"; }

# scenario set-ups (applied inside each transaction, then rolled back)
SETUP_A=""
read -r -d '' SETUP_B <<'SQL' || true
insert into project_phases (id, project_id, name, source, phase_number, position, status, day_start, day_end) values ('cccccccc-cccc-cccc-cccc-cccccccccccc','11111111-1111-1111-1111-111111111111','Extra review (custom)','programme',6,6,'planned',101,110);
insert into phase_programme_state (phase_id) values ('cccccccc-cccc-cccc-cccc-cccccccccccc');
insert into project_deliverables (id, project_id, phase_id, name, source, deliverable_key, position, status) values ('dddddddd-dddd-dddd-dddd-dddddddddddd','11111111-1111-1111-1111-111111111111','cccccccc-cccc-cccc-cccc-cccccccccccc','Custom review item','programme','p6k1',1,'pending');
update project_deliverables set name='Renamed by PM' where project_id='11111111-1111-1111-1111-111111111111' and deliverable_key='p3k1';
update project_deliverables set name='Source-only item' where project_id='11111111-1111-1111-1111-111111111111' and deliverable_key='p4k2';
insert into tasks (id, project_id, title, milestone_id, tasklist_id, status) values
  (md5('tk-custom')::uuid,'11111111-1111-1111-1111-111111111111','S task custom phase','cccccccc-cccc-cccc-cccc-cccccccccccc','dddddddd-dddd-dddd-dddd-dddddddddddd','open'),
  (md5('tk-renamed')::uuid,'11111111-1111-1111-1111-111111111111','S task renamed deliverable', md5('phS3')::uuid, md5('dlS31')::uuid,'open');
delete from tasks where title='T checklist';
SQL

# the JSON a loadProject() would build for both projects (view-based = OLD, table-based + programme index = NEW), as the session role
LOADQ="select json_build_object('id', p.id, 'name', p.name, 'customerId', p.customer_id,
  'tasks', coalesce((select json_agg(json_build_object('id',t.id,'title',t.title,'status',t.status,'parent_task_id',t.parent_task_id,'tasklist_id',t.tasklist_id,'milestone_id',t.milestone_id,'deliverable_id',t.deliverable_id,'phase_id',t.phase_id,'kind',t.kind,'checklist_key',t.checklist_key)) from tasks t where t.project_id=p.id),'[]'),
  'viewTasklists', coalesce((select json_agg(json_build_object('id',l.id,'name',l.name)) from tasklists l where l.project_id=p.id),'[]'),
  'viewMilestones', coalesce((select json_agg(json_build_object('id',m.id,'name',m.name,'status',m.status)) from milestones m where m.project_id=p.id),'[]'),
  'tasklists', coalesce((select json_agg(json_build_object('id',d.id,'name',d.name)) from project_deliverables d where d.project_id=p.id and d.source<>'programme'),'[]'),
  'milestones', coalesce((select json_agg(json_build_object('id',x.id,'name',x.name,'status',x.status)) from project_phases x where x.project_id=p.id and x.source<>'programme'),'[]'),
  'programme', json_build_object(
     'phases', coalesce((select json_agg(json_build_object('id',x.id,'phase_number',x.phase_number)) from project_phases x where x.project_id=p.id and x.source='programme'),'[]'),
     'deliverables', coalesce((select json_agg(json_build_object('id',d.id,'phase_id',d.phase_id,'deliverable_key',d.deliverable_key,'name',d.name)) from project_deliverables d where d.project_id=p.id and d.source='programme'),'[]')),
  'oldHasProgramme', (select count(*) from customer_phases c where c.project_id=p.id) > 0,
  'newHasProgramme', (select count(*) from project_phases x where x.project_id=p.id and x.source='programme') > 0)
from projects p where p.id in ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222') order by p.name;"
load()  { # setup uid -> json lines
  { echo "begin;"; echo "$1"; echo "set role authenticated; select set_config('test.uid','$2',false);"; echo "$LOADQ"; echo "rollback;"; } | P 2>/dev/null | grep '^{'; }
SNAP="create temp table snap as select id, project_id from project_phases where source='programme' union all select id, project_id from project_deliverables where source='programme';"
METRICS="
select 'M|prog_rows_moved|'||count(*) from (select s.id from snap s join project_phases x on x.id=s.id where x.project_id<>s.project_id union all select s.id from snap s join project_deliverables d on d.id=s.id where d.project_id<>s.project_id) z;
select 'M|S_programme_phases|'||count(*) from project_phases where source='programme' and project_id='11111111-1111-1111-1111-111111111111';
select 'M|T_programme_phases|'||count(*) from project_phases where source='programme' and project_id='22222222-2222-2222-2222-222222222222';
select 'M|xref_deliverables|'||count(*) from project_deliverables d join project_phases p on p.id=d.phase_id where d.project_id<>p.project_id;
select 'M|xref_tasks|'||count(*) from tasks t where exists (select 1 from project_phases p where p.id=t.milestone_id and p.project_id<>t.project_id) or exists (select 1 from project_deliverables d where d.id=t.tasklist_id and d.project_id<>t.project_id);
select 'M|task:'||t.title||'|'||(case when t.project_id='22222222-2222-2222-2222-222222222222' then 'T' else 'S' end)||'/'||coalesce((select 'T:'||d.deliverable_key from project_deliverables d where d.id=t.tasklist_id and d.project_id='22222222-2222-2222-2222-222222222222'),'-')||'/'||coalesce((select 'P'||p.phase_number from project_phases p where p.id=t.milestone_id and p.project_id='22222222-2222-2222-2222-222222222222'),'-') from tasks t order by t.title;
select 'M|manual_milestones_on_T|'||count(*) from project_phases where source='manual' and project_id='22222222-2222-2222-2222-222222222222';"
replay() { # setup ops-file -> M|k|v lines plus E|n errors
  { echo '\set ON_ERROR_ROLLBACK on'; echo "begin;"; echo "$1"; echo "$SNAP"; echo "set role service_role;"; cat "$2"; echo "reset role;"; echo "$METRICS"; echo "rollback;"; } | $B/psql -h 127.0.0.1 -p $PORT -d postgres -X -qAt 2>&1 | grep -E '^(M\||ERROR)' ; }
val() { echo "$1" | grep "^M|$2|" | head -1 | cut -d'|' -f3; }
errs() { echo "$1" | grep -c '^ERROR' || true; }

run() { # name setup mode decisions -> sets OUT (replay output) and HU (heads-up line)
  local name=$1 setup=$2 mode=$3 dec=${4:-{\}}
  load "$setup" 00000000-0000-0000-0000-0000000000a2 > "$S/$name-pm.json"
  load "$setup" 00000000-0000-0000-0000-0000000000a1 > "$S/$name-admin.json"
  HU=$(DECISIONS="$dec" "$TSX" "$D/_docs/task/570-merge-programme.harness.ts" "$S/$name-pm.json" $mode "$S/$name-$mode-pm.sql" | grep HEADSUP)
  DECISIONS="$dec" "$TSX" "$D/_docs/task/570-merge-programme.harness.ts" "$S/$name-admin.json" $mode "$S/$name-$mode-admin.sql" >/dev/null
  if diff -q "$S/$name-$mode-pm.sql" "$S/$name-$mode-admin.sql" >/dev/null; then ok "$name/$mode: PM and admin produce identical statements (writes use service_role)"; else bad "$name/$mode: PM and admin statements differ"; fi
  OUT=$(replay "$setup" "$S/$name-$mode-pm.sql")
}

echo; echo "════ Scenario A: identical programme names ════"
run A "$SETUP_A" old
eq "OLD A: no programme warning for two post-cutover projects (part 1 bug)" "$HU" 'HEADSUP []'
eq "OLD A: programme rows moved between projects" "$(val "$OUT" prog_rows_moved)" "0"
run A "$SETUP_A" new
case "$HU" in *"Both projects have a programme timeline"*) ok "NEW A: both-programme warning shown";; *) bad "NEW A: warning missing: $HU";; esac
eq "NEW A: programme rows moved" "$(val "$OUT" prog_rows_moved)" "0"
eq "NEW A: cross-project references (deliverables)" "$(val "$OUT" xref_deliverables)" "0"
eq "NEW A: cross-project references (tasks)" "$(val "$OUT" xref_tasks)" "0"
eq "NEW A: source task under P2 d1 re-pointed at the target's same deliverable + phase" "$(val "$OUT" 'task:S task P2 d1')" "T/T:p2k1/P2"
eq "NEW A: source task under P2 d2 re-pointed" "$(val "$OUT" 'task:S task P2 d2')" "T/T:p2k2/P2"
eq "NEW A: source checklist stays on the source" "$(val "$OUT" 'task:S checklist')" "S/-/-"
eq "NEW A: manual milestone still moves" "$(val "$OUT" manual_milestones_on_T)" "2"
eq "NEW A: no errors" "$(errs "$OUT")" "0"

echo; echo "════ Scenario B: diverged source ════"
run B "$SETUP_B" old
eq "OLD B: custom programme phase moved into the target (target now has 6)" "$(val "$OUT" T_programme_phases)" "6"
ge "OLD B: programme rows moved between projects" "$(val "$OUT" prog_rows_moved)" "3"
ge "OLD B: dangling cross-project deliverable references" "$(val "$OUT" xref_deliverables)" "2"
# (OLD runs today's executor over the old loaded rows, so it shows the container behaviour only; the old checklist move rule is not replayed)
run B "$SETUP_B" new
eq "NEW B: programme rows moved" "$(val "$OUT" prog_rows_moved)" "0"
eq "NEW B: source keeps its 6 programme phases, target its 5" "$(val "$OUT" S_programme_phases)/$(val "$OUT" T_programme_phases)" "6/5"
eq "NEW B: cross-project references (deliverables)" "$(val "$OUT" xref_deliverables)" "0"
eq "NEW B: cross-project references (tasks)" "$(val "$OUT" xref_tasks)" "0"
eq "NEW B: task under a renamed deliverable follows the same key" "$(val "$OUT" 'task:S task renamed deliverable')" "T/T:p3k1/P3"
eq "NEW B: task under the custom phase 6 is unlinked, kept in the target" "$(val "$OUT" 'task:S task custom phase')" "T/-/-"
eq "NEW B: source checklist stays on the source (target lacks the key)" "$(val "$OUT" 'task:S checklist')" "S/-/-"
eq "NEW B: no errors" "$(errs "$OUT")" "0"

echo; echo "════ Scenario C: keep-both on folded programme rows (and forged decisions) ════"
DEC_C="{\"milestone:$(SP 3)\":\"keep-both\",\"milestone:$(SP 2)\":\"keep-both\",\"tasklist:$(SD 2 1)\":\"keep-both\",\"milestone:$(SP 5)\":\"move\"}"
# OLD: the wizard offers keep-both on a folded programme phase; the move hits the unique index mid-merge
run C "$SETUP_A" old "$DEC_C"
ge "OLD C: executor statement fails with a unique-index violation" "$(errs "$OUT")" "1"
run C "$SETUP_A" new "$DEC_C"
eq "NEW C: no programme phase/deliverable appears as a finding, so keep-both is not offered" "$(grep -c . "$S/C-new-pm.sql" >/dev/null; DECISIONS="$DEC_C" "$TSX" "$D/_docs/task/570-merge-programme.harness.ts" "$S/C-pm.json" new "$S/C-chk.sql" | grep FINDINGS)" "FINDINGS 0 container"
eq "NEW C: forged keep-both/move decisions on programme ids: no errors" "$(errs "$OUT")" "0"
eq "NEW C: forged decisions move no programme row" "$(val "$OUT" prog_rows_moved)" "0"
eq "NEW C: statements identical to the no-decision run (decisions on programme ids are inert)" "$(cat "$S/C-new-pm.sql" | md5)" "$(cat "$S/A-new-pm.sql" | md5)"

echo
[ "$FAIL" = 0 ] && echo "ALL CHECKS PASSED" || { echo "SOME CHECKS FAILED"; exit 1; }
