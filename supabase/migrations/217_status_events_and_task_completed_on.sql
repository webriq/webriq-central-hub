-- Migration 217: status_events log + tasks.completed_on stamped on close (task 511, Team Performance capture layer)
--
-- Scoring Q1 2027 needs to know WHEN tasks, tickets, phases and deliverables changed status (SLA pause, returns from
-- for_client_approval, reopenings) and when a Hub task was closed. Nothing recorded either. Database triggers, not route edits:
-- status is written from many places (v2 task PATCH, MCP, desk status route, desk poll upsert, programme routes, StackShift
-- inbound); a trigger catches all of them, including future ones.
--
-- What it does
--  1. status_events (id, entity_type, entity_id, from_status, to_status, reason, note, actor_id, at) + index (entity_type, entity_id, at).
--  2. log_status_event() (SECURITY DEFINER, trigger function, entity_type from TG_ARGV[0]) on five tables, two AFTER triggers each:
--       <table>_status_event_ins   AFTER INSERT                       from_status = null (a creation event)
--       <table>_status_event_upd   AFTER UPDATE OF status             WHEN old.status IS DISTINCT FROM new.status
--     tasks, inbox, tickets (the former issues), project_phases, project_deliverables. No WHEN on tasks.kind: checklist rows and
--     subtasks are logged too. milestones / tasklists are views over project_phases / project_deliverables, so writes through
--     them fire the same triggers. actor_id = auth.uid() (null for service-role writes: adminClient routes, the Desk poll,
--     cron, webhooks). reason / note = to_jsonb(new)->>'hold_reason' / 'hold_note' when to_status = 'on_hold' (null on tables
--     without those columns and before task 533 adds inbox.hold_reason).
--     The Desk poll (stackshift-desk-ticket-poll, every 10 min) upserts inbox.status on every run: an unchanged status is
--     filtered by the WHEN guard (0 rows); a real Zoho-driven change logs one 'inbox' row with actor_id null.
--     INSERT logging means every new row writes one creation event: Zoho imports, new tasks, new Desk threads from the
--     pollers. That is expected (one small insert per row).
--  3. tasks_stamp_completed_on() (BEFORE UPDATE OF status ... WHEN distinct, invoker): entering a closed status sets
--     completed_on = now() when it is null; leaving a closed status clears it (the first close stays in status_events). An
--     explicit completed_on in the same UPDATE is never overridden (Zoho import, completionColumns() in checklist-tasks.ts).
--     Closed = lower(status) = 'closed'; keep in step with CLOSED_STATUSES in src/lib/list-filters/params.ts:166. completed_on
--     is timestamptz, so now() is right. is_completed is not touched. UPDATE-only: an INSERT with status closed and no
--     completed_on stays null (imports set it explicitly). On-time scoring must use the FIRST transition into a done status
--     from status_events, not completed_on (cleared on reopen).
--     Trigger order (Postgres fires same-timing triggers in name order): tasks_default_general_tasklist (183) ->
--     tasks_guard_update (214/216) -> tasks_stamp_completed_on. The stamp runs AFTER the guard on purpose: the guard judges only
--     the caller's own columns, so the derived completed_on can never be refused (in 214/216 the right to change completed_on
--     equals the right to set that status anyway).
--  4. RLS on status_events: enabled, ONE select policy (to authenticated), no insert / update / delete policy, and
--     insert / update / delete / truncate revoked from anon and authenticated: only the SECURITY DEFINER trigger and the service
--     role write. Visibility follows the row: the caller needs get_my_role() in (admin, super_admin, pm, developer) AND must be
--     able to read the underlying row (an `exists` per entity_type, evaluated under the caller's own RLS) AND, for test data,
--     be a Test User (is_test_project() for task / ticket / project_phase / project_deliverable, is_test_inbox() for inbox, 215).
--     So: clients and marketing see nothing; developers get no inbox events (desk.view_inbox is none); nobody but a Test User
--     sees a test project's or a test customer's events, admins included; events of a deleted entity are visible to the
--     service role only (scoring loaders read with adminClient + loadTestScope() + notInList()).
--  5. Task 564 rule on both new SECURITY DEFINER / trigger functions: revoke all from public, anon; grant execute to authenticated,
--     service_role. Both return trigger, so neither is callable as an RPC.
--
-- Coexists with: 212's AFTER triggers on project_phases (project_phases_recompute_onboarding_status_iu / _d; names and WHEN
-- untouched, order between them is irrelevant), 211 / 216 / 214 guard triggers (BEFORE; the log is AFTER), 215 policies.
-- No back-fill of earlier history (not in scope). audit_logs is not touched.
--
-- Requires 181 (is_test_project, get_my_is_test_user), 196 (my_permission), 214 (tasks_guard_update), 216 (tickets_guard_update),
-- 215 (is_test_inbox), 160 (project_phases / project_deliverables). Idempotent. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; dropping the table loses the log, copy it first if anything depends on it) ────────────────────────
-- drop trigger if exists tasks_status_event_ins on public.tasks;
-- drop trigger if exists tasks_status_event_upd on public.tasks;
-- drop trigger if exists inbox_status_event_ins on public.inbox;
-- drop trigger if exists inbox_status_event_upd on public.inbox;
-- drop trigger if exists tickets_status_event_ins on public.tickets;
-- drop trigger if exists tickets_status_event_upd on public.tickets;
-- drop trigger if exists project_phases_status_event_ins on public.project_phases;
-- drop trigger if exists project_phases_status_event_upd on public.project_phases;
-- drop trigger if exists project_deliverables_status_event_ins on public.project_deliverables;
-- drop trigger if exists project_deliverables_status_event_upd on public.project_deliverables;
-- drop trigger if exists tasks_stamp_completed_on on public.tasks;
-- drop function if exists public.log_status_event();
-- drop function if exists public.tasks_stamp_completed_on();
-- drop table if exists public.status_events;
-- -- tasks.completed_on values already stamped stay (data).
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 217 needs migration 196 (my_permission) applied first';
  end if;
  if to_regprocedure('public.is_test_project(uuid)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 217 needs migration 181 (is_test_project, get_my_is_test_user) applied first';
  end if;
  if to_regprocedure('public.tasks_guard_update()') is null then
    raise exception 'Migration 217 needs migration 214 (tasks_guard_update) applied first';
  end if;
  if to_regprocedure('public.tickets_guard_update()') is null then
    raise exception 'Migration 217 needs migration 216 (tickets_guard_update) applied first';
  end if;
  if to_regprocedure('public.is_test_inbox(uuid)') is null then
    raise exception 'Migration 217 needs migration 215 (is_test_inbox) applied first';
  end if;
  if to_regclass('public.project_phases') is null or to_regclass('public.project_deliverables') is null
     or to_regclass('public.inbox') is null or to_regclass('public.tickets') is null or to_regclass('public.tasks') is null then
    raise exception 'Migration 217: tasks / inbox / tickets / project_phases / project_deliverables missing';
  end if;
end $$;

-- ── 1. Table ──────────────────────────────────────────────────────────────────
create table if not exists public.status_events (
  id          bigint generated always as identity primary key,
  entity_type text not null check (entity_type in ('task', 'inbox', 'ticket', 'project_phase', 'project_deliverable')),
  entity_id   uuid not null,
  from_status text,
  to_status   text,
  reason      text,
  note        text,
  actor_id    uuid references auth.users (id) on delete set null,
  at          timestamptz not null default now()
);
create index if not exists status_events_entity_idx on public.status_events (entity_type, entity_id, at);

alter table public.status_events enable row level security;
revoke all on public.status_events from anon, authenticated;
grant select on public.status_events to authenticated;
grant all on public.status_events to service_role;

-- ── 2. Policy ─────────────────────────────────────────────────────────────────
-- The exists subqueries run under the caller's own RLS (that is the point: no event for a row the caller can't read).
drop policy if exists status_events_read on public.status_events;
create policy status_events_read on public.status_events for select to authenticated
  using (
    get_my_role() in ('admin', 'super_admin', 'pm', 'developer')
    and (
      (entity_type = 'task' and exists (select 1 from public.tasks t where t.id = entity_id
         and (t.project_id is null or get_my_is_test_user() or not is_test_project(t.project_id))))
      or (entity_type = 'ticket' and exists (select 1 from public.tickets k where k.id = entity_id
         and (k.project_id is null or get_my_is_test_user() or not is_test_project(k.project_id))))
      or (entity_type = 'inbox' and exists (select 1 from public.inbox i where i.id = entity_id)
         and (get_my_is_test_user() or not is_test_inbox(entity_id)))
      or (entity_type = 'project_phase' and exists (select 1 from public.project_phases p where p.id = entity_id
         and (get_my_is_test_user() or not is_test_project(p.project_id))))
      or (entity_type = 'project_deliverable' and exists (select 1 from public.project_deliverables d where d.id = entity_id
         and (get_my_is_test_user() or not is_test_project(d.project_id))))
    )
  );

-- ── 3. Logger ─────────────────────────────────────────────────────────────────
create or replace function public.log_status_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_to  text  := new.status;
begin
  insert into public.status_events (entity_type, entity_id, from_status, to_status, reason, note, actor_id)
  values (
    tg_argv[0],
    new.id,
    case when tg_op = 'UPDATE' then old.status else null end,
    v_to,
    case when v_to = 'on_hold' then v_new ->> 'hold_reason' else null end,
    case when v_to = 'on_hold' then v_new ->> 'hold_note' else null end,
    auth.uid()
  );
  return null;
end $$;
revoke all on function public.log_status_event() from public, anon;
grant execute on function public.log_status_event() to authenticated, service_role;

do $$
declare
  r record;
begin
  for r in select * from (values
    ('tasks', 'task'), ('inbox', 'inbox'), ('tickets', 'ticket'),
    ('project_phases', 'project_phase'), ('project_deliverables', 'project_deliverable')) as v(tbl, kind)
  loop
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_status_event_ins', r.tbl);
    execute format('create trigger %I after insert on public.%I for each row execute function public.log_status_event(%L)',
                   r.tbl || '_status_event_ins', r.tbl, r.kind);
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_status_event_upd', r.tbl);
    execute format('create trigger %I after update of status on public.%I for each row when (old.status is distinct from new.status) execute function public.log_status_event(%L)',
                   r.tbl || '_status_event_upd', r.tbl, r.kind);
  end loop;
end $$;

-- ── 4. completed_on stamp (fires after tasks_guard_update: name order d < g < s) ──
create or replace function public.tasks_stamp_completed_on()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- An explicit completed_on in this UPDATE wins (Zoho import, checklist sync).
  if new.completed_on is distinct from old.completed_on then
    return new;
  end if;
  -- "Closed" = CLOSED_STATUSES in src/lib/list-filters/params.ts:166 (closed / Closed).
  if lower(new.status) = 'closed' and lower(coalesce(old.status, '')) <> 'closed' then
    if new.completed_on is null then
      new.completed_on := now();
    end if;
  elsif lower(coalesce(new.status, '')) <> 'closed' and lower(coalesce(old.status, '')) = 'closed' then
    new.completed_on := null;
  end if;
  return new;
end $$;
revoke all on function public.tasks_stamp_completed_on() from public, anon;
grant execute on function public.tasks_stamp_completed_on() to authenticated, service_role;

drop trigger if exists tasks_stamp_completed_on on public.tasks;
create trigger tasks_stamp_completed_on
  before update of status on public.tasks
  for each row when (old.status is distinct from new.status)
  execute function public.tasks_stamp_completed_on();

commit;
