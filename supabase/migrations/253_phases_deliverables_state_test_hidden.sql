-- Migration 253: test-data hiding for project_phases, project_deliverables and phase_programme_state (task 509e follow-up to N6)
-- WRITTEN, NOT APPLIED — Allen applies it himself.
--
-- What it closes. Migration 181 (task 476) gave project_phases and project_deliverables only PERMISSIVE "*_test_user_all" policies (a Test User gets full access on a
-- test project); it did not add a RESTRICTIVE hide, and phase_programme_state got no test policy at all. The read and write policies (201 / 251, role lists and
-- my_permission() keys) never look at is_test, so a staff member who is not a Test User could read the rows of an is_test project (admin, super_admin, pm, developer,
-- marketing), and change them with the right key, through a direct API call that knows an id. The project row itself is hidden by projects_test_hidden, which
-- stops the pages but not the id-keyed routes. 252 closed the same gap on onboarding_internal_deliverables; this does it for the three remaining programme tables.
--
-- What it adds: one RESTRICTIVE FOR ALL policy per table, to authenticated:
--   project_phases        project_phases_test_hidden            not is_test_project(project_id) or get_my_is_test_user()   (USING and WITH CHECK)
--   project_deliverables  project_deliverables_test_hidden      the same
--   phase_programme_state phase_programme_state_test_hidden     not is_test_phase(phase_id) or (select get_my_is_test_user())   (USING and WITH CHECK)
-- phase_programme_state has no project_id, so is_test_phase(phase_id) resolves phase -> project. It is SECURITY DEFINER on purpose: with the policy on project_phases in
-- place a non-Test caller cannot see a test phase, so an inline subquery would find nothing and let the row through (task 564: revoke/grant below).
-- Restrictive policies are ANDed with the existing permissive ones, so who may act (the keys of 251) is unchanged; test rows just disappear for non-Test users, admins
-- included, as everywhere else (476). Test Users keep their access; service_role / adminClient bypass RLS. The 251 guard triggers and apply_programme_dates are untouched.
-- The user check is wrapped as an initPlan, `(select public.get_my_is_test_user())`, as tasks_test_hidden does: evaluated once per statement, not once per row.
-- Idempotent (drop policy if exists, create or replace function); one transaction.

begin;

create or replace function public.is_test_phase(p_phase_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select pr.is_test from public.project_phases ph join public.projects pr on pr.id = ph.project_id where ph.id = p_phase_id), false)
$$;
revoke all on function public.is_test_phase(uuid) from public, anon;
grant execute on function public.is_test_phase(uuid) to authenticated, service_role;

drop policy if exists project_phases_test_hidden on public.project_phases;
create policy project_phases_test_hidden on public.project_phases as restrictive for all to authenticated
  using (not public.is_test_project(project_id) or (select public.get_my_is_test_user()))
  with check (not public.is_test_project(project_id) or (select public.get_my_is_test_user()));

drop policy if exists project_deliverables_test_hidden on public.project_deliverables;
create policy project_deliverables_test_hidden on public.project_deliverables as restrictive for all to authenticated
  using (not public.is_test_project(project_id) or (select public.get_my_is_test_user()))
  with check (not public.is_test_project(project_id) or (select public.get_my_is_test_user()));

drop policy if exists phase_programme_state_test_hidden on public.phase_programme_state;
create policy phase_programme_state_test_hidden on public.phase_programme_state as restrictive for all to authenticated
  using (not public.is_test_phase(phase_id) or (select public.get_my_is_test_user()))
  with check (not public.is_test_phase(phase_id) or (select public.get_my_is_test_user()));

commit;
