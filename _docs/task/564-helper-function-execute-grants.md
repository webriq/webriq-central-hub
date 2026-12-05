# 564: Revoke anon/PUBLIC EXECUTE on SECURITY DEFINER RLS helpers

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Security hardening (migration)
**Status:** Planned (not assigned)
**Source:** QA of 509b PR 2, plus the manager's read-only production check (2026-12-05).

## Facts (production, 2026-12-05)
- `get_my_role`, `my_permission`, `is_test_project`, `get_my_is_test_user` and `get_my_customer_id` are SECURITY DEFINER with `search_path=public`. All have default EXECUTE for PUBLIC and `anon` granted.
- The anon key can call them. Most return nothing useful without a session. `is_test_project(uuid)` reveals one bit (is a project a test project) for a guessed UUID.
- `is_test_customer(text)` (203/205) already revokes PUBLIC and anon.

## Change
- One migration: `revoke execute … from public, anon`, then `grant execute … to authenticated, service_role`, for each helper.
- First check that no anon-reachable RLS policy or view calls these, e.g. public onboarding paths. A policy evaluated for anon that calls a revoked function errors instead of denying. Report before revoking if any do.
- Written, not applied, idempotent, rollback in the header.

## Pass criteria
- Throwaway Postgres: anon gets permission denied on each helper, and every authenticated-role RLS matrix (508/509a/509b/562 checks) is unchanged.
- No anon path breaks, shown by code read and the policy inventory.
