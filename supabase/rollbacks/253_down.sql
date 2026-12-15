-- Rollback for migration 253: removes the three test-data policies, then the helper. Test-project phases, deliverables and wizard state become visible (and writable
-- with the right key) to non-Test staff again. Idempotent; the policy goes first because phase_programme_state_test_hidden depends on is_test_phase().
begin;
drop policy if exists phase_programme_state_test_hidden on public.phase_programme_state;
drop policy if exists project_deliverables_test_hidden on public.project_deliverables;
drop policy if exists project_phases_test_hidden on public.project_phases;
drop function if exists public.is_test_phase(uuid);
commit;
