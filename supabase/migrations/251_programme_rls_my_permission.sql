-- Migration 251: programme write RLS on my_permission() (task 509e, PR 2b)
--
-- What it does
--  1. Seeds role_permissions for the five programme write keys (25 rows = the 247 rows, so 247 and 251 apply in either order).
--     SQL my_permission() answers 'none' for a missing row, so without the seed the policies below would lock marketing out.
--     Idempotent (on conflict do nothing); the history trigger is off for the seed; a count guard fails the migration if it didn't land.
--  2. Programme write RLS (the `source = 'programme'` branch only; the non-programme branch is the 201 text, byte for byte):
--       project_phases                    UPDATE  programme.complete_phase
--       project_deliverables              UPDATE  programme.update_deliverables (status, completed_at) or programme.reschedule (dates)
--       phase_programme_state             INSERT, UPDATE  programme.edit_wizard_data (wizard_data only)
--       onboarding_internal_deliverables  INSERT, UPDATE  programme.update_deliverables
--     The old FOR ALL policies (project_phases_write, project_deliverables_write, phase_programme_state_write) are split: INSERT and
--     DELETE keep the old role list (programme: admin / super_admin / marketing), only UPDATE (and INSERT on the two small tables) follows
--     the keys. programme.add_deliverables stays app-only: its routes write with adminClient after can(), and an INSERT policy on it would
--     widen pm (who holds the key by default) beyond what the database allows today.
--  3. Column guards (BEFORE INSERT/UPDATE, named to fire before the existing triggers): a key opens only its own columns.
--       project_phases (programme rows)    status, actual_start_date, actual_completed_date; any other column needs role admin / super_admin / marketing
--       project_deliverables (programme)   status, completed_at need update_deliverables; start_date, due_date, day_start, day_end need reschedule;
--                                          any other column needs role admin / super_admin / marketing
--       onboarding_internal_deliverables   status (+ updated_at) only: project_id / deliverable_key stay fixed; no back-dated created_at on INSERT
--       phase_programme_state              wizard_data only; override_note, is_manual_override, delay_note (+ audit columns) need the old role
--     Bypassed for anything that isn't `authenticated` / `anon` (service_role = adminClient, postgres, SECURITY DEFINER functions such as
--     apply_programme_dates) and, on the two project_* tables, for Test Users on test projects (181's *_test_user_all policies give them full access).
--     Non-programme rows are not guarded here (201's keys decide).
--  4. apply_programme_dates(): the role guard follows programme.reschedule. Body = 246's (the NULL-role fix `not coalesce(..., false)`), changing only
--     the role expression. The Test User rule is kept: a marketing Test User on a test project is effectively pm, so the key term only counts when
--     the effective role is the real role.
--  5. programme_rls_converted(): marker the app probes before Settings may widen the four DB-enforced keys (rlsGated: "programme").
--
-- Defaults reproduce today's access exactly (admin / super_admin always; marketing for every programme write; pm only add_deliverables via the API).
-- Not covered: customer_phases / customer_deliverables (marketing-only, no Hub route in scope), SELECT policies, the 181 test-data policies.
--
-- Requires 196 (role_permissions, my_permission), 181 (get_my_is_test_user, is_test_project), 160 (project_phases / project_deliverables /
-- phase_programme_state), 201 (the policies being replaced) and 246 (apply_programme_dates with the NULL-role fix: apply 246 BEFORE 251, because
-- re-applying 246 after 251 would put the marketing-only role list back). The migration refuses to run if 246 is missing.
-- WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and narrow-only settings.
--
-- ─── Rollback: supabase/rollbacks/251_down.sql (restores the 160 / 201 / 070 policies, drops the guards and the marker, restores 246's body;
--     the seed rows stay, they are harmless and equal to 247's) ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null or to_regclass('public.role_permissions') is null then
    raise exception 'Migration 251 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null or to_regprocedure('public.is_test_project(uuid)') is null then
    raise exception 'Migration 251 needs migration 181 (get_my_is_test_user, is_test_project) applied first';
  end if;
  if to_regprocedure('public.apply_programme_dates(uuid,jsonb,text,text,boolean)') is null
     or pg_get_functiondef('public.apply_programme_dates(uuid,jsonb,text,text,boolean)'::regprocedure) not like '%coalesce(public.programme_effective_role%' then
    raise exception 'Migration 251 needs migration 246 (apply_programme_dates with the NULL-role fix) applied first';
  end if;
end $$;

-- ── 1. Seed (same 25 rows as 247) ────────────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'programme.add_deliverables', 'all', null),
  ('developer', 'programme.add_deliverables', 'none', null),
  ('marketing', 'programme.add_deliverables', 'all', null),
  ('hr', 'programme.add_deliverables', 'none', null),
  ('client', 'programme.add_deliverables', 'none', null),
  ('pm', 'programme.update_deliverables', 'none', null),
  ('developer', 'programme.update_deliverables', 'none', null),
  ('marketing', 'programme.update_deliverables', 'all', null),
  ('hr', 'programme.update_deliverables', 'none', null),
  ('client', 'programme.update_deliverables', 'none', null),
  ('pm', 'programme.reschedule', 'none', null),
  ('developer', 'programme.reschedule', 'none', null),
  ('marketing', 'programme.reschedule', 'all', null),
  ('hr', 'programme.reschedule', 'none', null),
  ('client', 'programme.reschedule', 'none', null),
  ('pm', 'programme.complete_phase', 'none', null),
  ('developer', 'programme.complete_phase', 'none', null),
  ('marketing', 'programme.complete_phase', 'all', null),
  ('hr', 'programme.complete_phase', 'none', null),
  ('client', 'programme.complete_phase', 'none', null),
  ('pm', 'programme.edit_wizard_data', 'none', null),
  ('developer', 'programme.edit_wizard_data', 'none', null),
  ('marketing', 'programme.edit_wizard_data', 'all', null),
  ('hr', 'programme.edit_wizard_data', 'none', null),
  ('client', 'programme.edit_wizard_data', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

do $$
begin
  if (select count(*) from public.role_permissions where action in ('programme.add_deliverables', 'programme.update_deliverables', 'programme.reschedule', 'programme.complete_phase', 'programme.edit_wizard_data')) < 25 then
    raise exception 'Migration 251: seed rows missing';
  end if;
end $$;

-- ── 2. Column guards ─────────────────────────────────────────────────────────────────────────────────────
-- project_phases: complete-phase writes status + actual_completed_date (+ actual_start_date on the next phase).
create or replace function public.project_phases_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if old.source is distinct from 'programme' and new.source is distinct from 'programme' then return new; end if;
  if get_my_is_test_user() and is_test_project(old.project_id) and is_test_project(new.project_id) then return new; end if; -- both ends: a row can't be moved between a real and a test project
  select coalesce(array_agg(n.key), '{}') into v_cols
    from jsonb_each(to_jsonb(new)) n
   where n.key <> 'updated_at' and n.value is distinct from (to_jsonb(old) -> n.key);
  if v_cols <@ array['status', 'actual_start_date', 'actual_completed_date'] then return new; end if;
  if coalesce(get_my_role() in ('admin', 'super_admin', 'marketing'), false) then return new; end if;
  raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = array_to_string(v_cols, ',');
end $$;
revoke all on function public.project_phases_guard_update() from public, anon;
grant execute on function public.project_phases_guard_update() to authenticated, service_role;
drop trigger if exists project_phases_guard_update on public.project_phases;
create trigger project_phases_guard_update
  before update on public.project_phases
  for each row execute function public.project_phases_guard_update();

create or replace function public.project_deliverables_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
  v_other text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if old.source is distinct from 'programme' and new.source is distinct from 'programme' then return new; end if;
  if get_my_is_test_user() and is_test_project(old.project_id) and is_test_project(new.project_id) then return new; end if; -- both ends: a row can't be moved between a real and a test project
  select coalesce(array_agg(n.key), '{}') into v_cols
    from jsonb_each(to_jsonb(new)) n
   where n.key <> 'updated_at' and n.value is distinct from (to_jsonb(old) -> n.key);
  if v_cols && array['status', 'completed_at'] and (select my_permission('programme.update_deliverables')) = 'none' then
    raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = 'status';
  end if;
  if v_cols && array['start_date', 'due_date', 'day_start', 'day_end'] and (select my_permission('programme.reschedule')) = 'none' then
    raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = 'dates';
  end if;
  select coalesce(array_agg(c), '{}') into v_other
    from unnest(v_cols) c where c <> all (array['status', 'completed_at', 'start_date', 'due_date', 'day_start', 'day_end']);
  if cardinality(v_other) = 0 then return new; end if;
  if coalesce(get_my_role() in ('admin', 'super_admin', 'marketing'), false) then return new; end if;
  raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = array_to_string(v_other, ',');
end $$;
revoke all on function public.project_deliverables_guard_update() from public, anon;
grant execute on function public.project_deliverables_guard_update() to authenticated, service_role;
drop trigger if exists project_deliverables_guard_update on public.project_deliverables;
create trigger project_deliverables_guard_update
  before update on public.project_deliverables
  for each row execute function public.project_deliverables_guard_update();

-- phase_programme_state: edit_wizard_data holders write wizard_data (the Wizard upsert also sends phase_id + updated_at). INSERT compares the
-- non-key columns with their defaults (null / false), UPDATE with the old row.
create or replace function public.phase_programme_state_guard_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    select coalesce(array_agg(n.key), '{}') into v_cols
      from jsonb_each(to_jsonb(new)) n
     where n.key not in ('phase_id', 'wizard_data', 'created_at', 'updated_at') and n.value not in ('null'::jsonb, 'false'::jsonb);
    if new.created_at is distinct from now() then v_cols := v_cols || 'created_at'::text; end if; -- the default is now(); no back-dating
  else
    select coalesce(array_agg(n.key), '{}') into v_cols
      from jsonb_each(to_jsonb(new)) n
     where n.key not in ('updated_at', 'wizard_data') and n.value is distinct from (to_jsonb(old) -> n.key);
  end if;
  if cardinality(v_cols) = 0 then return new; end if;
  if coalesce(get_my_role() in ('admin', 'super_admin', 'marketing'), false) then return new; end if;
  raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = array_to_string(v_cols, ',');
end $$;
revoke all on function public.phase_programme_state_guard_write() from public, anon;
grant execute on function public.phase_programme_state_guard_write() to authenticated, service_role;
drop trigger if exists phase_programme_state_guard_write on public.phase_programme_state;
create trigger phase_programme_state_guard_write
  before insert or update on public.phase_programme_state
  for each row execute function public.phase_programme_state_guard_write();

-- onboarding_internal_deliverables: update_deliverables holders write the checklist status (the route upserts project_id, deliverable_key, status,
-- updated_at). On UPDATE only status (+ updated_at) may change, so project_id and deliverable_key stay fixed; INSERT may not back-date created_at.
create or replace function public.onboarding_internal_deliverables_guard_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.created_at is distinct from now() then v_cols := array['created_at']; else return new; end if;
  else
    select coalesce(array_agg(n.key), '{}') into v_cols
      from jsonb_each(to_jsonb(new)) n
     where n.key not in ('updated_at', 'status') and n.value is distinct from (to_jsonb(old) -> n.key);
    if cardinality(v_cols) = 0 then return new; end if;
  end if;
  if coalesce(get_my_role() in ('admin', 'super_admin', 'marketing'), false) then return new; end if;
  raise exception 'programme_columns_not_permitted' using errcode = '42501', detail = array_to_string(v_cols, ',');
end $$;
revoke all on function public.onboarding_internal_deliverables_guard_write() from public, anon;
grant execute on function public.onboarding_internal_deliverables_guard_write() to authenticated, service_role;
drop trigger if exists onboarding_internal_deliverables_guard_write on public.onboarding_internal_deliverables;
create trigger onboarding_internal_deliverables_guard_write
  before insert or update on public.onboarding_internal_deliverables
  for each row execute function public.onboarding_internal_deliverables_guard_write();

-- ── 3. Policies ──────────────────────────────────────────────────────────────────────────────────────────
-- project_phases: INSERT / DELETE = the 201 text; UPDATE programme branch = programme.complete_phase.
drop policy if exists project_phases_write on public.project_phases;
drop policy if exists project_phases_insert on public.project_phases;
drop policy if exists project_phases_update on public.project_phases;
drop policy if exists project_phases_delete on public.project_phases;
create policy project_phases_insert on public.project_phases for insert to authenticated
  with check ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
create policy project_phases_update on public.project_phases for update to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
      or (source = 'programme' and (select my_permission('programme.complete_phase')) <> 'none'))
  with check ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
           or (source = 'programme' and (select my_permission('programme.complete_phase')) <> 'none'));
create policy project_phases_delete on public.project_phases for delete to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

-- project_deliverables: UPDATE programme branch = update_deliverables or reschedule (the guard decides per column).
drop policy if exists project_deliverables_write on public.project_deliverables;
drop policy if exists project_deliverables_insert on public.project_deliverables;
drop policy if exists project_deliverables_update on public.project_deliverables;
drop policy if exists project_deliverables_delete on public.project_deliverables;
create policy project_deliverables_insert on public.project_deliverables for insert to authenticated
  with check ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
create policy project_deliverables_update on public.project_deliverables for update to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
      or (source = 'programme' and ((select my_permission('programme.update_deliverables')) <> 'none' or (select my_permission('programme.reschedule')) <> 'none')))
  with check ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
           or (source = 'programme' and ((select my_permission('programme.update_deliverables')) <> 'none' or (select my_permission('programme.reschedule')) <> 'none')));
create policy project_deliverables_delete on public.project_deliverables for delete to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

-- phase_programme_state: INSERT / UPDATE = programme.edit_wizard_data; DELETE = the 160 role list.
drop policy if exists phase_programme_state_write on public.phase_programme_state;
drop policy if exists phase_programme_state_insert on public.phase_programme_state;
drop policy if exists phase_programme_state_update on public.phase_programme_state;
drop policy if exists phase_programme_state_delete on public.phase_programme_state;
create policy phase_programme_state_insert on public.phase_programme_state for insert to authenticated
  with check ((select my_permission('programme.edit_wizard_data')) <> 'none');
create policy phase_programme_state_update on public.phase_programme_state for update to authenticated
  using ((select my_permission('programme.edit_wizard_data')) <> 'none')
  with check ((select my_permission('programme.edit_wizard_data')) <> 'none');
create policy phase_programme_state_delete on public.phase_programme_state for delete to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'marketing'));

-- onboarding_internal_deliverables: INSERT / UPDATE = programme.update_deliverables (admin / super_admin are 'all' in my_permission, so the
-- role set at the defaults is admin / super_admin / marketing, identical to 070); DELETE = the 070 role list.
drop policy if exists onboarding_internal_deliverables_marketing_insert on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_marketing_update on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_programme_insert on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_programme_update on public.onboarding_internal_deliverables;
create policy onboarding_internal_deliverables_programme_insert on public.onboarding_internal_deliverables for insert to authenticated
  with check ((select my_permission('programme.update_deliverables')) <> 'none');
create policy onboarding_internal_deliverables_programme_update on public.onboarding_internal_deliverables for update to authenticated
  using ((select my_permission('programme.update_deliverables')) <> 'none')
  with check ((select my_permission('programme.update_deliverables')) <> 'none');

-- ── 4. apply_programme_dates: the role guard follows programme.reschedule ───────────────────────────────────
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
  if not coalesce(public.programme_effective_role(p_project_id) in ('admin', 'super_admin')
                  or (public.programme_effective_role(p_project_id) = get_my_role() and my_permission('programme.reschedule') <> 'none'), false) then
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

-- ── 5. Marker for the app's widening probe ────────────────────────────────────────────────────────────────
create or replace function public.programme_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.programme_rls_converted() from public, anon;
grant execute on function public.programme_rls_converted() to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
