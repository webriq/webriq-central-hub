-- Migration 224: deadline-extension chain, rule B (task 512, Team Performance)
--
-- decide_deadline_change() (219, as 221 left it) judged "in time" against the entity's BASELINE only, so a second extension (logged after the
-- baseline, but before the already-extended deadline) could never be approved. Rule B (decided by Allen): approve is allowed when the reason
-- was recorded on or before the deadline IN FORCE at that moment = the baseline moved by the entity's earlier APPROVED scope_change /
-- client_delay extensions, replayed oldest first. A request whose reason came after the in-force deadline can't be approved as an exception
-- (it can only be acknowledged: the pairing rules are unchanged). This is the same rule as committedDate() in src/lib/scorecard/deadline.ts
-- (ordered by recorded_at then id; approved scope_change / client_delay rows only; only if moving later; reason logged on or before the date
-- in force when each was recorded, Manila date, R6).
--
-- What changes: only the in-time comparison inside decide_deadline_change (a v_in_force replay loop replaces the compare with v_base).
-- Permission check, pairing, not_found, test data, already_decided, not_decidable, D5 owner / recorder rules, the update, SECURITY DEFINER,
-- search_path and the grants are exactly 221's (the grants are restated below; create or replace keeps them anyway, task 564).
--
-- Consequences: a chained extension is approvable only after the earlier one is approved (oldest first); no data changes (decided rows are
-- final and anything approved under the baseline-only rule is also valid under this rule, because the chain starts at the baseline).
--
-- Requires 219 (deadline_changes, decide_deadline_change) and 221 (the function it replaces reads project_deliverables.baseline_due_date).
-- WRITTEN, NOT APPLIED. Idempotent (create or replace).
--
-- ─── Rollback (verbatim: 221's function text) ──────────────────────────────────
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
-- revoke all on function public.decide_deadline_change(bigint, text, text) from public, anon;
-- grant execute on function public.decide_deadline_change(bigint, text, text) to authenticated, service_role;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.deadline_changes') is null
     or to_regprocedure('public.decide_deadline_change(bigint, text, text)') is null then
    raise exception 'Migration 224 needs migration 219 (deadline_changes, decide_deadline_change) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'projects' and column_name = 'kickoff_confirmed_at')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'project_deliverables' and column_name = 'baseline_due_date') then
    raise exception 'Migration 224 needs migration 221 (projects.kickoff_confirmed_at, project_deliverables.baseline_due_date) applied first';
  end if;
end $$;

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
    if get_my_role() not in ('admin', 'super_admin') then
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

commit;
