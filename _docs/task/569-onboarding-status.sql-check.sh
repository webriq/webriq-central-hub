#!/usr/bin/env bash
# Task 569 — applies migration 212 on a throwaway local Postgres (loopback TCP, no unix socket) with minimal stand-in tables
# (projects, project_phases, customer_phases + migration 109's old function/trigger) and checks:
#   the last programme phase completing flips onboarding_status to 'completed' and reopening flips it back; non-programme rows and
#   non-last phases don't; deleting the last phase re-derives; the backfill fixes drifted rows and writes nothing when already right;
#   the legacy customer_phases trigger is gone; recompute_onboarding_status() is not executable by anon/public (564 rule); an
#   `authenticated` writer's phase update still fires the recompute; the verbatim rollback restores 109's behaviour.
# Usage: bash _docs/task/569-onboarding-status.sql-check.sh <fresh-scratch-dir>   (needs Postgres 17 at /opt/homebrew/opt/postgresql@17)
set -euo pipefail
S=${1:?scratch dir}; B=/opt/homebrew/opt/postgresql@17/bin; D="$(cd "$(dirname "$0")/../.." && pwd)"; M="$D/supabase/migrations/212_onboarding_status_from_project_phases.sql"
PORT=54569
trap '$B/pg_ctl -D "$S/pg569" -m fast stop >/dev/null 2>&1 || true' EXIT
$B/initdb -D "$S/pg569" -U "$(whoami)" >/dev/null
$B/pg_ctl -D "$S/pg569" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" -l "$S/pg569.log" -w start >/dev/null
P() { $B/psql -h 127.0.0.1 -p $PORT -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
ok() { if [ "$2" = "$3" ]; then echo "PASS  $1 ($2)"; else echo "FAIL  $1: got '$2', expected '$3'"; FAILED=1; fi; }
FAILED=0
P <<'SQL'
create role anon; create role authenticated; create role service_role;
-- Supabase's default privileges: new functions are executable by PUBLIC/anon/authenticated/service_role
create table projects (id uuid primary key default gen_random_uuid(), name text, programme_started_at timestamptz,
  scheduled_onboarding_start_at timestamptz, onboarding_status text, target_handover_at timestamptz, updated_at timestamptz default now());
create table project_phases (id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  source text not null default 'manual' check (source in ('manual','programme','zoho_import')), phase_number smallint, position int,
  status text not null default 'planned' check (status in ('planned','active','completed','skipped','bypassed')));
create unique index on project_phases (project_id) where source = 'programme' and status = 'active';
create table customer_phases (id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
  status text, sort_order int);
grant select, insert, update, delete on project_phases, customer_phases to authenticated;
grant select, update on projects to authenticated;
-- ── migration 109's original function + trigger pair, verbatim ──
CREATE OR REPLACE FUNCTION recompute_onboarding_status(p_project_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_started timestamptz; v_scheduled timestamptz; v_last_phase_status text; v_status text; v_handover timestamptz;
BEGIN
  SELECT programme_started_at, scheduled_onboarding_start_at INTO v_started, v_scheduled FROM projects WHERE id = p_project_id;
  SELECT status INTO v_last_phase_status FROM customer_phases WHERE project_id = p_project_id ORDER BY sort_order DESC LIMIT 1;
  v_status := CASE WHEN v_last_phase_status = 'completed' THEN 'completed' WHEN v_started IS NOT NULL THEN 'in_progress'
    WHEN v_scheduled IS NOT NULL THEN 'scheduled' ELSE 'draft' END;
  v_handover := COALESCE(v_started, v_scheduled) + interval '14 days';
  UPDATE projects SET onboarding_status = v_status, target_handover_at = v_handover WHERE id = p_project_id;
END; $$;
CREATE OR REPLACE FUNCTION trg_customer_phases_recompute_onboarding_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM recompute_onboarding_status(NEW.project_id); RETURN NEW; END; $$;
CREATE TRIGGER customer_phases_recompute_onboarding_status AFTER INSERT OR UPDATE OF status ON customer_phases
  FOR EACH ROW EXECUTE FUNCTION trg_customer_phases_recompute_onboarding_status();
CREATE OR REPLACE FUNCTION trg_projects_recompute_onboarding_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM recompute_onboarding_status(NEW.id); RETURN NEW; END; $$;
CREATE TRIGGER projects_recompute_onboarding_status AFTER INSERT OR UPDATE OF programme_started_at, scheduled_onboarding_start_at ON projects
  FOR EACH ROW EXECUTE FUNCTION trg_projects_recompute_onboarding_status();

-- fixtures: A started, 5 programme phases; B started, no phases (generic); C draft; D scheduled; E started with a manual last phase
insert into projects (id, name, programme_started_at, scheduled_onboarding_start_at) values
 ('00000000-0000-0000-0000-00000000000a','A', now(), null), ('00000000-0000-0000-0000-00000000000b','B', now(), null),
 ('00000000-0000-0000-0000-00000000000c','C', null, null), ('00000000-0000-0000-0000-00000000000d','D', null, now() + interval '3 days'),
 ('00000000-0000-0000-0000-00000000000e','E', now(), null);
insert into project_phases (project_id, source, phase_number, position, status)
 select '00000000-0000-0000-0000-00000000000a','programme', n, n, case when n=1 then 'active' else 'planned' end from generate_series(1,5) n;
insert into project_phases (project_id, source, phase_number, position, status) values
 ('00000000-0000-0000-0000-00000000000e','programme',1,1,'active'), ('00000000-0000-0000-0000-00000000000e','manual',null,99,'completed');
-- legacy customer_phases for A says "completed" (the old, dead source): after 212 it must NOT matter
insert into customer_phases (project_id, status, sort_order) values ('00000000-0000-0000-0000-00000000000a','completed',5);
SQL
S_() { P -c "select onboarding_status from projects where id='00000000-0000-0000-0000-00000000000$1'"; }
# drifted state before the migration: A recomputed from the stale customer_phases row
P -c "select recompute_onboarding_status('00000000-0000-0000-0000-00000000000a')"
ok "before 212: stale customer_phases drives A to completed (the bug)" "$(S_ a)" "completed"

P -f "$M" >/dev/null
ok "212 backfill: A re-derived from project_phases, last phase still planned" "$(S_ a)" "in_progress"
ok "backfill: B (no programme rows) in_progress" "$(S_ b)" "in_progress"
ok "backfill: C draft" "$(S_ c)" "draft"
ok "backfill: D scheduled" "$(S_ d)" "scheduled"
ok "backfill: target_handover_at for D = scheduled + 14d" "$(P -c "select (target_handover_at = scheduled_onboarding_start_at + interval '14 days') from projects where name='D'")" "t"

# idempotent + no-op writes: xmin must not change when nothing differs
X1=$(P -c "select xmin::text from projects where name='C'"); P -f "$M" >/dev/null; X2=$(P -c "select xmin::text from projects where name='C'")
ok "re-applying 212 writes nothing for an already-correct project (xmin unchanged)" "$X1" "$X2"

A=00000000-0000-0000-0000-00000000000a
# complete phases 1-4 (not last): must stay in_progress
P -c "update project_phases set status='completed' where project_id='$A' and position<=4"
ok "phases 1-4 completed, last still planned -> in_progress" "$(S_ a)" "in_progress"
# last phase completes -> completed (as authenticated: SECURITY DEFINER recompute works for a normal writer)
P -c "set role authenticated; update project_phases set status='completed' where project_id='$A' and position=5"
ok "last programme phase completed (written by role authenticated) -> completed" "$(S_ a)" "completed"
# reopen
P -c "update project_phases set status='active' where project_id='$A' and position=5"
ok "last phase reopened (active) -> in_progress" "$(S_ a)" "in_progress"
P -c "update project_phases set status='completed' where project_id='$A' and position=5"
ok "completed again" "$(S_ a)" "completed"
P -c "update project_phases set status='planned' where project_id='$A' and position=5"
ok "last phase back to planned -> in_progress" "$(S_ a)" "in_progress"
# permanently skipped last phase does not complete the programme (pre-unification rule)
P -c "update project_phases set status='skipped' where project_id='$A' and position=5"
ok "permanently skipped last phase -> not completed" "$(S_ a)" "in_progress"
# delete the last phase: phase 4 (completed) becomes last
P -c "delete from project_phases where project_id='$A' and position=5"
ok "deleting the last phase re-derives (phase 4 completed is now last) -> completed" "$(S_ a)" "completed"
# a new custom phase appended after it, planned -> reopens the programme
P -c "insert into project_phases (project_id, source, phase_number, position, status) values ('$A','programme',6,6,'planned')"
ok "inserting a new planned last phase -> in_progress" "$(S_ a)" "in_progress"
# non-programme rows never count
E=00000000-0000-0000-0000-00000000000e
P -c "update project_phases set status='planned' where project_id='$E' and source='manual'"
ok "E: manual 'last' phase ignored, programme phase 1 active -> in_progress" "$(S_ e)" "in_progress"
P -c "update project_phases set status='completed' where project_id='$E' and source='programme'"
ok "E: only programme phase completed (manual phase at position 99 planned) -> completed" "$(S_ e)" "completed"
# project-level inputs still work (109 trigger kept)
P -c "update projects set programme_started_at = null where name='A'"
ok "A: programme_started_at cleared while last phase planned -> draft" "$(S_ a)" "draft"
# legacy trigger gone, and the old table no longer drives anything
ok "legacy customer_phases trigger removed" "$(P -c "select count(*) from pg_trigger where tgrelid='customer_phases'::regclass and not tgisinternal")" "0"
ok "legacy trigger function removed" "$(P -c "select count(*) from pg_proc where proname='trg_customer_phases_recompute_onboarding_status'")" "0"
P -c "update projects set programme_started_at = now() where name='A'"; P -c "update customer_phases set status='completed' where project_id='$A'"
ok "writing customer_phases no longer changes onboarding_status" "$(S_ a)" "in_progress"

# 564 rule
ok "anon cannot execute recompute_onboarding_status" "$(P -c "select has_function_privilege('anon','recompute_onboarding_status(uuid)','execute')")" "f"
ok "PUBLIC cannot execute it (a fresh role has no access)" "$(P -c "create role nobody_569; select has_function_privilege('nobody_569','recompute_onboarding_status(uuid)','execute')")" "f"
ok "authenticated can execute it" "$(P -c "select has_function_privilege('authenticated','recompute_onboarding_status(uuid)','execute')")" "t"
ok "service_role can execute it" "$(P -c "select has_function_privilege('service_role','recompute_onboarding_status(uuid)','execute')")" "t"

# rollback (extracted verbatim from the migration header) restores 109's behaviour
sed -n '/^-- ─── Rollback/,/^-- ──────/p' "$M" | grep -E '^-- ' | sed -e '1d' -e 's/^-- //' | grep -vE '^(\(After|──|--|grant execute on function public.recompute_onboarding_status)' | sed -e '/^ *Re-run/d' > "$S/rollback.sql"
P -f "$S/rollback.sql" >/dev/null
ok "rollback: project_phases triggers gone" "$(P -c "select count(*) from pg_trigger where tgrelid='project_phases'::regclass and not tgisinternal")" "0"
ok "rollback: customer_phases trigger back" "$(P -c "select count(*) from pg_trigger where tgrelid='customer_phases'::regclass and not tgisinternal")" "1"
P -c "update customer_phases set status='completed' where project_id='$A'"
ok "rollback: customer_phases drives status again (109 behaviour)" "$(S_ a)" "completed"
# and the migration re-applies cleanly after a rollback
P -f "$M" >/dev/null
ok "re-apply after rollback: back to project_phases-driven (A last phase planned)" "$(S_ a)" "in_progress"
[ "$FAILED" = 0 ] && echo "ALL CHECKS PASSED" || { echo "SOME CHECKS FAILED"; exit 1; }
