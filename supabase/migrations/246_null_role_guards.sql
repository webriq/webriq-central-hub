-- Migration 246: a NULL role must be refused by the SECURITY DEFINER guards (task 627)
--
-- Problem
--  `if get_my_role() not in (...)` (and programme_effective_role()) is NULL, not true, when the role is NULL (a signed-in user with no profiles
--  row, or any path where the helper yields NULL). `if NULL then raise` does not raise, so the guard is skipped. Found in the 509e plan
--  (_docs/plan/509e-plan-2026-12-09.md, finding 5); audited across supabase/migrations for task 627.
-- What it does
--  Re-creates six SECURITY DEFINER functions from their LATEST definitions (production bodies were read with pg_get_functiondef and match these
--  migrations), changing ONLY the role guard to `if not coalesce(<role expr> in (...), false) then raise ...`, so NULL is refused:
--    apply_programme_dates      (221)  programme_effective_role(...) in ('admin','super_admin','marketing')
--    apply_programme_kickoff    (221)  programme_effective_role(...) in ('admin','super_admin','pm')
--    correct_baseline           (221)  get_my_role() in ('admin','super_admin','pm')
--    add_deadline_reason        (219)  get_my_role() in ('admin','super_admin','pm')
--    decide_deadline_change     (224)  get_my_role() in ('admin','super_admin')   (project-less branch; the my_permission gate above it already refused NULL)
--    acceptance_reviews_guard   (223)  trigger: wraps only the role operand; service-role writes (auth.uid() null) still skip the block
--  Behaviour for every real role is unchanged. Not changed: spot_check_mark_line (its `or my_permission(...) = 'none'` operand already refuses NULL),
--  wiki_save_page (security invoker; RLS stops a NULL role). Every caller in src/ uses the session client (no adminClient/cron/MCP caller).
--  The revoke/grant pairs are re-stated (task 564): revoke all ... from public, anon; grant execute ... to authenticated, service_role.
-- Needs 219, 221, 223, 224. WRITTEN, NOT APPLIED. Re-runnable (create or replace).
--
-- ─── Rollback (verbatim: the previous bodies) ─────────────────────────────────
-- create or replace function public.apply_programme_dates(
--   p_project_id uuid, p_patches jsonb, p_reason text default null, p_note text default null, p_require_reason boolean default true)
-- returns jsonb
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- begin
--   if p_reason is not null and p_reason not in ('scope_change', 'client_delay', 'internal') then
--     raise exception 'invalid_reason' using errcode = '22023';
--   end if;
--   if public.programme_effective_role(p_project_id) not in ('admin', 'super_admin', 'marketing') then
--     raise exception 'not_permitted' using errcode = '42501';
--   end if;
--   perform 1 from public.projects where id = p_project_id and status <> 'deleted'
--     and (not is_test_project(id) or get_my_is_test_user()) for update;
--   if not found then
--     raise exception 'project_not_found' using errcode = 'P0002';
--   end if;
--   if p_require_reason and p_reason is null and public.programme_kickoff_confirmed(p_project_id)
--      and public.programme_dates_later(p_project_id, p_patches) then
--     raise exception 'date_change_required' using errcode = 'P0001';
--   end if;
--   return public.programme_write_dates(p_project_id, p_patches, p_reason, p_note);
-- end $$;
-- create or replace function public.apply_programme_kickoff(
--   p_project_id uuid, p_started_at timestamptz, p_kickoff_date date, p_patches jsonb,
--   p_reason text default null, p_note text default null, p_require_reason boolean default true)
-- returns jsonb
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   v_old_started timestamptz;
--   v_confirmed boolean;
--   v_res jsonb;
-- begin
--   if p_reason is not null and p_reason not in ('scope_change', 'client_delay', 'internal') then
--     raise exception 'invalid_reason' using errcode = '22023';
--   end if;
--   if public.programme_effective_role(p_project_id) not in ('admin', 'super_admin', 'pm') then
--     raise exception 'not_permitted' using errcode = '42501';
--   end if;
--   select programme_started_at, kickoff_confirmed_at is not null into v_old_started, v_confirmed
--     from public.projects
--    where id = p_project_id and status <> 'deleted' and (not is_test_project(id) or get_my_is_test_user()) for update;
--   if not found then
--     raise exception 'project_not_found' using errcode = 'P0002';
--   end if;
--   if v_old_started is null then
--     raise exception 'programme_not_started' using errcode = 'P0001';
--   end if;
--   if v_confirmed and p_require_reason and p_reason is null
--      and (p_started_at > v_old_started or public.programme_dates_later(p_project_id, p_patches)) then
--     raise exception 'date_change_required' using errcode = 'P0001';
--   end if;
--
--   update public.projects set programme_started_at = p_started_at where id = p_project_id;
--   update public.project_phases set actual_start_date = p_kickoff_date
--    where project_id = p_project_id and source = 'programme' and phase_number = 1;
--   v_res := public.programme_write_dates(p_project_id, p_patches, p_reason, p_note);
--
--   if not v_confirmed then
--     -- First confirmation: the dates just written ARE the baselines; nothing was logged (the project was not confirmed yet).
--     perform set_config('app.baseline_correction', 'on', true);
--     update public.projects set kickoff_confirmed_at = now() where id = p_project_id;
--     update public.project_phases set baseline_due_date = due_date
--      where project_id = p_project_id and source = 'programme' and due_date is not null;
--     update public.project_deliverables set baseline_due_date = due_date
--      where project_id = p_project_id and source = 'programme' and due_date is not null;
--     perform set_config('app.baseline_correction', '', true);
--   end if;
--   return v_res || jsonb_build_object('first_confirmation', not v_confirmed);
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
--   v_found boolean;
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
--     v_found := found;
--   elsif p_entity_type = 'ticket' then
--     select baseline_due_date, project_id into v_old, v_project from tickets where id = p_entity_id;
--     v_found := found;
--   elsif p_entity_type = 'project_phase' then
--     select baseline_due_date, project_id, source into v_old, v_project, v_src from project_phases where id = p_entity_id;
--     v_found := found;
--   elsif p_entity_type = 'project_deliverable' then
--     select baseline_due_date, project_id, source into v_old, v_project, v_src from project_deliverables where id = p_entity_id;
--     v_found := found;
--     -- Manual / zoho_import deliverables have no baseline.
--     if v_found and v_src is distinct from 'programme' then
--       raise exception 'invalid_entity_type' using errcode = '22023';
--     end if;
--   else
--     raise exception 'invalid_entity_type' using errcode = '22023';
--   end if;
--   if not v_found or (v_project is not null and is_test_project(v_project) and not get_my_is_test_user()) then
--     raise exception 'entity_not_found' using errcode = 'P0002';
--   end if;
--   -- A programme row is baselined by the first kickoff confirmation; before that there is nothing to correct.
--   if v_src = 'programme' and not public.programme_kickoff_confirmed(v_project) then
--     raise exception 'kickoff_not_confirmed' using errcode = 'P0001';
--   end if;
--
--   perform set_config('app.baseline_correction', 'on', true);
--   if p_entity_type = 'task' then
--     update tasks set baseline_due_date = p_new_date where id = p_entity_id;
--   elsif p_entity_type = 'ticket' then
--     update tickets set baseline_due_date = p_new_date where id = p_entity_id;
--   elsif p_entity_type = 'project_phase' then
--     update project_phases set baseline_due_date = p_new_date where id = p_entity_id;
--   else
--     update project_deliverables set baseline_due_date = p_new_date where id = p_entity_id;
--   end if;
--   perform set_config('app.baseline_correction', '', true);
--
--   insert into deadline_changes (entity_type, entity_id, old_date, new_date, reason, note, recorded_by, reason_set_at)
--   values (p_entity_type, p_entity_id, v_old, p_new_date, 'baseline_correction', btrim(p_note), auth.uid(), now());
--   return jsonb_build_object('baseline_due_date', p_new_date, 'old_baseline_due_date', v_old);
-- end $$;
-- create or replace function public.add_deadline_reason(p_id bigint, p_reason text, p_note text default null, p_linked_task_id uuid default null)
-- returns void
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   v_row deadline_changes%rowtype;
--   v_project uuid;
-- begin
--   if get_my_role() not in ('admin', 'super_admin', 'pm') then
--     raise exception 'not_permitted' using errcode = '42501';
--   end if;
--   if p_reason not in ('scope_change', 'client_delay', 'internal') then
--     raise exception 'invalid_reason' using errcode = '22023';
--   end if;
--   select * into v_row from deadline_changes where id = p_id for update;
--   if not found then
--     raise exception 'not_found' using errcode = 'P0002';
--   end if;
--   if v_row.entity_type = 'task' then select project_id into v_project from tasks where id = v_row.entity_id;
--   elsif v_row.entity_type = 'ticket' then select project_id into v_project from tickets where id = v_row.entity_id;
--   elsif v_row.entity_type = 'project_phase' then select project_id into v_project from project_phases where id = v_row.entity_id;
--   else select project_id into v_project from project_deliverables where id = v_row.entity_id;
--   end if;
--   if v_project is not null and is_test_project(v_project) and not get_my_is_test_user() then
--     raise exception 'not_found' using errcode = 'P0002';
--   end if;
--   if v_row.decision is not null then
--     raise exception 'already_decided' using errcode = 'P0001';
--   end if;
--   if v_row.reason is not null then
--     raise exception 'reason_already_set' using errcode = 'P0001';
--   end if;
--   update deadline_changes
--      set reason = p_reason, note = nullif(btrim(coalesce(p_note, '')), ''), linked_task_id = p_linked_task_id, reason_set_at = now()
--    where id = p_id;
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
--   v_in_force date;
--   r deadline_changes%rowtype;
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
--     select project_id, baseline_due_date into v_project, v_base from project_deliverables where id = v_row.entity_id;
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
--   -- Rule B (task 512, decided by Allen): the reason must be recorded on or before the deadline IN FORCE when the change was made, i.e. the
--   -- baseline moved by the earlier APPROVED scope_change / client_delay extensions of this entity, replayed oldest first. Same rule, same
--   -- order and same R6 Manila-date test as committedDate() in src/lib/scorecard/deadline.ts.
--   v_in_force := v_base;
--   for r in
--     select * from deadline_changes
--      where entity_type = v_row.entity_type and entity_id = v_row.entity_id
--        and (recorded_at, id) < (v_row.recorded_at, v_row.id)
--      order by recorded_at, id
--   loop
--     if r.decision = 'approve' and r.reason in ('scope_change', 'client_delay') and r.new_date is not null
--        and v_in_force is not null and r.new_date > v_in_force
--        and r.reason_set_at is not null and (r.reason_set_at at time zone 'Asia/Manila')::date <= v_in_force then
--       v_in_force := r.new_date;
--     end if;
--   end loop;
--   v_in_time := v_in_force is not null and v_row.reason_set_at is not null
--                and (v_row.reason_set_at at time zone 'Asia/Manila')::date <= v_in_force;
--   v_excusable := v_row.reason in ('scope_change', 'client_delay') and v_in_time;
--   if (p_decision = 'approve' and not v_excusable) or (p_decision = 'acknowledge' and v_excusable) then
--     raise exception 'wrong_pairing' using errcode = 'P0001';
--   end if;
--   update deadline_changes
--      set decision = p_decision, decision_note = nullif(btrim(coalesce(p_note, '')), ''), approved_by = auth.uid(), approved_at = now()
--    where id = p_id;
-- end $$;
-- create or replace function public.acceptance_reviews_guard()
-- returns trigger
-- language plpgsql
-- security definer
-- set search_path = public
-- as $$
-- declare
--   ev        public.status_events%rowtype;
--   v_project uuid;
--   v_kind    text;
-- begin
--   select * into ev from public.status_events where id = new.exit_event_id;
--   if not found or ev.entity_type not in ('task', 'ticket')
--      or ev.from_status is distinct from 'for_client_approval' or ev.to_status is not distinct from 'for_client_approval' then
--     raise exception 'not_an_exit' using errcode = '22023';
--   end if;
--   if (new.entity_type is not null and new.entity_type <> ev.entity_type) or (new.entity_id is not null and new.entity_id <> ev.entity_id) then
--     raise exception 'entity_mismatch' using errcode = '22023';
--   end if;
--   new.entity_type := ev.entity_type;
--   new.entity_id := ev.entity_id;
--
--   if ev.entity_type = 'task' then
--     select project_id, kind into v_project, v_kind from public.tasks where id = ev.entity_id;
--     if v_kind = 'checklist' then
--       raise exception 'checklist_rows_are_not_reviewed' using errcode = '22023';
--     end if;
--   else
--     select project_id into v_project from public.tickets where id = ev.entity_id;
--   end if;
--
--   -- 1 = the first exit. Counts exits (status_events), not reviews, so an unreviewed exit still advances the ordinal.
--   select count(*) into new.submission_no
--     from public.status_events s
--    where s.entity_type = ev.entity_type and s.entity_id = ev.entity_id
--      and s.from_status = 'for_client_approval' and s.to_status is distinct from 'for_client_approval'
--      and s.id <= ev.id;
--
--   -- A session records as itself and only if it is an admin, made the exit, or owns the project (D5). Service-role writes
--   -- (the route's adminClient, scripts) keep the recorded_by they pass.
--   if auth.uid() is not null then
--     new.recorded_by := auth.uid();
--     if get_my_role() not in ('admin', 'super_admin')
--        and ev.actor_id is distinct from auth.uid()
--        and not exists (select 1 from public.project_members m
--                         where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
--       raise exception 'not_permitted' using errcode = '42501';
--     end if;
--   end if;
--   return new;
-- end $$;
-- ────────────────────────────────────────────────────────────────────────────

-- apply_programme_dates (from 221)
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
  if not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin', 'marketing'), false) then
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

-- apply_programme_kickoff (from 221)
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
  if not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin', 'pm'), false) then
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

-- correct_baseline (from 221)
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
  if not coalesce(get_my_role() in ('admin', 'super_admin', 'pm'), false) then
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
revoke all on function public.correct_baseline(text, uuid, date, text) from public, anon;
grant execute on function public.correct_baseline(text, uuid, date, text) to authenticated, service_role;

-- add_deadline_reason (from 219)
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
  if not coalesce(get_my_role() in ('admin', 'super_admin', 'pm'), false) then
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

-- decide_deadline_change (from 224)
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
  v_in_force date;
  r deadline_changes%rowtype;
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
    if not coalesce(get_my_role() in ('admin', 'super_admin'), false) then
      raise exception 'not_permitted' using errcode = '42501';
    end if;
  elsif exists (select 1 from project_members m where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
    raise exception 'own_project' using errcode = 'P0001';
  end if;
  if v_row.recorded_by is not distinct from auth.uid() then
    raise exception 'own_change' using errcode = 'P0001';
  end if;
  -- Rule B (task 512, decided by Allen): the reason must be recorded on or before the deadline IN FORCE when the change was made, i.e. the
  -- baseline moved by the earlier APPROVED scope_change / client_delay extensions of this entity, replayed oldest first. Same rule, same
  -- order and same R6 Manila-date test as committedDate() in src/lib/scorecard/deadline.ts.
  v_in_force := v_base;
  for r in
    select * from deadline_changes
     where entity_type = v_row.entity_type and entity_id = v_row.entity_id
       and (recorded_at, id) < (v_row.recorded_at, v_row.id)
     order by recorded_at, id
  loop
    if r.decision = 'approve' and r.reason in ('scope_change', 'client_delay') and r.new_date is not null
       and v_in_force is not null and r.new_date > v_in_force
       and r.reason_set_at is not null and (r.reason_set_at at time zone 'Asia/Manila')::date <= v_in_force then
      v_in_force := r.new_date;
    end if;
  end loop;
  v_in_time := v_in_force is not null and v_row.reason_set_at is not null
               and (v_row.reason_set_at at time zone 'Asia/Manila')::date <= v_in_force;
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

-- acceptance_reviews_guard (from 223)
create or replace function public.acceptance_reviews_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ev        public.status_events%rowtype;
  v_project uuid;
  v_kind    text;
begin
  select * into ev from public.status_events where id = new.exit_event_id;
  if not found or ev.entity_type not in ('task', 'ticket')
     or ev.from_status is distinct from 'for_client_approval' or ev.to_status is not distinct from 'for_client_approval' then
    raise exception 'not_an_exit' using errcode = '22023';
  end if;
  if (new.entity_type is not null and new.entity_type <> ev.entity_type) or (new.entity_id is not null and new.entity_id <> ev.entity_id) then
    raise exception 'entity_mismatch' using errcode = '22023';
  end if;
  new.entity_type := ev.entity_type;
  new.entity_id := ev.entity_id;

  if ev.entity_type = 'task' then
    select project_id, kind into v_project, v_kind from public.tasks where id = ev.entity_id;
    if v_kind = 'checklist' then
      raise exception 'checklist_rows_are_not_reviewed' using errcode = '22023';
    end if;
  else
    select project_id into v_project from public.tickets where id = ev.entity_id;
  end if;

  -- 1 = the first exit. Counts exits (status_events), not reviews, so an unreviewed exit still advances the ordinal.
  select count(*) into new.submission_no
    from public.status_events s
   where s.entity_type = ev.entity_type and s.entity_id = ev.entity_id
     and s.from_status = 'for_client_approval' and s.to_status is distinct from 'for_client_approval'
     and s.id <= ev.id;

  -- A session records as itself and only if it is an admin, made the exit, or owns the project (D5). Service-role writes
  -- (the route's adminClient, scripts) keep the recorded_by they pass.
  if auth.uid() is not null then
    new.recorded_by := auth.uid();
    if not coalesce(get_my_role() in ('admin', 'super_admin'), false)
       and ev.actor_id is distinct from auth.uid()
       and not exists (select 1 from public.project_members m
                        where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
      raise exception 'not_permitted' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.acceptance_reviews_guard() from public, anon;
grant execute on function public.acceptance_reviews_guard() to authenticated, service_role;

