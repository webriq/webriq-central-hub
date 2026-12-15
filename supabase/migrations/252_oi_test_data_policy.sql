-- Migration 252: test-data hiding for onboarding_internal_deliverables (task 509e N6)
-- WRITTEN, NOT APPLIED — Allen applies it himself.
--
-- onboarding_internal_deliverables (oi) has no test-data policy at all. Elsewhere test rows are hidden by a restrictive *_test_hidden policy (projects, tasks and the
-- inbox tables in prod) or, on project_phases / project_deliverables / phase_programme_state, only by 181's permissive *_test_user_all policies (Test User access, 476).
-- So a staff member who is not a Test User, and holds a programme key, could read and write oi rows of is_test projects. This adds the same RESTRICTIVE
-- policy: a row of a test project is visible and writable only to Test Users (admins included in the hiding, as everywhere else). Restrictive policies
-- are ANDed with the permissive ones, so the existing key-based policies (251) still decide who may act; this only removes test rows from everyone else.
-- Helpers are the existing is_test_project() and get_my_is_test_user(); service_role / adminClient bypass RLS and are unaffected. Idempotent.

begin;
drop policy if exists onboarding_internal_deliverables_test_hidden on public.onboarding_internal_deliverables;
create policy onboarding_internal_deliverables_test_hidden on public.onboarding_internal_deliverables as restrictive for all to authenticated
  using (not public.is_test_project(project_id) or public.get_my_is_test_user())
  with check (not public.is_test_project(project_id) or public.get_my_is_test_user());
commit;
