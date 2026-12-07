-- Migration 219: baseline due dates (set once) + deadline_changes log + decision RPCs (task 512, Team Performance capture layer)
--
-- On-time delivery is judged against the ORIGINAL committed date plus EXCUSED extensions logged before the original deadline. Until
-- now tasks.due_date, tickets.due_date and project_phases.due_date held only the current value. Capture starts the day this is applied;
-- ENFORCING a reason is a separate switch (DATE_CHANGE_REASON_REQUIRED in src/lib/scorecard/deadline.ts, flipped by task 514).
--
-- What it does
--  1. baseline_due_date date on tasks, tickets, project_phases (milestones is a view with an explicit column list: it never exposes it,
--     and has no trigger; writes through it land in project_phases). Back-filled = due_date where null (programme phases excluded:
--     task 532 owns them). The back-fill runs BEFORE the log trigger exists, so it logs nothing.
--  2. <table>_set_baseline_due_date (BEFORE INSERT OR UPDATE OF due_date, baseline_due_date): fills a null baseline from a non-null
--     due_date; a change to a non-null baseline is reverted (set once) unless the transaction-local flag app.baseline_correction = 'on'
--     (only correct_baseline() and 532's kickoff RPC set it). project_phases rows with source = 'programme' are skipped (532).
--  3. <table>_deadline_log (AFTER UPDATE OF due_date WHEN it changed AND the row already had a date or a baseline (old.due_date or old.baseline_due_date not null:
--     a cleared-then-re-set date is logged with old_date null); SECURITY DEFINER log_deadline_change()):
--     one deadline_changes row per real change; reason / note / linked task from app.date_change_* (null without them = unexplained,
--     never excused); recorded_by = auth.uid(); reason_set_at = now() when a reason is present. A first-ever date (no old date, no old baseline) is the
--     baseline, not a change (no row). Programme phases skipped. Zoho imports, polls and routes that don't use set_due_date() log with reason null.
--  4. deadline_changes (+ index (entity_type, entity_id, recorded_at)). RLS: ONE select policy, same design as status_events (511):
--     role gate (admin, super_admin, pm, developer) AND the underlying row readable under the caller's own RLS AND, for test data,
--     a Test User. No client access. INSERT / UPDATE / DELETE / TRUNCATE revoked from anon and authenticated: rows are written only by
--     the SECURITY DEFINER trigger and the four RPCs below (service_role has all). deadline_changes_guard_update (BEFORE UPDATE) is
--     defence in depth for direct writers other than the function owner: a decided row is final, identity columns never change, a
--     reason can only be added to a row that has none.
--  5. RPCs (all revoke from public, anon; grant execute to authenticated, service_role: task 564):
--       set_due_date(entity_type, id, due_date, reason, note, linked_task_id, require_reason default true) SECURITY INVOKER: the caller's
--         RLS and the guards (tasks_guard_update 214/216, tickets_guard_update 216) still apply, so an assignee without tasks.edit /
--         tickets.edit gets 42501 from the guard (the PATCH routes refuse them earlier). Puts the reason in transaction-local settings
--         so the log trigger writes date + reason in ONE row, then clears them. With require_reason and a baselined row, a later or
--         cleared date without a reason raises P0001 date_change_required; with require_reason = false (the capture-only phase) it is
--         saved and logged with reason null. Refuses programme phases (P0001 programme_dates_use_kickoff). One call = one transaction.
--       correct_baseline(entity_type, id, new_date, note) SECURITY DEFINER: admin / super_admin / pm, note required, test data only for
--         Test Users; logs reason 'baseline_correction' (never approvable, never excused).
--       decide_deadline_change(id, decision, note) SECURITY DEFINER: needs my_permission('performance.approve_exception') <> 'none'
--         (D5), and the caller must not be the project's owner (project_members.is_owner; entities with no project: admin only) nor the
--         row's recorded_by; a decision is final; approve only for scope_change / client_delay logged on or before the baseline
--         (Manila date), acknowledge for the rest, reject for any; baseline_correction rows are not decidable. Test data only for
--         Test Users. Errors (message): not_permitted (42501), own_project, own_change, already_decided, wrong_pairing, not_decidable,
--         not_found (P0002).
--       add_deadline_reason(id, reason, note, linked_task_id) SECURITY DEFINER: adds a reason to a row logged without one (import / poll /
--         MCP rows), only while undecided; reason_set_at = now() (so a late reason is not "in time"). admin / super_admin / pm.
--  6. Seeds role_permissions for performance.approve_exception (5 rows = catalog default: pm all, others none; admin / super_admin
--     always all via my_permission()). Idempotent; the history trigger is off for the seed. Task 520 seeds its own performance.* keys.
--
-- Trigger order (same-timing triggers fire in name order; checked on the real chain): BEFORE on tasks: tasks_default_general_tasklist (183)
-- -> tasks_guard_update (214/216) -> tasks_set_baseline_due_date -> tasks_stamp_completed_on (217). The baseline trigger fires AFTER the
-- guard on purpose: the guard judges only the caller's own columns, so a derived baseline can never be refused. AFTER: *_deadline_log, then
-- 217's *_status_event_* and 212's project_phases recompute triggers (independent of each other).
--
-- Requires 196 (my_permission, role_permissions), 181 (get_my_is_test_user, is_test_project), 214 (tasks_guard_update), 216
-- (tickets_guard_update), 215 (is_test_inbox is NOT used here), 160 (project_phases / project_deliverables), 074 (project_members.is_owner).
-- Idempotent except the back-fill is a no-op the second time. WRITTEN, NOT APPLIED. Until it is applied the app falls back to plain
-- due_date updates (set_due_date missing: 42883 / PGRST202) and the deadline-changes routes answer { items: [], unavailable: true }.
--
-- ─── Rollback (verbatim; dropping the table and the columns loses the log and the baselines, copy them first if needed) ─────
-- drop trigger if exists tasks_set_baseline_due_date on public.tasks;
-- drop trigger if exists tickets_set_baseline_due_date on public.tickets;
-- drop trigger if exists project_phases_set_baseline_due_date on public.project_phases;
-- drop trigger if exists tasks_deadline_log on public.tasks;
-- drop trigger if exists tickets_deadline_log on public.tickets;
-- drop trigger if exists project_phases_deadline_log on public.project_phases;
-- drop function if exists public.set_baseline_due_date();
-- drop function if exists public.log_deadline_change();
-- drop function if exists public.set_due_date(text, uuid, date, text, text, uuid, boolean);
-- drop function if exists public.correct_baseline(text, uuid, date, text);
-- drop function if exists public.decide_deadline_change(bigint, text, text);
-- drop function if exists public.add_deadline_reason(bigint, text, text, uuid);
-- drop table if exists public.deadline_changes;
-- drop function if exists public.deadline_changes_guard_update();
-- alter table public.tasks drop column if exists baseline_due_date;
-- alter table public.tickets drop column if exists baseline_due_date;
-- alter table public.project_phases drop column if exists baseline_due_date;
-- delete from public.role_permissions where action = 'performance.approve_exception';
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 219 needs migration 196 (my_permission) applied first';
  end if;
  if to_regprocedure('public.is_test_project(uuid)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 219 needs migration 181 (is_test_project, get_my_is_test_user) applied first';
  end if;
  if to_regprocedure('public.tasks_guard_update()') is null then
    raise exception 'Migration 219 needs migration 214 (tasks_guard_update) applied first';
  end if;
  if to_regprocedure('public.tickets_guard_update()') is null then
    raise exception 'Migration 219 needs migration 216 (tickets_guard_update) applied first';
  end if;
  if to_regclass('public.project_phases') is null or to_regclass('public.project_deliverables') is null
     or to_regclass('public.tasks') is null or to_regclass('public.tickets') is null then
    raise exception 'Migration 219: tasks / tickets / project_phases / project_deliverables missing';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'project_members' and column_name = 'is_owner') then
    raise exception 'Migration 219 needs migration 074 (project_members.is_owner) applied first';
  end if;
end $$;

-- ── 1. Columns + back-fill (before any trigger below exists) ──────────────────
alter table public.tasks          add column if not exists baseline_due_date date;
alter table public.tickets        add column if not exists baseline_due_date date;
alter table public.project_phases add column if not exists baseline_due_date date;

update public.tasks          set baseline_due_date = due_date where baseline_due_date is null and due_date is not null;
update public.tickets        set baseline_due_date = due_date where baseline_due_date is null and due_date is not null;
update public.project_phases set baseline_due_date = due_date where baseline_due_date is null and due_date is not null and source <> 'programme';

-- ── 2. Table + RLS ────────────────────────────────────────────────────────────
create table if not exists public.deadline_changes (
  id             bigint generated always as identity primary key,
  entity_type    text not null check (entity_type in ('task', 'ticket', 'project_phase', 'project_deliverable')),
  entity_id      uuid not null,
  old_date       date,
  new_date       date,
  reason         text check (reason in ('scope_change', 'client_delay', 'internal', 'baseline_correction')),
  note           text,
  linked_task_id uuid references public.tasks (id) on delete set null,
  recorded_at    timestamptz not null default now(),
  recorded_by    uuid,
  reason_set_at  timestamptz,
  decision       text check (decision in ('approve', 'acknowledge', 'reject')),
  decision_note  text,
  approved_by    uuid,
  approved_at    timestamptz
);
create index if not exists deadline_changes_entity_idx on public.deadline_changes (entity_type, entity_id, recorded_at);

alter table public.deadline_changes enable row level security;
revoke all on public.deadline_changes from anon, authenticated;
grant select on public.deadline_changes to authenticated;
grant all on public.deadline_changes to service_role;

-- Same design as status_events_read (217): the exists subqueries run under the caller's own RLS.
drop policy if exists deadline_changes_read on public.deadline_changes;
create policy deadline_changes_read on public.deadline_changes for select to authenticated
  using (
    get_my_role() in ('admin', 'super_admin', 'pm', 'developer')
    and (
      (entity_type = 'task' and exists (select 1 from public.tasks t where t.id = entity_id
         and (t.project_id is null or get_my_is_test_user() or not is_test_project(t.project_id))))
      or (entity_type = 'ticket' and exists (select 1 from public.tickets k where k.id = entity_id
         and (k.project_id is null or get_my_is_test_user() or not is_test_project(k.project_id))))
      or (entity_type = 'project_phase' and exists (select 1 from public.project_phases p where p.id = entity_id
         and (get_my_is_test_user() or not is_test_project(p.project_id))))
      or (entity_type = 'project_deliverable' and exists (select 1 from public.project_deliverables d where d.id = entity_id
         and (get_my_is_test_user() or not is_test_project(d.project_id))))
    )
  );

-- Defence in depth for direct writers other than the function owner (the RPCs below run as the owner).
create or replace function public.deadline_changes_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon', 'service_role') then
    return new;
  end if;
  if old.decision is not null then
    raise exception 'A decided deadline change is final' using errcode = '42501';
  end if;
  if new.entity_type is distinct from old.entity_type or new.entity_id is distinct from old.entity_id
     or new.old_date is distinct from old.old_date or new.new_date is distinct from old.new_date
     or new.recorded_at is distinct from old.recorded_at or new.recorded_by is distinct from old.recorded_by then
    raise exception 'deadline_changes identity columns are immutable' using errcode = '42501';
  end if;
  if old.reason is not null
     and (new.reason is distinct from old.reason or new.reason_set_at is distinct from old.reason_set_at) then
    raise exception 'A reason can only be added to a row that has none' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.deadline_changes_guard_update() from public, anon;
grant execute on function public.deadline_changes_guard_update() to authenticated, service_role;

drop trigger if exists deadline_changes_guard_update on public.deadline_changes;
create trigger deadline_changes_guard_update
  before update on public.deadline_changes
  for each row execute function public.deadline_changes_guard_update();

-- ── 3. Triggers: set-once baseline, change log ────────────────────────────────
create or replace function public.set_baseline_due_date()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Programme phases: baseline set and logged by task 532.
  if tg_table_name = 'project_phases' and (to_jsonb(new) ->> 'source') = 'programme' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.baseline_due_date is not null
     and new.baseline_due_date is distinct from old.baseline_due_date
     and coalesce(current_setting('app.baseline_correction', true), '') <> 'on' then
    new.baseline_due_date := old.baseline_due_date;
  end if;
  if new.baseline_due_date is null and new.due_date is not null then
    new.baseline_due_date := new.due_date;
  end if;
  return new;
end $$;
revoke all on function public.set_baseline_due_date() from public, anon;
grant execute on function public.set_baseline_due_date() to authenticated, service_role;

create or replace function public.log_deadline_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(current_setting('app.date_change_reason', true), '');
  v_note   text := nullif(current_setting('app.date_change_note', true), '');
  v_linked uuid := nullif(current_setting('app.date_change_linked_task_id', true), '')::uuid;
begin
  if tg_table_name = 'project_phases' and (to_jsonb(new) ->> 'source') = 'programme' then
    return null;
  end if;
  insert into public.deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, linked_task_id, recorded_by, reason_set_at)
  values (tg_argv[0], new.id, old.due_date, new.due_date, v_reason, v_note, v_linked, auth.uid(),
          case when v_reason is not null then now() end);
  return null;
end $$;
revoke all on function public.log_deadline_change() from public, anon;
grant execute on function public.log_deadline_change() to authenticated, service_role;

do $$
declare
  r record;
begin
  for r in select * from (values ('tasks', 'task'), ('tickets', 'ticket'), ('project_phases', 'project_phase')) as v(tbl, kind)
  loop
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_set_baseline_due_date', r.tbl);
    execute format('create trigger %I before insert or update of due_date, baseline_due_date on public.%I for each row execute function public.set_baseline_due_date()',
                   r.tbl || '_set_baseline_due_date', r.tbl);
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_deadline_log', r.tbl);
    execute format('create trigger %I after update of due_date on public.%I for each row when (old.due_date is distinct from new.due_date and (old.due_date is not null or old.baseline_due_date is not null)) execute function public.log_deadline_change(%L)',
                   r.tbl || '_deadline_log', r.tbl, r.kind);
  end loop;
end $$;

-- ── 4. RPCs ───────────────────────────────────────────────────────────────────
create or replace function public.set_due_date(
  p_entity_type text, p_entity_id uuid, p_due_date date,
  p_reason text default null, p_note text default null, p_linked_task_id uuid default null,
  p_require_reason boolean default true)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cur  date;
  v_base date;
  v_src  text;
begin
  if p_reason is not null and p_reason not in ('scope_change', 'client_delay', 'internal') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if p_entity_type = 'task' then
    select due_date, baseline_due_date into v_cur, v_base from tasks where id = p_entity_id for update;
  elsif p_entity_type = 'ticket' then
    select due_date, baseline_due_date into v_cur, v_base from tickets where id = p_entity_id for update;
  elsif p_entity_type = 'project_phase' then
    select due_date, baseline_due_date, source into v_cur, v_base, v_src from project_phases where id = p_entity_id for update;
    if v_src = 'programme' then
      raise exception 'programme_dates_use_kickoff' using errcode = 'P0001';
    end if;
  else
    raise exception 'invalid_entity_type' using errcode = '22023';
  end if;
  if not found then
    raise exception 'entity_not_found' using errcode = 'P0002';
  end if;

  if p_due_date is not distinct from v_cur then
    return jsonb_build_object('due_date', v_cur, 'baseline_due_date', v_base, 'changed', false);
  end if;

  if p_require_reason and v_base is not null and p_reason is null
     and v_cur is not null and (p_due_date is null or p_due_date > v_cur) then
    raise exception 'date_change_required' using errcode = 'P0001', detail = v_base::text;
  end if;

  perform set_config('app.date_change_reason', coalesce(p_reason, ''), true);
  perform set_config('app.date_change_note', coalesce(p_note, ''), true);
  perform set_config('app.date_change_linked_task_id', coalesce(p_linked_task_id::text, ''), true);
  if p_entity_type = 'task' then
    update tasks set due_date = p_due_date, updated_at = now() where id = p_entity_id;
    select baseline_due_date into v_base from tasks where id = p_entity_id;
  elsif p_entity_type = 'ticket' then
    update tickets set due_date = p_due_date, updated_at = now() where id = p_entity_id;
    select baseline_due_date into v_base from tickets where id = p_entity_id;
  else
    update project_phases set due_date = p_due_date, updated_at = now() where id = p_entity_id;
    select baseline_due_date into v_base from project_phases where id = p_entity_id;
  end if;
  -- Never leak into later statements of the same transaction.
  perform set_config('app.date_change_reason', '', true);
  perform set_config('app.date_change_note', '', true);
  perform set_config('app.date_change_linked_task_id', '', true);
  return jsonb_build_object('due_date', p_due_date, 'baseline_due_date', v_base, 'changed', true);
end $$;
revoke all on function public.set_due_date(text, uuid, date, text, text, uuid, boolean) from public, anon;
grant execute on function public.set_due_date(text, uuid, date, text, text, uuid, boolean) to authenticated, service_role;

create or replace function public.correct_baseline(p_entity_type text, p_entity_id uuid, p_new_date date, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old date;
  v_project uuid;
  v_src text;
begin
  if get_my_role() not in ('admin', 'super_admin', 'pm') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  if p_note is null or btrim(p_note) = '' then
    raise exception 'note_required' using errcode = '22023';
  end if;
  if p_new_date is null then
    raise exception 'date_required' using errcode = '22023';
  end if;
  if p_entity_type = 'task' then
    select baseline_due_date, project_id into v_old, v_project from tasks where id = p_entity_id;
  elsif p_entity_type = 'ticket' then
    select baseline_due_date, project_id into v_old, v_project from tickets where id = p_entity_id;
  elsif p_entity_type = 'project_phase' then
    select baseline_due_date, project_id, source into v_old, v_project, v_src from project_phases where id = p_entity_id;
    if v_src = 'programme' then
      raise exception 'programme_dates_use_kickoff' using errcode = 'P0001';
    end if;
  else
    raise exception 'invalid_entity_type' using errcode = '22023';
  end if;
  if not found or (v_project is not null and is_test_project(v_project) and not get_my_is_test_user()) then
    raise exception 'entity_not_found' using errcode = 'P0002';
  end if;

  perform set_config('app.baseline_correction', 'on', true);
  if p_entity_type = 'task' then
    update tasks set baseline_due_date = p_new_date where id = p_entity_id;
  elsif p_entity_type = 'ticket' then
    update tickets set baseline_due_date = p_new_date where id = p_entity_id;
  else
    update project_phases set baseline_due_date = p_new_date where id = p_entity_id;
  end if;
  perform set_config('app.baseline_correction', '', true);

  insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, recorded_by, reason_set_at)
  values (p_entity_type, p_entity_id, v_old, p_new_date, 'baseline_correction', btrim(p_note), auth.uid(), now());
  return jsonb_build_object('baseline_due_date', p_new_date, 'old_baseline_due_date', v_old);
end $$;
revoke all on function public.correct_baseline(text, uuid, date, text) from public, anon;
grant execute on function public.correct_baseline(text, uuid, date, text) to authenticated, service_role;

create or replace function public.decide_deadline_change(p_id bigint, p_decision text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row deadline_changes%rowtype;
  v_project uuid;
  v_base date;
  v_in_time boolean;
  v_excusable boolean;
begin
  if (select my_permission('performance.approve_exception')) = 'none' then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'acknowledge', 'reject') then
    raise exception 'wrong_pairing' using errcode = 'P0001';
  end if;
  select * into v_row from deadline_changes where id = p_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.entity_type = 'task' then
    select project_id, baseline_due_date into v_project, v_base from tasks where id = v_row.entity_id;
  elsif v_row.entity_type = 'ticket' then
    select project_id, baseline_due_date into v_project, v_base from tickets where id = v_row.entity_id;
  elsif v_row.entity_type = 'project_phase' then
    select project_id, baseline_due_date into v_project, v_base from project_phases where id = v_row.entity_id;
  else
    select project_id into v_project from project_deliverables where id = v_row.entity_id;
  end if;
  -- Test data stays with Test Users, admins included.
  if v_project is not null and is_test_project(v_project) and not get_my_is_test_user() then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.decision is not null then
    raise exception 'already_decided' using errcode = 'P0001';
  end if;
  if v_row.reason is null or v_row.reason = 'baseline_correction' then
    raise exception 'not_decidable' using errcode = 'P0001';
  end if;
  -- D5: not the project's owner, not the person who recorded the change; no project: admin only.
  if v_project is null then
    if get_my_role() not in ('admin', 'super_admin') then
      raise exception 'not_permitted' using errcode = '42501';
    end if;
  elsif exists (select 1 from project_members m where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
    raise exception 'own_project' using errcode = 'P0001';
  end if;
  if v_row.recorded_by is not distinct from auth.uid() then
    raise exception 'own_change' using errcode = 'P0001';
  end if;
  v_in_time := v_base is not null and v_row.reason_set_at is not null
               and (v_row.reason_set_at at time zone 'Asia/Manila')::date <= v_base;
  v_excusable := v_row.reason in ('scope_change', 'client_delay') and v_in_time;
  if (p_decision = 'approve' and not v_excusable) or (p_decision = 'acknowledge' and v_excusable) then
    raise exception 'wrong_pairing' using errcode = 'P0001';
  end if;
  update deadline_changes
     set decision = p_decision, decision_note = nullif(btrim(coalesce(p_note, '')), ''), approved_by = auth.uid(), approved_at = now()
   where id = p_id;
end $$;
revoke all on function public.decide_deadline_change(bigint, text, text) from public, anon;
grant execute on function public.decide_deadline_change(bigint, text, text) to authenticated, service_role;

create or replace function public.add_deadline_reason(p_id bigint, p_reason text, p_note text default null, p_linked_task_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row deadline_changes%rowtype;
  v_project uuid;
begin
  if get_my_role() not in ('admin', 'super_admin', 'pm') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  if p_reason not in ('scope_change', 'client_delay', 'internal') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  select * into v_row from deadline_changes where id = p_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.entity_type = 'task' then select project_id into v_project from tasks where id = v_row.entity_id;
  elsif v_row.entity_type = 'ticket' then select project_id into v_project from tickets where id = v_row.entity_id;
  elsif v_row.entity_type = 'project_phase' then select project_id into v_project from project_phases where id = v_row.entity_id;
  else select project_id into v_project from project_deliverables where id = v_row.entity_id;
  end if;
  if v_project is not null and is_test_project(v_project) and not get_my_is_test_user() then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.decision is not null then
    raise exception 'already_decided' using errcode = 'P0001';
  end if;
  if v_row.reason is not null then
    raise exception 'reason_already_set' using errcode = 'P0001';
  end if;
  update deadline_changes
     set reason = p_reason, note = nullif(btrim(coalesce(p_note, '')), ''), linked_task_id = p_linked_task_id, reason_set_at = now()
   where id = p_id;
end $$;
revoke all on function public.add_deadline_reason(bigint, text, text, uuid) from public, anon;
grant execute on function public.add_deadline_reason(bigint, text, text, uuid) to authenticated, service_role;

-- ── 5. Seed performance.approve_exception (catalog default; 520 seeds its own keys) ──
alter table public.role_permissions disable trigger role_permissions_log;
insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'performance.approve_exception', 'all', null),
  ('developer', 'performance.approve_exception', 'none', null),
  ('marketing', 'performance.approve_exception', 'none', null),
  ('hr', 'performance.approve_exception', 'none', null),
  ('client', 'performance.approve_exception', 'none', null)
on conflict (role, action) do nothing;
alter table public.role_permissions enable trigger role_permissions_log;

commit;
