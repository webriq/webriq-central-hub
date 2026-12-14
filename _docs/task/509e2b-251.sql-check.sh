#!/usr/bin/env bash
# Task 509e PR 2b — migration 251 (programme write RLS on my_permission()) on a throwaway local Postgres (loopback TCP) built from the REAL chain
# 001-250 (extension-dependent migrations fail and are skipped; 246, 247 and 248 are in the chain). 251 is held back until the baseline is captured.
# Proves: (1) at the defaults every role (admin, super_admin, pm, developer, marketing, hr, client, NULL role, a Test User) gets the SAME result for ~40
# programme operations before and after 251 (diff of the two matrices is empty), (2) 251 refuses to apply without 246 and leaves nothing behind,
# (3) 251 without 247 (seed rows deleted first) puts the 25 rows back and marketing keeps working, (4) the post-apply check SQL is ALL OK and goes red
# on 4 negative tests, (5) 251 twice is a no-op, writes no history, (6) settings flips: marketing none cuts off, pm all opens only the key's columns,
# non-programme rows stay under 201's keys, service_role / postgres bypass the guards, Test Users on test projects keep full access, add_deliverables stays
# app-only, (7) the guards fire first in alphabetical trigger order, (8) the rollback restores the exact pre-251 policies / triggers / function body,
# the matrix equals the baseline again, and 251 re-applies.
# Usage: bash _docs/task/509e2b-251.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
# The scratch dir must be new per run (nothing is deleted); the cluster is stopped on exit.
set -uo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; PORT=54251; FAIL=0
MIG="$D/supabase/migrations/251_programme_rls_my_permission.sql"; DOWN="$D/supabase/rollbacks/251_down.sql"; CHECK="$D/_docs/plan/check-migration-251.sql"; M246="$D/supabase/migrations/246_null_role_guards.sql"
mkdir -p "$S/mig"
for f in "$D"/supabase/migrations/*.sql; do case "$(basename "$f")" in 251_*|252_*) ;; *) ln -sf "$f" "$S/mig/$(basename "$f")";; esac; done
trap '$B/pg_ctl -D "$S/pg251" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg251" -U "$(whoami)" >/dev/null 2>&1
$B/pg_ctl -D "$S/pg251" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg251.log" -w start >/dev/null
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
for m in 160 181 196 201 221 246 247 248; do case " $skipped " in *" $m "*) bad "real chain: migration $m skipped";; *) ok "real chain: migration $m applied";; esac; done

# ── users, a project, programme + manual rows, a test project ──
U_ADM=00000000-0000-0000-0000-0000000000a1; U_SAD=00000000-0000-0000-0000-0000000000a2; U_PM=00000000-0000-0000-0000-0000000000a3; U_DEV=00000000-0000-0000-0000-0000000000a4
U_MKT=00000000-0000-0000-0000-0000000000a5; U_HR=00000000-0000-0000-0000-0000000000a6; U_CLI=00000000-0000-0000-0000-0000000000a7; U_TST=00000000-0000-0000-0000-0000000000a8
U_TPM=00000000-0000-0000-0000-0000000000aa; U_NUL=00000000-0000-0000-0000-0000000000ff; U_UNK=00000000-0000-0000-0000-0000000000a9
P1=11111111-0000-0000-0000-000000000001; PT=11111111-0000-0000-0000-000000000002; PT2=11111111-0000-0000-0000-000000000003
PH1=aaaaaaaa-0000-0000-0000-000000000001; PH2=aaaaaaaa-0000-0000-0000-000000000002; PH3=aaaaaaaa-0000-0000-0000-000000000003; PHM=aaaaaaaa-0000-0000-0000-000000000004; PHT=aaaaaaaa-0000-0000-0000-000000000005
DV1=bbbbbbbb-0000-0000-0000-000000000001; DVM=bbbbbbbb-0000-0000-0000-000000000002; DVT=bbbbbbbb-0000-0000-0000-000000000003
P -v ON_ERROR_STOP=1 >/dev/null 2>"$S/seed.err" <<SQL
insert into auth.users (id, email) values ('$U_ADM','adm@x'),('$U_SAD','sad@x'),('$U_PM','pm@x'),('$U_DEV','dev@x'),('$U_MKT','mkt@x'),('$U_HR','hr@x'),('$U_CLI','cli@x'),('$U_TST','tst@x'),('$U_UNK','unk@x'),('$U_TPM','tpm@x') on conflict do nothing;
update profiles set role='admin' where id='$U_ADM'; update profiles set role='super_admin' where id='$U_SAD'; update profiles set role='pm' where id='$U_PM'; update profiles set role='developer' where id='$U_DEV';
update profiles set role='marketing' where id in ('$U_MKT','$U_TST'); update profiles set role='hr' where id='$U_HR'; update profiles set role='client' where id='$U_CLI'; update profiles set role='pm' where id='$U_TPM';
insert into customers (customer_id, company_name) values ('WRQ-CLIENT-9201','Co');
insert into projects (id, customer_id, name, project_type, status) values ('$P1','WRQ-CLIENT-9201','Site','Content Site','active');
insert into projects (id, customer_id, name, project_type, status, is_test) values ('$PT','WRQ-CLIENT-9201','Test Site','Content Site','active', true),('$PT2','WRQ-CLIENT-9201','Test Site 2','Content Site','active', true);
insert into project_phases (id, project_id, name, source, phase_number, status) values
  ('$PH1','$P1','Phase 1','programme',1,'planned'),('$PH2','$P1','Phase 2','programme',2,'planned'),('$PH3','$P1','Phase 3','programme',3,'planned'),('$PH1'::uuid,'$P1','x','programme',1,'planned') on conflict do nothing;
insert into project_phases (id, project_id, name, source) values ('$PHM','$P1','Manual phase','manual');
insert into project_phases (id, project_id, name, source, phase_number, status) values ('$PHT','$PT','Test phase','programme',2,'planned');
insert into project_deliverables (id, project_id, name, source, phase_id, deliverable_key) values ('$DV1','$P1','Deliverable 1','programme','$PH2','dk1'),('$DVT','$PT','Test deliverable','programme','$PHT','dkt');
insert into project_deliverables (id, project_id, name, source, phase_id) values ('$DVM','$P1','Manual list','manual','$PHM');
insert into phase_programme_state (phase_id, wizard_data) values ('$PH1','{}'::jsonb),('$PHT','{}'::jsonb);
insert into onboarding_internal_deliverables (project_id, deliverable_key, status) values ('$P1','kickoff','pending');
SQL
P -c "begin; set local role service_role; update profiles set is_test_user=true where id in ('$U_TST','$U_TPM'); commit;" >/dev/null 2>>"$S/seed.err"
[ -s "$S/seed.err" ] && { bad "seed failed: $(head -3 "$S/seed.err")"; }
eq "seed: 5 programme phases + 1 manual (test project 1)" "$(P -c "select count(*) filter (where source='programme') || '/' || count(*) filter (where source='manual') from project_phases")" "4/1"
P -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<SQL && echo "NOTE role 'intern' accepted by profiles.role" || echo "NOTE profiles.role refuses an unknown role: the unknown-role cell is covered by the tsx check"
update profiles set role='intern' where id='$U_UNK';
SQL
# the NULL role: a user with NO profiles row ($U_NUL); get_my_role() = NULL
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

# ── the operation matrix ──
OPS=(
 "phase_status|update project_phases set status='completed', actual_completed_date=current_date where id='$PH2'"
 "phase_next_active|update project_phases set status='active', actual_start_date=current_date where id='$PH3'"
 "phase_name|update project_phases set name='x' where id='$PH2'"
 "phase_dates|update project_phases set due_date='2030-01-01' where id='$PH2'"
 "phase_manual_name|update project_phases set name='y' where id='$PHM'"
 "deliv_status|update project_deliverables set status='done', completed_at=now() where id='$DV1'"
 "deliv_due|update project_deliverables set due_date='2030-02-02' where id='$DV1'"
 "deliv_days|update project_deliverables set day_start=2 where id='$DV1'"
 "deliv_name|update project_deliverables set name='z' where id='$DV1'"
 "deliv_manual_name|update project_deliverables set name='w' where id='$DVM'"
 "state_wizard|update phase_programme_state set wizard_data='{\"a\":1}'::jsonb, updated_at=now() where phase_id='$PH1'"
 "state_override|update phase_programme_state set override_note='n' where phase_id='$PH1'"
 "state_upsert_wizard|insert into phase_programme_state (phase_id, wizard_data, updated_at) values ('$PH2','{\"a\":1}'::jsonb, now()) on conflict (phase_id) do update set wizard_data=excluded.wizard_data, updated_at=excluded.updated_at"
 "state_insert_override|insert into phase_programme_state (phase_id, wizard_data, override_note) values ('$PH3','{}'::jsonb,'n')"
 "oi_upsert|insert into onboarding_internal_deliverables (project_id, deliverable_key, status, updated_at) values ('$P1','kickoff','done', now()) on conflict (project_id, deliverable_key) do update set status=excluded.status, updated_at=excluded.updated_at"
 "oi_insert_new|insert into onboarding_internal_deliverables (project_id, deliverable_key, status) values ('$P1','new1','pending')"
 "ins_deliv_prog|insert into project_deliverables (project_id, name, source, phase_id, deliverable_key) values ('$P1','n9','programme','$PH2','k9')"
 "ins_phase_prog|insert into project_phases (project_id, name, source, phase_number) values ('$P1','n9','programme',9)"
 "ins_deliv_manual|insert into project_deliverables (project_id, name, source, phase_id) values ('$P1','m9','manual','$PHM')"
 "rpc_dates|select apply_programme_dates('$P1'::uuid, '{}'::jsonb, null, null, true)"
 "t_phase_status|update project_phases set status='completed', actual_completed_date=current_date where id='$PHT'"
 "t_phase_name|update project_phases set name='x' where id='$PHT'"
 "t_deliv_name|update project_deliverables set name='z' where id='$DVT'"
 "t_state_override|update phase_programme_state set override_note='n' where phase_id='$PHT'"
 "t_rpc_dates|select apply_programme_dates('$PT'::uuid, '{}'::jsonb, null, null, true)"
 "oi_rekey|update onboarding_internal_deliverables set project_id='$PT' where deliverable_key='kickoff'"
 "oi_insert_backdated|insert into onboarding_internal_deliverables (project_id, deliverable_key, status, created_at) values ('$P1','bd1','pending','2020-01-01')"
 "state_insert_backdated|insert into phase_programme_state (phase_id, wizard_data, created_at) values ('$PH3','{}'::jsonb,'2020-01-01')"
 "del_state|delete from phase_programme_state where phase_id='$PH1'"
 "del_oi|delete from onboarding_internal_deliverables where deliverable_key='kickoff'"
 "del_deliv_prog|delete from project_deliverables where id='$DV1'"
 "del_phase_prog|delete from project_phases where id='$PH3'"
)
MATRIX_USERS="admin:$U_ADM super_admin:$U_SAD pm:$U_PM developer:$U_DEV marketing:$U_MKT hr:$U_HR client:$U_CLI null_role:$U_NUL test_user_marketing:$U_TST"
matrix() {  # $1 = output file
  : > "$1"
  for ru in $MATRIX_USERS; do
    r=${ru%%:*}; u=${ru##*:}
    { echo "begin; set local role authenticated; set local test.uid = '$u';"
      for op in "${OPS[@]}"; do n=${op%%|*}; s=${op#*|}; printf "select '%s|%s|' || public.t_try(\$q\$%s\$q\$);\n" "$r" "$n" "$s"; done
      echo "rollback;"; } | P 2>&1 | /usr/bin/grep "|" >> "$1"
  done
}
op() { for o in "${OPS[@]}"; do [ "${o%%|*}" = "$1" ] && { echo "${o#*|}"; return; }; done; }
one() { # $1 uid, $2 stmt -> result of t_try in a rolled-back transaction
  printf "begin; set local role authenticated; set local test.uid = '%s'; select public.t_try(\$q\$%s\$q\$); rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^(ok|err):"
}
ONE_AS() { # $1 postgres|service_role, $2 stmt
  printf "begin; set local role %s; select public.t_try(\$q\$%s\$q\$); rollback;\n" "$1" "$2" | P 2>&1 | /usr/bin/grep -E "^(ok|err):"
}
snap() { # policies + triggers of the 4 tables + apply_programme_dates body
  P -c "select md5(coalesce((select string_agg(tablename||'/'||policyname||'/'||cmd||'/'||coalesce(qual,'')||'/'||coalesce(with_check,''), '|' order by tablename, policyname) from pg_policies where schemaname='public' and tablename in ('project_phases','project_deliverables','phase_programme_state','onboarding_internal_deliverables')),''))
              || '-' || md5(coalesce((select string_agg(c.relname||'/'||t.tgname, '|' order by c.relname, t.tgname) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relname in ('project_phases','project_deliverables','phase_programme_state','onboarding_internal_deliverables')),''))
              || '-' || md5(pg_get_functiondef('public.apply_programme_dates(uuid,jsonb,text,text,boolean)'::regprocedure))"
}

matrix "$S/base.txt"
LINES=$(wc -l < "$S/base.txt" | tr -d ' ')
eq "baseline matrix size (9 users x ${#OPS[@]} ops)" "$LINES" "$((9 * ${#OPS[@]}))"
R() { /usr/bin/grep "^$1|$2|" "$3" | cut -d'|' -f3; }
# absolute spot checks of the baseline (so an all-error matrix can't pass)
eq "baseline: marketing completes a phase" "$(R marketing phase_status "$S/base.txt")" "ok:1"
eq "baseline: marketing writes wizard data (upsert)" "$(R marketing state_upsert_wizard "$S/base.txt")" "ok:1"
eq "baseline: pm cannot complete a phase (RLS hides the row)" "$(R pm phase_status "$S/base.txt")" "ok:0"
eq "baseline: pm can edit a manual phase (201 key)" "$(R pm phase_manual_name "$S/base.txt")" "ok:1"
eq "baseline: hr cannot update a manual phase" "$(R hr phase_manual_name "$S/base.txt")" "ok:0"
eq "baseline: marketing RPC reschedule ok" "$(R marketing rpc_dates "$S/base.txt")" "ok:1"
eq "baseline: pm RPC refused" "$(R pm rpc_dates "$S/base.txt")" "err:42501"
eq "baseline: NULL role RPC refused (246)" "$(R null_role rpc_dates "$S/base.txt")" "err:42501"
eq "baseline: NULL role cannot update a phase" "$(R null_role phase_status "$S/base.txt")" "ok:0"
eq "baseline: marketing Test User, test project phase name" "$(R test_user_marketing t_phase_name "$S/base.txt")" "ok:1"
S0=$(snap)

# ── (2) 251 refuses to apply without 246 and leaves nothing behind (221's apply_programme_dates body = no coalesce) ──
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.apply_programme_dates(
  p_project_id uuid, p_patches jsonb, p_reason text default null, p_note text default null, p_require_reason boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.programme_effective_role(p_project_id) not in ('admin', 'super_admin', 'marketing') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  return '{}'::jsonb;
end $$;
SQL
SNAP_NO246=$(snap)
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/251-no246.err"; then bad "251 applied WITHOUT 246 (must refuse)"; else ok "251 refuses without 246: $(/usr/bin/grep -o 'needs migration 246[^"]*' "$S/251-no246.err" | head -1)"; fi
eq "no partial apply: policies, triggers and function unchanged" "$(snap)" "$SNAP_NO246"
eq "no partial apply: no marker function" "$(P -c "select count(*) from pg_proc where proname='programme_rls_converted'")" 0
eq "no partial apply: no guard triggers" "$(P -c "select count(*) from pg_trigger where tgname like '%guard_update' and tgrelid::regclass::text in ('project_phases','project_deliverables') or tgname in ('phase_programme_state_guard_write','onboarding_internal_deliverables_guard_write')")" 0
P -v ON_ERROR_STOP=1 -f "$M246" >/dev/null 2>&1 && ok "246 re-applied (restores its body)" || bad "246 re-apply failed"
eq "pre-251 snapshot restored to the baseline state" "$(snap)" "$S0"

# ── (3) 251 without 247: delete the seed rows first ──
P -c "delete from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')" >/dev/null
eq "247 absent: 0 programme write rows" "$(P -c "select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')")" 0
HIST0=$(P -c "select count(*) from role_permissions_history")
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/251.err"; then ok "251 applies on the real chain (without 247)"; else bad "251 applies: $(head -3 "$S/251.err")"; fi
eq "251 put the 25 seed rows back" "$(P -c "select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')")" 25
eq "seed wrote no history rows" "$(P -c "select count(*) from role_permissions_history")" "$HIST0"
eq "history trigger is enabled again" "$(P -c "select tgenabled from pg_trigger where tgname='role_permissions_log'")" O
matrix "$S/post.txt"
if diff -q "$S/base.txt" "$S/post.txt" >/dev/null; then ok "matrix after 251 == baseline (${LINES} cells, 247 absent before 251)"; else bad "matrix differs: $(diff "$S/base.txt" "$S/post.txt" | head -12 | tr '\n' ' ')"; fi

# ── (4) post-apply check SQL + negative tests ──
chk() { P -f "$CHECK" | tr '\n' ' '; }
case "$(chk)" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK";; *) bad "post-apply check SQL: $(chk)";; esac
neg() { case "$(chk)" in *"ALL OK|f"*) ok "negative: $1 turns the check red";; *) bad "negative: $1 did NOT turn the check red";; esac; }
P -c "alter table project_phases disable trigger project_phases_guard_update" >/dev/null; neg "a disabled guard trigger"; P -c "alter table project_phases enable trigger project_phases_guard_update" >/dev/null
P -c "create policy zz_all on project_deliverables for all to authenticated using (true)" >/dev/null; neg "a FOR ALL policy"; P -c "drop policy zz_all on project_deliverables" >/dev/null
P -c "grant execute on function public.project_deliverables_guard_update() to anon" >/dev/null; neg "anon execute on a guard"; P -c "revoke execute on function public.project_deliverables_guard_update() from anon" >/dev/null
P -c "delete from role_permissions where role='marketing' and action='programme.reschedule'" >/dev/null; neg "a missing seed row"; P -c "insert into role_permissions (role, action, scope) values ('marketing','programme.reschedule','all')" >/dev/null
P -c "create policy zz_upd on project_phases for update to authenticated using (true)" >/dev/null; neg "an extra permissive UPDATE policy on project_phases"; P -c "drop policy zz_upd on project_phases" >/dev/null
P -c "create policy zz_ins on onboarding_internal_deliverables for insert to authenticated with check (true)" >/dev/null; neg "an extra INSERT policy on onboarding_internal_deliverables"; P -c "drop policy zz_ins on onboarding_internal_deliverables" >/dev/null
P -c "create policy zz_test_user_all on phase_programme_state for update to authenticated using (true)" >/dev/null; neg "an extra policy named like *_test_user_all"; P -c "drop policy zz_test_user_all on phase_programme_state" >/dev/null
P -c "create policy zz_del on project_deliverables for delete to authenticated using (true)" >/dev/null; neg "an extra DELETE policy on project_deliverables"; P -c "drop policy zz_del on project_deliverables" >/dev/null
P -c "drop trigger onboarding_internal_deliverables_guard_write on onboarding_internal_deliverables" >/dev/null; neg "a dropped onboarding guard trigger"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 || bad "re-apply to restore the onboarding guard trigger"
P -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create or replace function public.project_phases_guard_update() returns trigger language plpgsql set search_path = public as $$ begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if old.source is distinct from 'programme' and new.source is distinct from 'programme' then return new; end if;
  if get_my_is_test_user() and is_test_project(new.project_id) then return new; end if;
  return new; end $$;
SQL
neg "the Test-User skip weakened to new.project_id only in project_phases_guard_update"
P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>&1 || bad "re-apply to restore project_phases_guard_update"
case "$(chk)" in *"ALL OK|t"*) ok "check green again after restoring";; *) bad "check not green after restoring: $(chk)";; esac

# ── (5) idempotent ──
SNAP251=$(snap); HIST1=$(P -c "select count(*) from role_permissions_history")
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/251b.err"; then ok "251 re-applies (idempotent)"; else bad "251 re-apply: $(head -3 "$S/251b.err")"; fi
eq "re-apply: same policies / triggers / function" "$(snap)" "$SNAP251"
eq "re-apply: still 25 rows, no new history" "$(P -c "select count(*) from role_permissions")/$(P -c "select count(*) from role_permissions_history")" "$(P -c "select count(*) from role_permissions")/$HIST1"
eq "trigger order on project_deliverables" "$(P -c "select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='project_deliverables'::regclass and not tgisinternal and (tgtype & 1)=1 and (tgtype & 2)=2")" "project_deliverables_guard_update < project_deliverables_protect_general < project_deliverables_set_baseline_due_date"
eq "trigger order on project_phases" "$(P -c "select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='project_phases'::regclass and not tgisinternal and (tgtype & 1)=1 and (tgtype & 2)=2")" "project_phases_guard_update < project_phases_set_baseline_due_date"

# ── (6) settings flips ──
SET() { P -c "update role_permissions set scope='$3' where role='$1' and action='programme.$2'" >/dev/null; }
RESET() { for k in update_deliverables reschedule complete_phase edit_wizard_data; do SET marketing $k all; SET pm $k none; done; SET pm add_deliverables all; }
# marketing narrowed
SET marketing complete_phase none;       eq "marketing complete_phase=none: phase status refused (row hidden)" "$(one $U_MKT "$(op phase_status)")" "ok:0"; RESET
SET marketing update_deliverables none;  eq "marketing update_deliverables=none (reschedule all): status column refused" "$(one $U_MKT "$(op deliv_status)")" "err:42501"
eq "  ... date column still allowed" "$(one $U_MKT "$(op deliv_due)")" "ok:1"
eq "  ... internal deliverable upsert refused (RLS)" "$(one $U_MKT "$(op oi_upsert)")" "err:42501"; RESET
SET marketing reschedule none;           eq "marketing reschedule=none: date column refused" "$(one $U_MKT "$(op deliv_due)")" "err:42501"
eq "  ... RPC refused" "$(one $U_MKT "$(op rpc_dates)")" "err:42501"
eq "  ... status column still allowed" "$(one $U_MKT "$(op deliv_status)")" "ok:1"; RESET
SET marketing update_deliverables none; SET marketing reschedule none; eq "marketing both deliverable keys none: no reach (row hidden)" "$(one $U_MKT "$(op deliv_status)")" "ok:0"; RESET
SET marketing edit_wizard_data none;     eq "marketing edit_wizard_data=none: wizard update hidden" "$(one $U_MKT "$(op state_wizard)")" "ok:0"
eq "  ... upsert insert path refused" "$(one $U_MKT "$(op state_upsert_wizard)")" "err:42501"; RESET
# pm widened (raw settings rows; the UI cannot do this without a ceiling)
SET pm complete_phase all;               eq "pm complete_phase=all: status columns ok" "$(one $U_PM "$(op phase_status)")" "ok:1"
eq "  ... next phase active ok" "$(one $U_PM "$(op phase_next_active)")" "ok:1"
eq "  ... name column refused by the guard" "$(one $U_PM "$(op phase_name)")" "err:42501"
eq "  ... due_date refused" "$(one $U_PM "$(op phase_dates)")" "err:42501"
eq "  ... insert still refused" "$(one $U_PM "$(op ins_phase_prog)")" "err:42501"
eq "  ... delete still hidden" "$(one $U_PM "$(op del_phase_prog)")" "ok:0"; RESET
SET pm update_deliverables all;          eq "pm update_deliverables=all: status ok" "$(one $U_PM "$(op deliv_status)")" "ok:1"
eq "  ... due_date refused (needs reschedule)" "$(one $U_PM "$(op deliv_due)")" "err:42501"
eq "  ... name refused" "$(one $U_PM "$(op deliv_name)")" "err:42501"
eq "  ... internal deliverable upsert ok" "$(one $U_PM "$(op oi_upsert)")" "ok:1"; RESET
SET pm reschedule all;                   eq "pm reschedule=all: due_date ok" "$(one $U_PM "$(op deliv_due)")" "ok:1"
eq "  ... day_start ok" "$(one $U_PM "$(op deliv_days)")" "ok:1"
eq "  ... status refused" "$(one $U_PM "$(op deliv_status)")" "err:42501"
eq "  ... name refused" "$(one $U_PM "$(op deliv_name)")" "err:42501"
eq "  ... RPC ok" "$(one $U_PM "$(op rpc_dates)")" "ok:1"; RESET
SET pm edit_wizard_data all;             eq "pm edit_wizard_data=all: wizard_data update ok" "$(one $U_PM "$(op state_wizard)")" "ok:1"
eq "  ... upsert (insert + conflict path) ok" "$(one $U_PM "$(op state_upsert_wizard)")" "ok:1"
eq "  ... override_note update refused" "$(one $U_PM "$(op state_override)")" "err:42501"
eq "  ... insert with override_note refused" "$(one $U_PM "$(op state_insert_override)")" "err:42501"
eq "  ... delete still hidden" "$(one $U_PM "$(op del_state)")" "ok:0"; RESET
SET pm add_deliverables all;             eq "pm add_deliverables=all: raw insert still refused (app-only key, adminClient route)" "$(one $U_PM "$(op ins_deliv_prog)")" "err:42501"; RESET
# F1: a pm Test User with the keys must not move a real row into a test project (and may still move test -> test)
SET pm update_deliverables all; SET pm complete_phase all
eq "Test User pm (update_deliverables=all): real deliverable -> test project refused" "$(one $U_TPM "update project_deliverables set name='h', project_id='$PT' where id='$DV1'")" "err:42501"
eq "Test User pm: real deliverable, other column: name refused" "$(one $U_TPM "update project_deliverables set name='h' where id='$DV1'")" "err:42501"
eq "Test User pm: test deliverable -> other test project still passes" "$(one $U_TPM "update project_deliverables set name='h', project_id='$PT2' where id='$DVT'")" "ok:1"
eq "Test User pm (complete_phase=all): real phase -> test project refused" "$(one $U_TPM "update project_phases set name='h', project_id='$PT' where id='$PH3'")" "err:42501"
eq "Test User pm: test phase -> other test project still passes" "$(one $U_TPM "update project_phases set name='h', project_id='$PT2' where id='$PHT'")" "ok:1"
eq "Test User pm: test -> real project refused (new end is real)" "$(one $U_TPM "update project_deliverables set project_id='$P1' where id='$DVT'")" "err:42501"
RESET
# N2: widened update_deliverables holder keeps project_id / deliverable_key fixed
SET pm update_deliverables all
eq "pm update_deliverables=all: internal deliverable status update ok" "$(one $U_PM "update onboarding_internal_deliverables set status='done', updated_at=now() where deliverable_key='kickoff'")" "ok:1"
eq "  ... project_id re-key refused" "$(one $U_PM "$(op oi_rekey)")" "err:42501"
eq "  ... deliverable_key change refused" "$(one $U_PM "update onboarding_internal_deliverables set deliverable_key='other' where deliverable_key='kickoff'")" "err:42501"
eq "  ... back-dated insert refused" "$(one $U_PM "$(op oi_insert_backdated)")" "err:42501"
eq "  ... normal insert ok" "$(one $U_PM "$(op oi_insert_new)")" "ok:1"
eq "  ... upsert (insert + conflict path) ok" "$(one $U_PM "$(op oi_upsert)")" "ok:1"
eq "marketing (defaults): re-key and back-dated insert still allowed (old role)" "$(one $U_MKT "$(op oi_rekey)")/$(one $U_MKT "$(op oi_insert_backdated)")" "ok:1/ok:1"
RESET
# N3: wizard state created_at can't be back-dated by a key holder
SET pm edit_wizard_data all
eq "pm edit_wizard_data=all: back-dated insert refused" "$(one $U_PM "$(op state_insert_backdated)")" "err:42501"
eq "  ... created_at update refused" "$(one $U_PM "update phase_programme_state set created_at='2020-01-01' where phase_id='$PH1'")" "err:42501"
RESET
eq "developer widened to reschedule: still refused on name" "$(P -c "update role_permissions set scope='all' where role='developer' and action='programme.reschedule'; select 1" | head -1 >/dev/null; one $U_DEV "$(op deliv_name)")" "err:42501"; SET developer reschedule none
# non-programme rows stay under 201's keys, untouched by the programme keys and by the guard
SET marketing complete_phase none; SET marketing update_deliverables none; SET marketing reschedule none; SET marketing edit_wizard_data none
eq "programme keys none: pm still edits a manual phase name (guard skips non-programme rows)" "$(one $U_PM "$(op phase_manual_name)")" "ok:1"
eq "programme keys none: pm still edits a manual list name" "$(one $U_PM "$(op deliv_manual_name)")" "ok:1"
eq "programme keys none: pm still inserts a manual list" "$(one $U_PM "$(op ins_deliv_manual)")" "ok:1"; RESET
P -c "update role_permissions set scope='none' where role='pm' and action='projects.manage_milestones'" >/dev/null
eq "projects.manage_milestones=none: pm manual phase hidden (201 key decides)" "$(one $U_PM "$(op phase_manual_name)")" "ok:0"
eq "  ... marketing programme phase still ok (complete_phase)" "$(one $U_MKT "$(op phase_status)")" "ok:1"
P -c "update role_permissions set scope='all' where role='pm' and action='projects.manage_milestones'" >/dev/null
# bypass: postgres / service_role / SECURITY DEFINER are not guarded
eq "superuser (postgres): programme phase name update ok (guard bypass by current_user)" "$(ONE_AS "$(whoami)" "$(op phase_name)")" "ok:1"
eq "service_role: programme phase name update ok" "$(ONE_AS service_role "$(op phase_name)")" "ok:1"
eq "service_role: wizard insert with override_note ok" "$(ONE_AS service_role "$(op state_insert_override)")" "ok:1"
# Test User: full access on a test project (181 *_test_user_all) even with every key none
SET marketing complete_phase none; SET marketing update_deliverables none; SET marketing reschedule none; SET marketing edit_wizard_data none
eq "Test User (marketing, keys none): test project phase name ok (181 policy + guard skip)" "$(one $U_TST "$(op t_phase_name)")" "ok:1"
eq "Test User: test project deliverable name ok" "$(one $U_TST "$(op t_deliv_name)")" "ok:1"
eq "Test User: real project phase hidden (keys none)" "$(one $U_TST "$(op phase_status)")" "ok:0"; RESET
# the Wizard shapes at the defaults
eq "marketing: complete-phase shape (status + actual_completed_date)" "$(one $U_MKT "$(op phase_status)")" "ok:1"
eq "marketing: deliverables/[key] shape (status + completed_at)" "$(one $U_MKT "$(op deliv_status)")" "ok:1"
eq "marketing: internal-deliverables upsert (insert new + conflict)" "$(one $U_MKT "$(op oi_upsert)")/$(one $U_MKT "$(op oi_insert_new)")" "ok:1/ok:1"
eq "marketing: wizard-data upsert, both the insert path and the conflict path" "$(one $U_MKT "$(op state_upsert_wizard)")/$(one $U_MKT "$(op state_wizard)")" "ok:1/ok:1"
matrix "$S/post2.txt"
if diff -q "$S/base.txt" "$S/post2.txt" >/dev/null; then ok "matrix after the flips + RESET == baseline"; else bad "matrix differs after the flips: $(diff "$S/base.txt" "$S/post2.txt" | head -8 | tr '\n' ' ')"; fi

# ── (8) rollback ──
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$S/down.err"; then ok "251_down applies"; else bad "251_down: $(head -3 "$S/down.err")"; fi
eq "rollback: policies / triggers / apply_programme_dates identical to pre-251 (246 body)" "$(snap)" "$S0"
eq "rollback: marker gone" "$(P -c "select count(*) from pg_proc where proname='programme_rls_converted'")" 0
eq "rollback: seed rows stay" "$(P -c "select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')")" 25
matrix "$S/rolled.txt"
if diff -q "$S/base.txt" "$S/rolled.txt" >/dev/null; then ok "matrix after rollback == baseline"; else bad "matrix differs after rollback: $(diff "$S/base.txt" "$S/rolled.txt" | head -8 | tr '\n' ' ')"; fi
if P -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>&1; then ok "251_down is re-runnable"; else bad "251_down second run failed"; fi
if P -v ON_ERROR_STOP=1 -f "$MIG" >/dev/null 2>"$S/251c.err"; then ok "251 re-applies after the rollback"; else bad "251 after rollback: $(head -3 "$S/251c.err")"; fi
eq "re-apply after rollback: same snapshot as the first apply" "$(snap)" "$SNAP251"
case "$(chk)" in *"ALL OK|t"*) ok "post-apply check SQL: ALL OK after the re-apply";; *) bad "post-apply check SQL after re-apply: $(chk)";; esac
matrix "$S/post3.txt"
if diff -q "$S/base.txt" "$S/post3.txt" >/dev/null; then ok "matrix after the re-apply == baseline"; else bad "matrix differs after the re-apply"; fi

echo; if [ $FAIL = 0 ]; then echo "ALL PASS"; else echo "SOME FAILED"; exit 1; fi
