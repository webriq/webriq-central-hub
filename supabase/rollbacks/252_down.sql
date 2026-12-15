-- Rollback for migration 252 (task 509e N6): removes the oi test-data policy. Test-project oi rows become visible and writable again to staff
-- holding the programme keys. Idempotent.
drop policy if exists onboarding_internal_deliverables_test_hidden on public.onboarding_internal_deliverables;
