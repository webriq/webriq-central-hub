-- Rollback for migration 251 (task 509e PR 2b). Restores the 201 / 160 / 070 policies and 246's apply_programme_dates body, drops the four column
-- guards and the programme_rls_converted() marker. The seed rows stay (they equal 247's; the app reads them either way). Run it only after the
-- Settings grid no longer relies on the keys in the database (a widened key would simply stop working at the database; nothing is lost).
begin;

drop trigger if exists project_phases_guard_update on public.project_phases;
drop function if exists public.project_phases_guard_update();
drop trigger if exists project_deliverables_guard_update on public.project_deliverables;
drop function if exists public.project_deliverables_guard_update();
drop trigger if exists onboarding_internal_deliverables_guard_write on public.onboarding_internal_deliverables;
drop function if exists public.onboarding_internal_deliverables_guard_write();
drop trigger if exists phase_programme_state_guard_write on public.phase_programme_state;
drop function if exists public.phase_programme_state_guard_write();

drop policy if exists project_phases_insert on public.project_phases;
drop policy if exists project_phases_update on public.project_phases;
drop policy if exists project_phases_delete on public.project_phases;
drop policy if exists project_phases_write on public.project_phases;
create policy project_phases_write on public.project_phases for all to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

drop policy if exists project_deliverables_insert on public.project_deliverables;
drop policy if exists project_deliverables_update on public.project_deliverables;
drop policy if exists project_deliverables_delete on public.project_deliverables;
drop policy if exists project_deliverables_write on public.project_deliverables;
create policy project_deliverables_write on public.project_deliverables for all to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

drop policy if exists phase_programme_state_insert on public.phase_programme_state;
drop policy if exists phase_programme_state_update on public.phase_programme_state;
drop policy if exists phase_programme_state_delete on public.phase_programme_state;
drop policy if exists phase_programme_state_write on public.phase_programme_state;
create policy phase_programme_state_write on public.phase_programme_state for all to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'marketing'))
  with check (get_my_role() in ('admin', 'super_admin', 'marketing'));

drop policy if exists onboarding_internal_deliverables_programme_insert on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_programme_update on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_marketing_insert on public.onboarding_internal_deliverables;
drop policy if exists onboarding_internal_deliverables_marketing_update on public.onboarding_internal_deliverables;
create policy onboarding_internal_deliverables_marketing_insert
  on public.onboarding_internal_deliverables for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin', 'marketing'));
create policy onboarding_internal_deliverables_marketing_update
  on public.onboarding_internal_deliverables for update to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'marketing'))
  with check (get_my_role() in ('admin', 'super_admin', 'marketing'));

-- apply_programme_dates: 246's body (NULL-role fix kept, marketing-only list).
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

drop function if exists public.programme_rls_converted();

notify pgrst, 'reload schema';
commit;
