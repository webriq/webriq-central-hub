# 564: Revoke anon/PUBLIC EXECUTE on SECURITY DEFINER RLS helpers

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Security hardening (migration)
**Status:** QA PASS 2026-12-05. Committed to `allen-branch`. Migration 206 is written, not applied, and has no dependencies, so it can go at any point.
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

## Implementation (developer-1, 2026-12-05)
- **Migration 206** (`supabase/migrations/206_helper_function_execute_grants.sql`, written, not applied, idempotent, rollback in the header): loops over `get_my_role()`, `get_my_customer_id()`, `get_my_is_test_user()`, `is_test_project(uuid)`, `my_permission(text)`, plus `my_test_project_ids()` and `is_test_customer(text)` (already correct; included so all seven end identical). `revoke all … from public, anon; grant execute … to authenticated, service_role`. A missing function is skipped with a NOTICE, so apply order doesn't matter.
- **Inventory (production read-only, 2026-12-05, plus all migration text):** no policy whose roles include public or anon calls a helper (production: 244 `{authenticated}`, 1 `{service_role}`, 6 `{public}`: the two cron job policies, the three `onboarding-assets` storage policies, `user_avatars_public_read`; none calls a helper). 197 live policies call a helper, all authenticated-only; in the repo 307 migration policies call helpers, all `to authenticated` / `to service_role`. No view, column default or CHECK constraint calls a helper. No `rpc()` call to a helper in `src`. Public onboarding uses `adminClient`.
- **Check:** `bash _docs/task/564-helper-grants.sql-check.sh <scratch-dir>` (throwaway Postgres 17, Supabase-style default privileges, real helper bodies): anon and a PUBLIC-only role can call the five helpers before, are denied on all seven after; authenticated and service_role keep EXECUTE; authenticated matrix identical; anon on authenticated-only / to-public-without-helper tables unchanged; anon through a SECURITY DEFINER wrapper still works; negative controls (a `to public` policy calling a helper, a SECURITY INVOKER wrapper) error for anon after; bare DB skips with 7 NOTICEs; idempotent; rollback restores the pre-206 matrix. The `509a-pr2-rls`, `509b-rls` and `562-test-assets` scripts also apply 206 and assert their matrices are unchanged.

## Follow-ups (documented, not done)
1. **Seven other functions call the helpers and are executable by PUBLIC/anon:** `can_access_note_folder`, `drive_file_level`, `drive_folder_level`, `drive_is_staff`, `wiki_page_draft_holders` (SECURITY DEFINER) and `can_see_wiki_draft`, `wiki_save_page` (SECURITY INVOKER; for anon they error once the helpers are revoked, they don't leak). All are used by authenticated-only policies or logged-in wiki code, so a revoke of anon/PUBLIC on them is the same safe change; needs its own inventory.
2. **anon holds full table grants (select/insert/update/delete) on all 91 RLS-enabled tables in production**, so it is protected by RLS alone. A `revoke` of anon on tables with no anon policy would be defence in depth.
3. **Supabase default privileges** grant EXECUTE on every new function in `public` to anon (and PUBLIC by default): `alter default privileges in schema public revoke execute on functions from anon, public` would make the revoke automatic for future helpers. Until then the rule is in `_docs/context/permissions.md`.

## QA (2026-12-05): PASS 5/5
QA used its own throwaway Postgres, with the helpers created with default PUBLIC grants (the production state).
1. **Grants:** anon can call the 5 original helpers before 206, and is denied on all 7 after it. authenticated and service_role keep EXECUTE. Every ACL is `{authenticated=X, service_role=X}`.
2. **Authenticated behaviour:** unchanged. `562-test-assets` (with 206 applied on top) passes, and the matrix after 206 equals the matrix before.
3. **Anon on an authenticated-only RLS table:** 0 rows, no error.
4. **Idempotency and rollback:** re-applying is clean, the rollback restores anon EXECUTE, and missing functions are skipped with a NOTICE.
5. **Repo inventory:** the only public/anon policies are onboarding storage (005), `user_avatars_public_read` (112) and the cron probe policies (187). None calls a helper, and every helper-calling policy is `to authenticated` / `service_role`.

**Proposed CLAUDE.md rule** (waiting on Allen; already in `_docs/context/permissions.md`): "Every new SECURITY DEFINER helper must `revoke all on function … from public, anon;` and `grant execute … to authenticated, service_role;` in the migration that creates it (task 564); keep policies that call helpers `to authenticated`."

