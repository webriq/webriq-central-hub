-- Migration 221: programme baselines at kickoff confirmation + one reason per kickoff change (task 532, Team Performance capture layer)
--
-- Programme dates are DERIVED (due_date = programme_started_at + day_end, src/lib/programme/programme-dates.ts), so 512's generic triggers
-- skip programme rows (a kickoff edit would otherwise log N unexplained changes). This migration gives programme rows their own rules:
--  1. projects.kickoff_confirmed_at (set by the FIRST successful kickoff save) and project_deliverables.baseline_due_date. R2 back-fill:
--     every project that has programme rows and a programme_started_at gets kickoff_confirmed_at = programme_started_at; every programme
--     phase and programme deliverable with a due_date gets baseline_due_date = due_date (deleted and test programmes included). It runs
--     BEFORE the triggers below are replaced, so it logs nothing. Skipped / undated rows keep a null baseline. Manual and zoho_import
--     deliverables never get a baseline (their tasks already count).
--  2. 219's set_baseline_due_date() and log_deadline_change() are REPLACED (create or replace; same triggers):
--       programme rows: the baseline changes only under the transaction-local flag app.baseline_correction = 'on' (apply_programme_kickoff,
--       correct_baseline) and is never auto-filled from due_date (D14: no auto-fix). An INSERT after the kickoff was confirmed takes
--       baseline = due_date (a deliverable added later: its first date is its baseline, not a change). The change log writes a row only
--       when the project's kickoff_confirmed_at is set; moves before confirmation are not changes. Everything else is 219's text.
--       New triggers project_deliverables_set_baseline_due_date / project_deliverables_deadline_log (entity_type 'project_deliverable';
--       the deadline_changes check and RLS policy of 219 already allow it). Non-programme deliverables are ignored by both.
--  3. RPCs (SECURITY DEFINER, called through the CALLER's session client: auth.uid() is real, so recorded_by is the person; no p_actor):
--       apply_programme_kickoff(project, started_at, kickoff_date, patches, reason, note, require_reason): admin / super_admin / pm
--         (canEditKickoff). One transaction: programme_started_at, phase 1 actual_start_date, the date patches (N rows, one reason). FIRST
--         call (not confirmed): the patches are written unlogged, then kickoff_confirmed_at = now() and baseline = due_date for every
--         programme phase / deliverable: zero log rows, the baselines ARE the confirmed dates. Later calls: a later kickoff without a
--         reason raises P0001 date_change_required when require_reason; otherwise N rows, all with the same reason / note / recorded_by.
--       apply_programme_dates(project, patches, reason, note, require_reason): admin / super_admin / marketing (the schedule route's gate).
--         Same writer, no kickoff change. Raises date_change_required when confirmed, require_reason, no reason and a due date or day_end
--         moves later (earlier or day_start-only moves need no reason but are logged).
--       Both: patches = {"phases":[{id,start_date,due_date}], "deliverables":[{id,start_date,due_date[,day_start,day_end]}]} as produced by
--       materialiseDates(); an id that is not a programme row of the project raises P0002 patch_target_not_found and rolls EVERYTHING back.
--       Returns {phases_moved, deliverables_moved[, first_confirmation]} (rows whose dates actually changed): authoritative for the UI.
--       A Test User counts as 'pm' on test data only (mirrors asTestRole): fine for the kickoff, refused for the schedule (as the route is).
--       Internal worker programme_write_dates() has NO grant to authenticated (it skips the role checks); helpers programme_kickoff_confirmed()
--       and programme_effective_role() are granted per task 564.
--  4. correct_baseline() (219) is REPLACED to accept project_phase (programme or not) and project_deliverable (programme only). A programme
--     row needs kickoff_confirmed_at (P0001 kickoff_not_confirmed: nothing to correct before). Same roles, note required, logs
--     baseline_correction. decide_deadline_change() (219) is REPLACED only to read baseline_due_date for project_deliverable rows too.
--  5. projects_kickoff_confirmed_guard (BEFORE INSERT OR UPDATE OF kickoff_confirmed_at): for authenticated / anon the column cannot be
--     written (reverted), so projects.edit users can't forge a confirmation. DEFINER RPCs and service_role are unaffected.
--
-- Deliberately NOT changed (only logged, reason null = unexplained): v2/milestones PATCH of a programme phase's due_date (the milestones
-- view hides only Phase 1) and programme/deliverables POST (a programme deliverable inserted after confirmation takes baseline = due_date).
-- 212's project_phases triggers (onboarding recompute) and 217's status-event triggers are untouched and keep firing on the same row updates.
--
-- Trigger order (name order, printed by the check): project_deliverables BEFORE: protect_general -> set_baseline_due_date; AFTER:
-- deadline_log -> status_event_*. projects: projects_guard_update -> projects_kickoff_confirmed_guard (BEFORE) ; 109's recompute is AFTER.
--
-- Requires 219. WRITTEN, NOT APPLIED. Until applied the routes fall back to today's batched writes (RPC missing: 42883 / PGRST202).
-- Idempotent. The verbatim rollback below RESTORES 219's exact function texts (checked with pg_get_functiondef).
--
-- ─── Rollback (verbatim; restores 219; dropping the columns loses the baselines and the confirmation) ─────
-- drop trigger if exists project_deliverables_set_baseline_due_date on public.project_deliverables;
-- drop trigger if exists project_deliverables_deadline_log on public.project_deliverables;
-- drop trigger if exists projects_kickoff_confirmed_guard on public.projects;
-- drop function if exists public.apply_programme_kickoff(uuid, timestamptz, date, jsonb, text, text, boolean);
-- drop function if exists public.apply_programme_dates(uuid, jsonb, text, text, boolean);
-- drop function if exists public.programme_write_dates(uuid, jsonb, text, text);
-- drop function if exists public.programme_dates_later(uuid, jsonb);
-- drop function if exists public.programme_effective_role(uuid);
-- drop function if exists public.projects_kickoff_confirmed_guard();
-- -- restore 219's function texts (verbatim; ACLs are kept by create or replace):
-- create or replace function public.set_baseline_due_date()
-- returns trigger
-- language plpgsql
-- set search_path = public
-- as $$
-- begin
--   -- Programme phases: baseline set and logged by task 532.
--   if tg_table_name = 'project_phases' and (to_jsonb(new) ->> 'source') = 'programme' then
--     return new;
--   end if;
--   if tg_op = 'UPDATE' and old.baseline_due_date is not null
--      and new.baseline_due_date is distinct from old.baseline_due_date
--      and coalesce(current_setting('app.baseline_correction', true), '') <> 'on' then
--     new.baseline_due_date := old.baseline_due_date;
--   end if;
--   if new.baseline_due_date is null and new.due_date is not null then
--     new.baseline_due_date := new.due_date;
--   end if;
--   return new;
-- end $$;
-- create or replace function public.log_deadline_change()
-- returns trigger
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   v_reason text := nullif(current_setting('app.date_change_reason', true), '');
--   v_note   text := nullif(current_setting('app.date_change_note', true), '');
--   v_linked uuid := nullif(current_setting('app.date_change_linked_task_id', true), '')::uuid;
-- begin
--   if tg_table_name = 'project_phases' and (to_jsonb(new) ->> 'source') = 'programme' then
--     return null;
--   end if;
--   insert into public.deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, linked_task_id, recorded_by, reason_set_at)
--   values (tg_argv[0], new.id, old.due_date, new.due_date, v_reason, v_note, v_linked, auth.uid(),
--           case when v_reason is not null then now() end);
--   return null;
-- end $$;
-- create or replace function public.correct_baseline(p_entity_type text, p_entity_id uuid, p_new_date date, p_note text)
-- returns jsonb
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   v_old date;
--   v_project uuid;
--   v_src text;
-- begin
--   if get_my_role() not in ('admin', 'super_admin', 'pm') then
--     raise exception 'not_permitted' using errcode = '42501';
--   end if;
--   if p_note is null or btrim(p_note) = '' then
--     raise exception 'note_required' using errcode = '22023';
--   end if;
--   if p_new_date is null then
--     raise exception 'date_required' using errcode = '22023';
--   end if;
--   if p_entity_type = 'task' then
--     select baseline_due_date, project_id into v_old, v_project from tasks where id = p_entity_id;
--   elsif p_entity_type = 'ticket' then
--     select baseline_due_date, project_id into v_old, v_project from tickets where id = p_entity_id;
--   elsif p_entity_type = 'project_phase' then
--     select baseline_due_date, project_id, source into v_old, v_project, v_src from project_phases where id = p_entity_id;
--     if v_src = 'programme' then
--       raise exception 'programme_dates_use_kickoff' using errcode = 'P0001';
--     end if;
--   else
--     raise exception 'invalid_entity_type' using errcode = '22023';
--   end if;
--   if not found or (v_project is not null and is_test_project(v_project) and not get_my_is_test_user()) then
--     raise exception 'entity_not_found' using errcode = 'P0002';
--   end if;
--
--   perform set_config('app.baseline_correction', 'on', true);
--   if p_entity_type = 'task' then
--     update tasks set baseline_due_date = p_new_date where id = p_entity_id;
--   elsif p_entity_type = 'ticket' then
--     update tickets set baseline_due_date = p_new_date where id = p_entity_id;
--   else
--     update project_phases set baseline_due_date = p_new_date where id = p_entity_id;
--   end if;
--   perform set_config('app.baseline_correction', '', true);
--
--   insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, recorded_by, reason_set_at)
--   values (p_entity_type, p_entity_id, v_old, p_new_date, 'baseline_correction', btrim(p_note), auth.uid(), now());
--   return jsonb_build_object('baseline_due_date', p_new_date, 'old_baseline_due_date', v_old);
-- end $$;
-- create or replace function public.decide_deadline_change(p_id bigint, p_decision text, p_note text default null)
-- returns void
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   v_row deadline_changes%rowtype;
--   v_project uuid;
--   v_base date;
--   v_in_time boolean;
--   v_excusable boolean;
-- begin
--   if (select my_permission('performance.approve_exception')) = 'none' then
--     raise exception 'not_permitted' using errcode = '42501';
--   end if;
--   if p_decision not in ('approve', 'acknowledge', 'reject') then
--     raise exception 'wrong_pairing' using errcode = 'P0001';
--   end if;
--   select * into v_row from deadline_changes where id = p_id for update;
--   if not found then
--     raise exception 'not_found' using errcode = 'P0002';
--   end if;
--   if v_row.entity_type = 'task' then
--     select project_id, baseline_due_date into v_project, v_base from tasks where id = v_row.entity_id;
--   elsif v_row.entity_type = 'ticket' then
--     select project_id, baseline_due_date into v_project, v_base from tickets where id = v_row.entity_id;
--   elsif v_row.entity_type = 'project_phase' then
--     select project_id, baseline_due_date into v_project, v_base from project_phases where id = v_row.entity_id;
--   else
--     select project_id into v_project from project_deliverables where id = v_row.entity_id;
--   end if;
--   -- Test data stays with Test Users, admins included.
--   if v_project is not null and is_test_project(v_project) and not get_my_is_test_user() then
--     raise exception 'not_found' using errcode = 'P0002';
--   end if;
--   if v_row.decision is not null then
--     raise exception 'already_decided' using errcode = 'P0001';
--   end if;
--   if v_row.reason is null or v_row.reason = 'baseline_correction' then
--     raise exception 'not_decidable' using errcode = 'P0001';
--   end if;
--   -- D5: not the project's owner, not the person who recorded the change; no project: admin only.
--   if v_project is null then
--     if get_my_role() not in ('admin', 'super_admin') then
--       raise exception 'not_permitted' using errcode = '42501';
--     end if;
--   elsif exists (select 1 from project_members m where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
--     raise exception 'own_project' using errcode = 'P0001';
--   end if;
--   if v_row.recorded_by is not distinct from auth.uid() then
--     raise exception 'own_change' using errcode = 'P0001';
--   end if;
--   v_in_time := v_base is not null and v_row.reason_set_at is not null
--                and (v_row.reason_set_at at time zone 'Asia/Manila')::date <= v_base;
--   v_excusable := v_row.reason in ('scope_change', 'client_delay') and v_in_time;
--   if (p_decision = 'approve' and not v_excusable) or (p_decision = 'acknowledge' and v_excusable) then
--     raise exception 'wrong_pairing' using errcode = 'P0001';
--   end if;
--   update deadline_changes
--      set decision = p_decision, decision_note = nullif(btrim(coalesce(p_note, '')), ''), approved_by = auth.uid(), approved_at = now()
--    where id = p_id;
-- end $$;
-- drop function if exists public.programme_kickoff_confirmed(uuid);
-- alter table public.project_deliverables drop column if exists baseline_due_date;
-- alter table public.projects drop column if exists kickoff_confirmed_at;
-- -- deadline_changes rows written for programme rows stay (history); delete them by hand if wanted.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.deadline_changes') is null
     or to_regprocedure('public.set_baseline_due_date()') is null
     or to_regprocedure('public.log_deadline_change()') is null
     or to_regprocedure('public.correct_baseline(text, uuid, date, text)') is null
     or to_regprocedure('public.decide_deadline_change(bigint, text, text)') is null then
    raise exception 'Migration 221 needs migration 219 (deadline_changes, baseline triggers and RPCs) applied first';
  end if;
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.get_my_is_test_user()') is null
     or to_regprocedure('public.is_test_project(uuid)') is null then
    raise exception 'Migration 221 needs migration 181 (get_my_role, get_my_is_test_user, is_test_project) applied first';
  end if;
  if to_regclass('public.project_phases') is null or to_regclass('public.project_deliverables') is null or to_regclass('public.projects') is null then
    raise exception 'Migration 221: projects / project_phases / project_deliverables missing';
  end if;
end $$;

-- ── 1. Columns + R2 back-fill (before the triggers below are replaced: logs nothing) ──────────
alter table public.projects             add column if not exists kickoff_confirmed_at timestamptz;
alter table public.project_deliverables add column if not exists baseline_due_date date;

update public.projects j set kickoff_confirmed_at = j.programme_started_at
 where j.kickoff_confirmed_at is null and j.programme_started_at is not null
   and exists (select 1 from public.project_phases p where p.project_id = j.id and p.source = 'programme');
update public.project_phases p set baseline_due_date = p.due_date
  from public.projects j
 where j.id = p.project_id and j.kickoff_confirmed_at is not null
   and p.source = 'programme' and p.baseline_due_date is null and p.due_date is not null;
update public.project_deliverables d set baseline_due_date = d.due_date
  from public.projects j
 where j.id = d.project_id and j.kickoff_confirmed_at is not null
   and d.source = 'programme' and d.baseline_due_date is null and d.due_date is not null;

-- ── 2. Helpers ────────────────────────────────────────────────────────────────
create or replace function public.programme_kickoff_confirmed(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select kickoff_confirmed_at is not null from public.projects where id = p_project_id), false)
$$;
revoke all on function public.programme_kickoff_confirmed(uuid) from public, anon;
grant execute on function public.programme_kickoff_confirmed(uuid) to authenticated, service_role;

-- The caller's role as the routes see it: a Test User acts as 'pm' on test data (asTestRole), everyone else keeps their own role.
create or replace function public.programme_effective_role(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when get_my_role() in ('admin', 'super_admin', 'pm') then get_my_role()
    when get_my_is_test_user() and is_test_project(p_project_id) then 'pm'
    else get_my_role()
  end
$$;
revoke all on function public.programme_effective_role(uuid) from public, anon;
grant execute on function public.programme_effective_role(uuid) to authenticated, service_role;

-- ── 3. Programme-aware baseline + log triggers (same triggers, new function texts) ────────────
create or replace function public.set_baseline_due_date()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_flag boolean := coalesce(current_setting('app.baseline_correction', true), '') = 'on';
begin
  -- Programme rows (task 532): the baseline moves only under the flag; it is never auto-filled from due_date (D14).
  -- An INSERT after the kickoff was confirmed takes baseline = due_date (a first date is a baseline, not a change).
  if tg_table_name in ('project_phases', 'project_deliverables') and (to_jsonb(new) ->> 'source') = 'programme' then
    if tg_op = 'INSERT' then
      if not v_flag then
        new.baseline_due_date := case when new.due_date is not null and public.programme_kickoff_confirmed(new.project_id) then new.due_date end;
      end if;
    elsif new.baseline_due_date is distinct from old.baseline_due_date and not v_flag then
      new.baseline_due_date := old.baseline_due_date;
    end if;
    return new;
  end if;
  -- Manual / zoho_import deliverables never get a baseline (their tasks already count).
  if tg_table_name = 'project_deliverables' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.baseline_due_date is not null
     and new.baseline_due_date is distinct from old.baseline_due_date
     and not v_flag then
    new.baseline_due_date := old.baseline_due_date;
  end if;
  if new.baseline_due_date is null and new.due_date is not null then
    new.baseline_due_date := new.due_date;
  end if;
  return new;
end $$;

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
  -- Programme rows: logged only once the project's kickoff is confirmed (task 532); manual deliverables are not on-time items.
  if tg_table_name = 'project_phases' and (to_jsonb(new) ->> 'source') = 'programme' then
    if not public.programme_kickoff_confirmed(new.project_id) then return null; end if;
  elsif tg_table_name = 'project_deliverables' then
    if (to_jsonb(new) ->> 'source') is distinct from 'programme' or not public.programme_kickoff_confirmed(new.project_id) then return null; end if;
  end if;
  insert into public.deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, linked_task_id, recorded_by, reason_set_at)
  values (tg_argv[0], new.id, old.due_date, new.due_date, v_reason, v_note, v_linked, auth.uid(),
          case when v_reason is not null then now() end);
  return null;
end $$;

drop trigger if exists project_deliverables_set_baseline_due_date on public.project_deliverables;
create trigger project_deliverables_set_baseline_due_date
  before insert or update of due_date, baseline_due_date on public.project_deliverables
  for each row execute function public.set_baseline_due_date();
drop trigger if exists project_deliverables_deadline_log on public.project_deliverables;
create trigger project_deliverables_deadline_log
  after update of due_date on public.project_deliverables
  for each row when (old.due_date is distinct from new.due_date and (old.due_date is not null or old.baseline_due_date is not null))
  execute function public.log_deadline_change('project_deliverable');

-- ── 4. kickoff_confirmed_at cannot be forged by authenticated / anon ───────────────────────────
create or replace function public.projects_kickoff_confirmed_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.kickoff_confirmed_at := null;
  elsif new.kickoff_confirmed_at is distinct from old.kickoff_confirmed_at then
    new.kickoff_confirmed_at := old.kickoff_confirmed_at;
  end if;
  return new;
end $$;
revoke all on function public.projects_kickoff_confirmed_guard() from public, anon;
grant execute on function public.projects_kickoff_confirmed_guard() to authenticated, service_role;

drop trigger if exists projects_kickoff_confirmed_guard on public.projects;
create trigger projects_kickoff_confirmed_guard
  before insert or update of kickoff_confirmed_at on public.projects
  for each row execute function public.projects_kickoff_confirmed_guard();

-- ── 5. Programme date writers ─────────────────────────────────────────────────────────────────
-- True when any patch moves a due date later than the stored one (or a deliverable's day_end later).
create or replace function public.programme_dates_later(p_project_id uuid, p_patches jsonb)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from jsonb_array_elements(coalesce(p_patches -> 'phases', '[]'::jsonb)) v
      join public.project_phases p on p.id = (v ->> 'id')::uuid and p.project_id = p_project_id and p.source = 'programme'
     where p.due_date is not null and (v ->> 'due_date')::date > p.due_date
  ) or exists (
    select 1 from jsonb_array_elements(coalesce(p_patches -> 'deliverables', '[]'::jsonb)) v
      join public.project_deliverables d on d.id = (v ->> 'id')::uuid and d.project_id = p_project_id and d.source = 'programme'
     where (d.due_date is not null and (v ->> 'due_date')::date > d.due_date)
        or (d.day_end is not null and (v ->> 'day_end') is not null and (v ->> 'day_end')::int > d.day_end)
  )
$$;
revoke all on function public.programme_dates_later(uuid, jsonb) from public, anon;
grant execute on function public.programme_dates_later(uuid, jsonb) to authenticated, service_role;

-- The one writer: N rows, one transaction, one reason (transaction-local settings, cleared at the end). NO role check, NO grant to
-- authenticated: only the two RPCs below (which check the role) call it.
create or replace function public.programme_write_dates(p_project_id uuid, p_patches jsonb, p_reason text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_confirmed boolean := public.programme_kickoff_confirmed(p_project_id);
  v_item jsonb;
  v_old record;
  v_pm int := 0;
  v_dm int := 0;
  v_pids uuid[] := '{}';
  v_dids uuid[] := '{}';
begin
  perform set_config('app.date_change_reason', coalesce(p_reason, ''), true);
  perform set_config('app.date_change_note', coalesce(p_note, ''), true);
  perform set_config('app.date_change_linked_task_id', '', true);

  for v_item in select * from jsonb_array_elements(coalesce(p_patches -> 'phases', '[]'::jsonb)) loop
    select id, start_date, due_date into v_old from public.project_phases
     where id = (v_item ->> 'id')::uuid and project_id = p_project_id and source = 'programme' for update;
    if not found then
      raise exception 'patch_target_not_found' using errcode = 'P0002', detail = coalesce(v_item ->> 'id', 'null');
    end if;
    v_pids := v_pids || v_old.id;
    if (v_item ->> 'start_date')::date is distinct from v_old.start_date or (v_item ->> 'due_date')::date is distinct from v_old.due_date then
      update public.project_phases set start_date = (v_item ->> 'start_date')::date, due_date = (v_item ->> 'due_date')::date where id = v_old.id;
      v_pm := v_pm + 1;
    end if;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p_patches -> 'deliverables', '[]'::jsonb)) loop
    select id, start_date, due_date, day_start, day_end into v_old from public.project_deliverables
     where id = (v_item ->> 'id')::uuid and project_id = p_project_id and source = 'programme' for update;
    if not found then
      raise exception 'patch_target_not_found' using errcode = 'P0002', detail = coalesce(v_item ->> 'id', 'null');
    end if;
    v_dids := v_dids || v_old.id;
    if (v_item ->> 'start_date')::date is distinct from v_old.start_date or (v_item ->> 'due_date')::date is distinct from v_old.due_date
       or (v_item ? 'day_start' and (v_item ->> 'day_start')::int is distinct from v_old.day_start)
       or (v_item ? 'day_end' and (v_item ->> 'day_end')::int is distinct from v_old.day_end) then
      update public.project_deliverables
         set start_date = (v_item ->> 'start_date')::date,
             due_date = (v_item ->> 'due_date')::date,
             day_start = case when v_item ? 'day_start' then (v_item ->> 'day_start')::int else day_start end,
             day_end = case when v_item ? 'day_end' then (v_item ->> 'day_end')::int else day_end end
       where id = v_old.id;
      v_dm := v_dm + 1;
    end if;
  end loop;

  -- A row that gets its FIRST date after the kickoff was confirmed takes it as its baseline (not a change).
  if v_confirmed then
    perform set_config('app.baseline_correction', 'on', true);
    update public.project_phases set baseline_due_date = due_date where id = any (v_pids) and baseline_due_date is null and due_date is not null;
    update public.project_deliverables set baseline_due_date = due_date where id = any (v_dids) and baseline_due_date is null and due_date is not null;
    perform set_config('app.baseline_correction', '', true);
  end if;

  perform set_config('app.date_change_reason', '', true);
  perform set_config('app.date_change_note', '', true);
  return jsonb_build_object('phases_moved', v_pm, 'deliverables_moved', v_dm);
end $$;
revoke all on function public.programme_write_dates(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.programme_write_dates(uuid, jsonb, text, text) to service_role;

create or replace function public.apply_programme_dates(
  p_project_id uuid, p_patches jsonb, p_reason text default null, p_note text default null, p_require_reason boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_reason is not null and p_reason not in ('scope_change', 'client_delay', 'internal') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if public.programme_effective_role(p_project_id) not in ('admin', 'super_admin', 'marketing') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = p_project_id and status <> 'deleted'
    and (not is_test_project(id) or get_my_is_test_user()) for update;
  if not found then
    raise exception 'project_not_found' using errcode = 'P0002';
  end if;
  if p_require_reason and p_reason is null and public.programme_kickoff_confirmed(p_project_id)
     and public.programme_dates_later(p_project_id, p_patches) then
    raise exception 'date_change_required' using errcode = 'P0001';
  end if;
  return public.programme_write_dates(p_project_id, p_patches, p_reason, p_note);
end $$;
revoke all on function public.apply_programme_dates(uuid, jsonb, text, text, boolean) from public, anon;
grant execute on function public.apply_programme_dates(uuid, jsonb, text, text, boolean) to authenticated, service_role;

create or replace function public.apply_programme_kickoff(
  p_project_id uuid, p_started_at timestamptz, p_kickoff_date date, p_patches jsonb,
  p_reason text default null, p_note text default null, p_require_reason boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_started timestamptz;
  v_confirmed boolean;
  v_res jsonb;
begin
  if p_reason is not null and p_reason not in ('scope_change', 'client_delay', 'internal') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if public.programme_effective_role(p_project_id) not in ('admin', 'super_admin', 'pm') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  select programme_started_at, kickoff_confirmed_at is not null into v_old_started, v_confirmed
    from public.projects
   where id = p_project_id and status <> 'deleted' and (not is_test_project(id) or get_my_is_test_user()) for update;
  if not found then
    raise exception 'project_not_found' using errcode = 'P0002';
  end if;
  if v_old_started is null then
    raise exception 'programme_not_started' using errcode = 'P0001';
  end if;
  if v_confirmed and p_require_reason and p_reason is null
     and (p_started_at > v_old_started or public.programme_dates_later(p_project_id, p_patches)) then
    raise exception 'date_change_required' using errcode = 'P0001';
  end if;

  update public.projects set programme_started_at = p_started_at where id = p_project_id;
  update public.project_phases set actual_start_date = p_kickoff_date
   where project_id = p_project_id and source = 'programme' and phase_number = 1;
  v_res := public.programme_write_dates(p_project_id, p_patches, p_reason, p_note);

  if not v_confirmed then
    -- First confirmation: the dates just written ARE the baselines; nothing was logged (the project was not confirmed yet).
    perform set_config('app.baseline_correction', 'on', true);
    update public.projects set kickoff_confirmed_at = now() where id = p_project_id;
    update public.project_phases set baseline_due_date = due_date
     where project_id = p_project_id and source = 'programme' and due_date is not null;
    update public.project_deliverables set baseline_due_date = due_date
     where project_id = p_project_id and source = 'programme' and due_date is not null;
    perform set_config('app.baseline_correction', '', true);
  end if;
  return v_res || jsonb_build_object('first_confirmation', not v_confirmed);
end $$;
revoke all on function public.apply_programme_kickoff(uuid, timestamptz, date, jsonb, text, text, boolean) from public, anon;
grant execute on function public.apply_programme_kickoff(uuid, timestamptz, date, jsonb, text, text, boolean) to authenticated, service_role;

-- ── 6. correct_baseline: + programme phases and deliverables (kickoff must be confirmed) ───────────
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
  v_found boolean;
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
    v_found := found;
  elsif p_entity_type = 'ticket' then
    select baseline_due_date, project_id into v_old, v_project from tickets where id = p_entity_id;
    v_found := found;
  elsif p_entity_type = 'project_phase' then
    select baseline_due_date, project_id, source into v_old, v_project, v_src from project_phases where id = p_entity_id;
    v_found := found;
  elsif p_entity_type = 'project_deliverable' then
    select baseline_due_date, project_id, source into v_old, v_project, v_src from project_deliverables where id = p_entity_id;
    v_found := found;
    -- Manual / zoho_import deliverables have no baseline.
    if v_found and v_src is distinct from 'programme' then
      raise exception 'invalid_entity_type' using errcode = '22023';
    end if;
  else
    raise exception 'invalid_entity_type' using errcode = '22023';
  end if;
  if not v_found or (v_project is not null and is_test_project(v_project) and not get_my_is_test_user()) then
    raise exception 'entity_not_found' using errcode = 'P0002';
  end if;
  -- A programme row is baselined by the first kickoff confirmation; before that there is nothing to correct.
  if v_src = 'programme' and not public.programme_kickoff_confirmed(v_project) then
    raise exception 'kickoff_not_confirmed' using errcode = 'P0001';
  end if;

  perform set_config('app.baseline_correction', 'on', true);
  if p_entity_type = 'task' then
    update tasks set baseline_due_date = p_new_date where id = p_entity_id;
  elsif p_entity_type = 'ticket' then
    update tickets set baseline_due_date = p_new_date where id = p_entity_id;
  elsif p_entity_type = 'project_phase' then
    update project_phases set baseline_due_date = p_new_date where id = p_entity_id;
  else
    update project_deliverables set baseline_due_date = p_new_date where id = p_entity_id;
  end if;
  perform set_config('app.baseline_correction', '', true);

  insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, recorded_by, reason_set_at)
  values (p_entity_type, p_entity_id, v_old, p_new_date, 'baseline_correction', btrim(p_note), auth.uid(), now());
  return jsonb_build_object('baseline_due_date', p_new_date, 'old_baseline_due_date', v_old);
end $$;

-- ── 7. decide_deadline_change: read the baseline of a programme deliverable too ──────────────────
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
    select project_id, baseline_due_date into v_project, v_base from project_deliverables where id = v_row.entity_id;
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

commit;
