#!/usr/bin/env bash
# Task 430 PR C2 — equivalence of the `milestones` / `tasklists` compat views and the explicit-filter queries on project_phases / project_deliverables
# (src/lib/projects/work-breakdown-visibility.ts) on a throwaway local Postgres (loopback TCP) built from the REAL chain (001-248 + 251; 249/250 are not
# written yet and are held back). Every caller shape, for admin / super_admin / pm / developer / marketing / hr / client / NULL role / two Test Users /
# anon / service_role (the adminClient path): READ shapes compare the ordered rows view-vs-base; WRITE shapes compare the outcome (rows / error) and the
# resulting table state view-vs-base; upsert shapes (Zoho import/sync, seed.ts, seed-custom-phases) run as service_role. A negative test breaks the filter
# and must go red.
# Usage: bash _docs/task/430c2-views-off.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17; nothing is deleted)
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=${PORT:-54253}; FAIL=0
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 249_*|25[02-9]_*|2[6-9]*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pgc2" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pgc2" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pgc2" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pgc2.log" -w start >/dev/null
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
for m in 181 201 246 248 251; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done
eq "views exist with security_invoker + check_option" "$(P -c "select count(*) from pg_class where relname in ('milestones','tasklists') and relkind='v' and reloptions @> array['security_invoker=true','check_option=cascaded']")" 2

# ── fixtures ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_SAD=00000000-0000-0000-0000-0000000000a2; U_PM=00000000-0000-0000-0000-0000000000a3; U_DEV=00000000-0000-0000-0000-0000000000a4
U_MKT=00000000-0000-0000-0000-0000000000a5; U_HR=00000000-0000-0000-0000-0000000000a6; U_CLI=00000000-0000-0000-0000-0000000000a7; U_TST=00000000-0000-0000-0000-0000000000a8
U_TPM=00000000-0000-0000-0000-0000000000aa; U_NUL=00000000-0000-0000-0000-0000000000ff
P1=11111111-0000-0000-0000-000000000001; P2=11111111-0000-0000-0000-000000000004; PT=11111111-0000-0000-0000-000000000002
PH1=aaaaaaaa-0000-0000-0000-000000000001; PH2=aaaaaaaa-0000-0000-0000-000000000002; PHM=aaaaaaaa-0000-0000-0000-000000000004; PHN=aaaaaaaa-0000-0000-0000-000000000006
PHT1=aaaaaaaa-0000-0000-0000-000000000007; PHT2=aaaaaaaa-0000-0000-0000-000000000005; PH21=aaaaaaaa-0000-0000-0000-000000000008; PHZ=aaaaaaaa-0000-0000-0000-000000000009
DV1=bbbbbbbb-0000-0000-0000-000000000001; DVM=bbbbbbbb-0000-0000-0000-000000000002; DVN=bbbbbbbb-0000-0000-0000-000000000004; DVH=bbbbbbbb-0000-0000-0000-000000000005
DVT1=bbbbbbbb-0000-0000-0000-000000000006; DVT2=bbbbbbbb-0000-0000-0000-000000000003; DV21=bbbbbbbb-0000-0000-0000-000000000007; DVO=bbbbbbbb-0000-0000-0000-000000000008
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/seed.err" <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_SAD','sad@x'),('$U_PM','pm@x'),('$U_DEV','dev@x'),('$U_MKT','mkt@x'),('$U_HR','hr@x'),('$U_CLI','cli@x'),('$U_TST','tst@x'),('$U_TPM','tpm@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='super_admin' where id='$U_SAD'; update profiles set role='pm' where id in ('$U_PM','$U_TPM'); update profiles set role='developer' where id='$U_DEV';
update profiles set role='marketing' where id in ('$U_MKT','$U_TST'); update profiles set role='hr' where id='$U_HR'; update profiles set role='client' where id='$U_CLI';
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9201','Co');
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9201','Site','Content Site','active'),('$P2','WRQ-CLIENT-9201','Site 2','Content Site','active');
insert into projects (id, customer_id, name, project_type, status, is_test) values ('$PT','WRQ-CLIENT-9201','Test Site','Content Site','active', true);
-- P1: programme Phase 1 (hidden), Phase 2, a manual phase, a programme row with NULL phase_number (visible), a zoho phase with external_id, a hidden Phase 1 with an external_id
insert into project_phases (id, project_id, name, source, phase_number, status, position, external_id) values
  ('$PH1','$P1','Phase 1','programme',1,'planned',1,'zx-ph-hidden'),('$PH2','$P1','Phase 2','programme',2,'planned',2,null),('$PH21','$P2','Phase 1','programme',1,'planned',1,null);
insert into project_phases (id, project_id, name, source, position, external_id) values ('$PHM','$P1','Manual phase','manual',3,'zx-ph-vis'),('$PHZ','$P1','Zoho phase','zoho_import',4,'zx-ph-zoho');
insert into project_phases (id, project_id, name, source, phase_number, position) values ('$PHN','$P1','Programme no number','programme',null,5);
insert into project_phases (id, project_id, name, source, phase_number, position) values ('$PHT1','$PT','Test P1','programme',1,1),('$PHT2','$PT','Test P2','programme',2,2);
insert into project_deliverables (id, project_id, name, source, phase_id, position, external_id, deliverable_key) values
  ('$DV1','$P1','D under P2','programme','$PH2',1,null,'dk1'),('$DVH','$P1','D under hidden P1','programme','$PH1',2,'zx-dv-hidden','dkh'),('$DV21','$P2','D under hidden P1 of p2','programme','$PH21',1,null,'dk21'),
  ('$DVT1','$PT','Test D hidden','programme','$PHT1',1,null,'dkt1'),('$DVT2','$PT','Test D vis','programme','$PHT2',2,null,'dkt2');
insert into project_deliverables (id, project_id, name, source, phase_id, position, external_id) values ('$DVM','$P1','Manual list','manual','$PHM',3,'zx-dv-vis'),('$DVN','$P1','List without phase','manual',null,4,null),('$DVO','$P1','List in null-number phase','manual','$PHN',5,null);
SQL
P -c "begin; set local role service_role; update profiles set is_test_user=true where id in ('$U_TST','$U_TPM'); commit;" >/dev/null 2>>"$S/seed.err"
[ -s "$S/seed.err" ] && bad "seed failed: $(head -3 "$S/seed.err")"
eq "seed: hidden phases / hidden deliverables via the views" "$(P -c "select (select count(*) from project_phases) - (select count(*) from milestones) || '/' || ((select count(*) from project_deliverables) - (select count(*) from tasklists))")" "3/3"
P -c "select count(*) from profiles where id='$U_NUL'" | { read n; eq "NULL-role user has no profile row" "$n" 0; }
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.t_try(stmt text) returns text language plpgsql as $$
declare n int;
begin
  begin execute stmt; get diagnostics n = row_count; return 'ok:' || n;
  exception when others then return 'err:' || sqlstate; end;
end $$;
grant execute on function public.t_try(text) to authenticated, service_role, anon;
SQL

VIS_PH="(source <> 'programme' or phase_number is null or phase_number <> 1)"           # = VISIBLE_PHASE_OR
HID_ALL="(select id from project_phases where source='programme' and phase_number=1)"   # = hiddenPhaseIds / hiddenPhaseIdsAll
VM="id,project_id,external_id,name,description,start_date,due_date,status,position,day_start,day_end,created_by,created_at,updated_at"     # MILESTONE_COLS
VT="id,project_id,external_id,name,position,is_default,phase_id,day_start,day_end,created_at,updated_at"                                    # TASKLIST_COLS (milestone_id = phase_id)
VTV="id,project_id,external_id,name,position,is_default,milestone_id,day_start,day_end,created_at,updated_at"                               # the view's own column list
agg() { echo "(select coalesce(string_agg(t::text, ';'), '') from ($1) t)"; }
ROLES="admin:authenticated:$U_ADM super_admin:authenticated:$U_SAD pm:authenticated:$U_PM developer:authenticated:$U_DEV marketing:authenticated:$U_MKT hr:authenticated:$U_HR client:authenticated:$U_CLI null_role:authenticated:$U_NUL test_user_marketing:authenticated:$U_TST test_user_pm:authenticated:$U_TPM anon:anon: service_role:service_role:"

# ── READ shapes: (name | view-query | base-query); results are compared as ordered text ──
RD=()
rd() { RD+=("$1|$2|$3"); }
for pid in $P1 $P2 $PT; do
  rd "phases_list_$pid"  "select $VM from milestones where project_id='$pid' order by position asc nulls last, id"  "select $VM from project_phases where project_id='$pid' and $VIS_PH order by position asc nulls last, id"
  rd "tasklists_list_$pid" "select $VTV from tasklists where project_id='$pid' order by position asc nulls last, created_at asc, id" "select $VT from project_deliverables where project_id='$pid' and (phase_id is null or phase_id not in (select id from project_phases where project_id='$pid' and source='programme' and phase_number=1)) order by position asc nulls last, created_at asc, id"
  rd "phases_count_$pid" "select count(*) from milestones where project_id='$pid'" "select count(*) from project_phases where project_id='$pid' and $VIS_PH"
done
for id in $PH1 $PH2 $PHM $PHN $PHT1 $PHT2 $PH21; do
  rd "phase_by_id_$id" "select $VM from milestones where id='$id'" "select $VM from project_phases where id='$id' and $VIS_PH"
  rd "phase_by_id_project_$id" "select name from milestones where id='$id' and project_id='$P1'" "select name from project_phases where id='$id' and project_id='$P1' and $VIS_PH"
done
for id in $DV1 $DVM $DVN $DVH $DVO $DVT1 $DVT2 $DV21; do
  rd "tasklist_by_id_$id" "select $VTV from tasklists where id='$id'" "select $VT from project_deliverables d where id='$id' and (phase_id is null or phase_id not in (select id from project_phases where source='programme' and phase_number=1))"
  # readVisibleTasklistPhase / milestoneForTasklist: list read by id, then isPhaseHidden(phase) → null
  rd "tasklist_phase_of_$id" "select milestone_id from tasklists where id='$id'" "select phase_id from project_deliverables d where id='$id' and not exists (select 1 from project_phases p where p.id=d.phase_id and p.source='programme' and p.phase_number=1)"
done
for ph in $PH1 $PH2 $PHM $PHT1; do
  rd "phase_first_list_$ph" "select id from tasklists where milestone_id='$ph' order by position asc nulls last, created_at asc limit 1" "select id from project_deliverables where phase_id='$ph' and (select not exists (select 1 from project_phases p where p.id='$ph' and p.source='programme' and p.phase_number=1)) order by position asc nulls last, created_at asc limit 1"
  rd "phase_lists_$ph" "select id from tasklists where milestone_id='$ph' order by id" "select id from project_deliverables where phase_id='$ph' and (select not exists (select 1 from project_phases p where p.id='$ph' and p.source='programme' and p.phase_number=1)) order by id"
done
# cross-project / Zoho maps / external_id lookups / orders count (no per-project hidden list)
rd "zoho_milestone_map" "select id, external_id from milestones order by id" "select id, external_id from project_phases where $VIS_PH order by id"
rd "zoho_tasklist_map"  "select id, external_id from tasklists order by id" "select id, external_id from project_deliverables where phase_id is null or phase_id not in $HID_ALL order by id"
rd "resolve_milestone_ext" "select id from milestones where external_id='zx-ph-hidden'" "select id from project_phases where external_id='zx-ph-hidden' and $VIS_PH"
rd "resolve_milestone_ext_vis" "select id from milestones where external_id='zx-ph-vis'" "select id from project_phases where external_id='zx-ph-vis' and $VIS_PH"
rd "resolve_tasklist_ext_hidden" "select id from tasklists where external_id='zx-dv-hidden'" "select id from project_deliverables d where external_id='zx-dv-hidden' and not exists (select 1 from project_phases p where p.id=d.phase_id and p.source='programme' and p.phase_number=1)"
rd "resolve_tasklist_ext_vis" "select id from tasklists where external_id='zx-dv-vis'" "select id from project_deliverables d where external_id='zx-dv-vis' and not exists (select 1 from project_phases p where p.id=d.phase_id and p.source='programme' and p.phase_number=1)"
rd "orders_count_P1" "select count(*) from milestones where project_id='$P1'" "select count(*) from project_phases where project_id='$P1' and $VIS_PH"
rd "deleted_summary_P2" "select count(*) from milestones where project_id='$P2'" "select count(*) from project_phases where project_id='$P2' and $VIS_PH"
rd "phase_ids_all_ordered" "select id from milestones order by position asc nulls last, id" "select id from project_phases where $VIS_PH order by position asc nulls last, id"

run_reads() {  # $1 = output file, $2 = which side (V|B), $3 = optional override for broken filters (sed expression)
  : > "$1"
  for ru in $ROLES; do
    r=${ru%%:*}; rest=${ru#*:}; pg=${rest%%:*}; u=${rest#*:}
    { echo "begin; set local role $pg; set local test.uid = '$u';"
      for q in "${RD[@]}"; do
        n=${q%%|*}; rest2=${q#*|}; vq=${rest2%%|*}; bq=${rest2#*|}
        [ "$2" = "B" ] && qq="$bq" || qq="$vq"
        [ -n "${3:-}" ] && [ "$2" = "B" ] && qq=$(echo "$qq" | sed -E "$3")
        printf "select '%s|%s|' || md5(%s) || ':' || length(%s);\n" "$r" "$n" "$(agg "$qq")" "$(agg "$qq")"
      done
      echo "rollback;"; } | P 2>&1 | /usr/bin/grep "|" >> "$1"
  done
}
run_reads "$S/rd_view.txt" V
run_reads "$S/rd_base.txt" B
NR=$(( ${#RD[@]} * 12 ))
eq "read matrix size (${#RD[@]} shapes x 12 callers)" "$(wc -l < "$S/rd_view.txt" | tr -d ' ')" "$NR"
if cmp -s "$S/rd_view.txt" "$S/rd_base.txt"; then ok "READ EQUIVALENCE: $NR cells, ordered rows identical view vs explicit filter (zero diff)"; else bad "read diff: $(diff "$S/rd_view.txt" "$S/rd_base.txt" | head -6)"; fi
# absolute spot checks so an all-empty matrix can't pass
cellv() { /usr/bin/grep "^$1|$2|" "$S/rd_view.txt" | cut -d'|' -f3; }
n1=$(cellv admin phases_count_$P1 | cut -d: -f2); eq "admin sees P1's 4 visible phases (Phase 1 hidden)" "$(P -c "set role authenticated; set test.uid='$U_ADM'; select count(*) from milestones where project_id='$P1'")" 4
eq "admin: hidden phase by id is empty" "$(cellv admin phase_by_id_$PH1 | cut -d: -f2)" 0
eq "client: same count both sides, not more than admin" "$([ "$(cellv client phases_count_$P1 | cut -d: -f2)" -le "$(cellv admin phases_count_$P1 | cut -d: -f2)" ] && echo yes)" yes
eq "service_role sees visible P1 phases" "$(P -c "begin; set local role service_role; select count(*) from milestones where project_id='$P1'; rollback;" | head -1)" 4

# ── WRITE shapes: (name | view stmt | base stmt | kind); kind exact = outcome AND state must be equal; refuse = both refused (err or 0 rows) with identical state ──
WR=()
wr() { WR+=("$1|$2|$3|$4"); }
wr "upd_phase_visible"   "update milestones set name='n1' where id='$PHM'"  "update project_phases set name='n1' where id='$PHM' and $VIS_PH" exact
wr "upd_phase_hidden"    "update milestones set name='n1' where id='$PH1'"  "update project_phases set name='n1' where id='$PH1' and $VIS_PH" exact
wr "upd_phase_null_number" "update milestones set status='active' where id='$PHN'" "update project_phases set status='active' where id='$PHN' and $VIS_PH" exact
wr "upd_phase_status_prog" "update milestones set status='active' where id='$PH2'" "update project_phases set status='active' where id='$PH2' and $VIS_PH" exact
wr "upd_phase_status_hidden" "update milestones set status='active' where id='$PH1'" "update project_phases set status='active' where id='$PH1' and $VIS_PH" exact
wr "upd_phase_test" "update milestones set name='n1' where id='$PHT2'" "update project_phases set name='n1' where id='$PHT2' and $VIS_PH" exact
wr "del_phase_visible"   "delete from milestones where id='$PHM'" "delete from project_phases where id='$PHM' and $VIS_PH" exact
wr "del_phase_hidden"    "delete from milestones where id='$PH1'" "delete from project_phases where id='$PH1' and $VIS_PH" exact
wr "ins_phase"           "insert into milestones (project_id, name, position) values ('$P1','new phase',9)" "insert into project_phases (project_id, name, position) values ('$P1','new phase',9)" exact
wr "ins_phase_test_proj" "insert into milestones (project_id, name, position) values ('$PT','new phase',9)" "insert into project_phases (project_id, name, position) values ('$PT','new phase',9)" exact
wr "ins_tasklist_nophase" "insert into tasklists (project_id, name) values ('$P1','new list')" "insert into project_deliverables (project_id, name) values ('$P1','new list')" exact
wr "ins_tasklist_phase"  "insert into tasklists (project_id, name, milestone_id, position) values ('$P1','new list','$PHM',1)" "insert into project_deliverables (project_id, name, phase_id, position) values ('$P1','new list','$PHM',1)" exact
wr "ins_tasklist_into_hidden" "insert into tasklists (project_id, name, milestone_id, position) values ('$P1','new list','$PH1',1)" "insert into project_deliverables (project_id, name, phase_id, position) select '$P1','new list','$PH1',1 where exists (select 1 from project_phases where id='$PH1' and $VIS_PH)" refuse
wr "upd_tasklist_position" "update tasklists set position=7 where id='$DVM'" "update project_deliverables set position=7 where id='$DVM' and (phase_id is null or phase_id not in $HID_ALL)" exact
wr "upd_tasklist_hidden" "update tasklists set position=7 where id='$DVH'" "update project_deliverables set position=7 where id='$DVH' and (phase_id is null or phase_id not in $HID_ALL)" exact
wr "move_tasklist_to_visible" "update tasklists set milestone_id='$PH2' where id='$DVM'" "update project_deliverables set phase_id='$PH2' where id='$DVM' and exists (select 1 from project_phases where id='$PH2' and $VIS_PH)" exact
wr "move_tasklist_to_hidden"  "update tasklists set milestone_id='$PH1' where id='$DVM'" "update project_deliverables set phase_id='$PH1' where id='$DVM' and exists (select 1 from project_phases where id='$PH1' and $VIS_PH)" refuse
wr "move_hidden_tasklist_out" "update tasklists set milestone_id='$PH2' where id='$DVH'" "update project_deliverables set phase_id='$PH2' where id='$DVH' and (phase_id is null or phase_id not in $HID_ALL)" exact
wr "move_tasklist_to_null" "update tasklists set milestone_id=null where id='$DVM'" "update project_deliverables set phase_id=null where id='$DVM'" exact
wr "del_tasklist_visible" "delete from tasklists where id='$DVM'" "delete from project_deliverables where id='$DVM' and (phase_id is null or phase_id not in $HID_ALL)" exact
wr "del_tasklist_hidden"  "delete from tasklists where id='$DVH'" "delete from project_deliverables where id='$DVH' and (phase_id is null or phase_id not in $HID_ALL)" exact
# service-role (adminClient) paths: generic-phase status updates, seed-custom-phases inserts, Zoho + seed.ts upserts
wr "gp_status_all" "update milestones set status='planned' where project_id='$P1'" "update project_phases set status='planned' where project_id='$P1' and $VIS_PH" exact
wr "seedcustom_phase" "insert into milestones (project_id, name, position, status, created_by, day_start, day_end) values ('$P1','Custom',0,'planned',null,1,5)" "insert into project_phases (project_id, name, position, status, created_by, day_start, day_end) values ('$P1','Custom',0,'planned',null,1,5)" exact
wr "seedcustom_list" "insert into tasklists (project_id, milestone_id, name, position, day_start, day_end) values ('$P1','$PHM','Custom list',0,1,2)" "insert into project_deliverables (project_id, phase_id, name, position, day_start, day_end) values ('$P1','$PHM','Custom list',0,1,2)" exact
UPS_PH_COLS="external_id, project_id, name, start_date, due_date, status, created_by"
UPS_PH_SET="name=excluded.name, start_date=excluded.start_date, due_date=excluded.due_date, status=excluded.status, created_by=excluded.created_by"
for c in fresh:zx-new conflict:zx-ph-vis conflict_zoho:zx-ph-zoho conflict_hidden:zx-ph-hidden; do
  k=${c%%:*}; e=${c##*:}; kind=exact; [ "$k" = conflict_hidden ] && kind=refuse
  guard=""; [ "$k" = conflict_hidden ] && guard=" where not exists (select 1 from project_phases where external_id='$e' and source='programme' and phase_number=1)"
  wr "zoho_milestone_upsert_$k" "insert into milestones ($UPS_PH_COLS) values ('$e','$P1','Z','2030-01-01','2030-02-01','active',null) on conflict (external_id) do update set $UPS_PH_SET" "insert into project_phases ($UPS_PH_COLS) select '$e','$P1','Z','2030-01-01','2030-02-01','active',null$guard on conflict (external_id) do update set $UPS_PH_SET" "$kind"
  wr "seed_milestone_ignoredup_$k" "insert into milestones (project_id, external_id, name, status) values ('$P1','$e','S','planned') on conflict (external_id) do nothing" "insert into project_phases (project_id, external_id, name, status) values ('$P1','$e','S','planned') on conflict (external_id) do nothing" exact
done
UPS_TL_SET="project_id=excluded.project_id, name=excluded.name, position=excluded.position, is_default=excluded.is_default, milestone_id=excluded.milestone_id"
UPS_TLB_SET="project_id=excluded.project_id, name=excluded.name, position=excluded.position, is_default=excluded.is_default, phase_id=excluded.phase_id"
for c in fresh:zx-newdv conflict:zx-dv-vis conflict_hidden:zx-dv-hidden; do
  k=${c%%:*}; e=${c##*:}; kind=exact; [ "$k" = conflict_hidden ] && kind=harden
  guard=""; [ "$k" = conflict_hidden ] && guard=" where not exists (select 1 from project_deliverables where external_id='$e' and phase_id in $HID_ALL)"
  wr "zoho_tasklist_upsert_$k" "insert into tasklists (external_id, project_id, name, position, is_default, milestone_id) values ('$e','$P1','Z',3,false,'$PHM') on conflict (external_id) do update set $UPS_TL_SET" "insert into project_deliverables (external_id, project_id, name, position, is_default, phase_id) select '$e','$P1','Z',3,false,'$PHM'$guard on conflict (external_id) do update set $UPS_TLB_SET" "$kind"
  wr "seed_tasklist_ignoredup_$k" "insert into tasklists (project_id, milestone_id, external_id, name, position) values ('$P1','$PHM','$e','S',0) on conflict (external_id) do nothing" "insert into project_deliverables (project_id, phase_id, external_id, name, position) values ('$P1','$PHM','$e','S',0) on conflict (external_id) do nothing" exact
done
wr "zoho_tasklist_upsert_into_hidden_phase" "insert into tasklists (external_id, project_id, name, position, is_default, milestone_id) values ('zx-newdv','$P1','Z',3,false,'$PH1') on conflict (external_id) do update set $UPS_TL_SET" "insert into project_deliverables (external_id, project_id, name, position, is_default, phase_id) select 'zx-newdv','$P1','Z',3,false,'$PH1' where exists (select 1 from project_phases where id='$PH1' and $VIS_PH) on conflict (external_id) do update set $UPS_TLB_SET" refuse
wr "seed_tasklist_into_hidden_phase" "insert into tasklists (project_id, milestone_id, external_id, name, position) values ('$P1','$PH1','zx-n2','S',0) on conflict (external_id) do nothing" "insert into project_deliverables (project_id, phase_id, external_id, name, position) select '$P1','$PH1','zx-n2','S',0 where exists (select 1 from project_phases where id='$PH1' and $VIS_PH) on conflict (external_id) do nothing" refuse
PROBE="select md5(coalesce((select string_agg(concat_ws('|', project_id, name, source, phase_number, status, position, external_id, start_date, due_date), ';' order by project_id, name, external_id, position) from project_phases), '') || '#' || coalesce((select string_agg(concat_ws('|', project_id, name, source, phase_id, position, external_id, is_default, day_start), ';' order by project_id, name, external_id, position) from project_deliverables), ''))"
run_writes() {  # $1 output, $2 V|B
  : > "$1"
  for ru in $ROLES; do
    r=${ru%%:*}; rest=${ru#*:}; pg=${rest%%:*}; u=${rest#*:}
    for w in "${WR[@]}"; do
      n=${w%%|*}; rest2=${w#*|}; vs=${rest2%%|*}; rest3=${rest2#*|}; bs=${rest3%%|*}; kind=${rest3##*|}
      [ "$2" = "B" ] && st="$bs" || st="$vs"
      out=$(printf "begin; set local role %s; set local test.uid = '%s'; create temp table _o as select public.t_try(\$q\$%s\$q\$) as r; reset role; select r || '|' || (%s) from _o; rollback;\n" "$pg" "$u" "$st" "$(echo "$PROBE" | sed 's/^select //')" | P 2>&1 | /usr/bin/grep -E "^(ok|err):" | head -1)
      echo "$r|$n|$kind|$out" >> "$1"
    done
  done
}
run_writes "$S/wr_view.txt" V
run_writes "$S/wr_base.txt" B
NW=$(( ${#WR[@]} * 12 ))
eq "write matrix size (${#WR[@]} shapes x 12 callers)" "$(wc -l < "$S/wr_view.txt" | tr -d ' ')" "$NW"
# exact cells: identical outcome + identical resulting state. refuse cells: both refused (err:* or ok:0) and identical state.
WDIFF=0; HARDEN_VIEW=""
while IFS= read -r line; do
  key=${line%|*|*}; : "$key"
  r=$(echo "$line" | cut -d'|' -f1); n=$(echo "$line" | cut -d'|' -f2); kind=$(echo "$line" | cut -d'|' -f3); vres=$(echo "$line" | cut -d'|' -f4); vstate=$(echo "$line" | cut -d'|' -f5)
  bl=$(/usr/bin/grep "^$r|$n|" "$S/wr_base.txt"); bres=$(echo "$bl" | cut -d'|' -f4); bstate=$(echo "$bl" | cut -d'|' -f5)
  if [ "$kind" = harden ]; then
    # the one deliberate divergence: ON CONFLICT DO UPDATE through the view updated a HIDDEN list when the new row (phase_id = a visible phase) passed the
    # check option, i.e. a Zoho external_id colliding with a hidden programme list re-homed it. The helper (upsertVisibleDeliverables) refuses instead:
    # base must be refused with an unchanged state. Unreachable in practice (programme list external_ids are 'programme-deliverable-<uuid>-N').
    bl=$(/usr/bin/grep "^$r|$n|" "$S/wr_base.txt"); bres=$(echo "$bl" | cut -d'|' -f4); bstate=$(echo "$bl" | cut -d'|' -f5)
    case "$bres" in err:*|ok:0) :;; *) WDIFF=$((WDIFF+1)); echo "  diff[$r/$n] base not refused: $bres";; esac
    HARDEN_VIEW="$HARDEN_VIEW $r=$vres"
  elif [ "$kind" = refuse ]; then
    vr=$vres; br=$bres; case "$vr" in err:*|ok:0) vr=refused;; esac; case "$br" in err:*|ok:0) br=refused;; esac
    # a refused view write may still be allowed to differ in the raw code; the state must be identical and, when the role could write at all, both refuse
    if [ "$vr" = refused ] && [ "$br" = refused ] && [ "$vstate" = "$bstate" ]; then :; else WDIFF=$((WDIFF+1)); echo "  diff[$r/$n] view=$vres base=$bres state:$([ "$vstate" = "$bstate" ] && echo same || echo DIFF)"; fi
  else
    if [ "$vres" = "$bres" ] && [ "$vstate" = "$bstate" ]; then :; else WDIFF=$((WDIFF+1)); echo "  diff[$r/$n] view=$vres base=$bres state:$([ "$vstate" = "$bstate" ] && echo same || echo DIFF)"; fi
  fi
done < "$S/wr_view.txt"
echo "NOTE deliberate hardening (view re-homed a hidden list on an upsert conflict): view results:$HARDEN_VIEW"
[ "$WDIFF" = 0 ] && ok "WRITE EQUIVALENCE: $NW cells (session roles, anon, service_role/adminClient incl. Zoho + seed upserts), identical outcome and resulting state" || bad "write diffs: $WDIFF"
# absolute spot checks on the view side (so an all-refused matrix can't pass)
wv() { /usr/bin/grep "^$1|$2|" "$S/wr_view.txt" | cut -d'|' -f4; }
eq "service_role: visible phase update works" "$(wv service_role upd_phase_visible)" "ok:1"
eq "service_role: hidden phase update touches 0 rows" "$(wv service_role upd_phase_hidden)" "ok:0"
eq "service_role: insert into hidden Phase 1 hits the view check option" "$(wv service_role ins_tasklist_into_hidden | cut -c1-3)" "err"
eq "service_role: moving a list into Phase 1 hits the view check option" "$(wv service_role move_tasklist_to_hidden | cut -c1-3)" "err"
eq "service_role: fresh Zoho milestone upsert inserts" "$(wv service_role zoho_milestone_upsert_fresh)" "ok:1"
eq "service_role: Zoho milestone upsert conflicting with a hidden Phase 1" "$(wv service_role zoho_milestone_upsert_conflict_hidden | cut -c1-3)" "err"
eq "service_role: fresh seed ignoreDuplicates upsert inserts" "$(wv service_role seed_milestone_ignoredup_fresh)" "ok:1"
eq "service_role: seed upsert on a visible conflict is a no-op" "$(wv service_role seed_milestone_ignoredup_conflict)" "ok:0"
echo "NOTE view result for seed ignoreDuplicates on a HIDDEN conflict: $(wv service_role seed_milestone_ignoredup_conflict_hidden); tasklist: $(wv service_role seed_tasklist_ignoredup_conflict_hidden)"

# ── NEGATIVE tests: break the filter and the equivalence must go red ──
run_reads "$S/rd_neg1.txt" B "s/ or phase_number is null//"
D1=$(diff "$S/rd_view.txt" "$S/rd_neg1.txt" | /usr/bin/grep -c '^<' || true)
[ "$D1" -gt 0 ] && ok "NEGATIVE 1: dropping 'phase_number is null' from the phase filter goes red ($D1 cells differ)" || bad "negative 1 stayed green"
run_reads "$S/rd_neg2.txt" B "s/phase_id is null or phase_id not in/phase_id not in/"
D2=$(diff "$S/rd_view.txt" "$S/rd_neg2.txt" | /usr/bin/grep -c '^<' || true)
[ "$D2" -gt 0 ] && ok "NEGATIVE 2: a plain NOT IN (NULL-phase lists dropped) goes red ($D2 cells differ)" || bad "negative 2 stayed green"
run_reads "$S/rd_neg3.txt" B "s/ and \(source <> 'programme' or phase_number is null or phase_number <> 1\)//"
D3=$(diff "$S/rd_view.txt" "$S/rd_neg3.txt" | /usr/bin/grep -c '^<' || true)
[ "$D3" -gt 0 ] && ok "NEGATIVE 3: no Phase 1 filter at all goes red ($D3 cells differ)" || bad "negative 3 stayed green"
echo; [ "$FAIL" = 0 ] && echo "ALL OK" || echo "FAILED"
exit $FAIL
