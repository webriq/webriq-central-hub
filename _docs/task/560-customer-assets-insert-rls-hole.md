# 560: Any signed-in user can insert customer_assets / asset-folder rows for any customer (RLS hole)

**Created:** 2026-12-05
**Priority:** HIGH
**Type:** Security fix (migration)
**Status:** Assigned to developer-2 (2026-12-05; Allen chose to fix it now, separately from 509b). Plan first.
**Source:** developer-1's 509b customers audit, 2026-12-05.

## Facts
- `customer_assets` and `customer_asset_folders` have an INSERT policy `with check (true)`. Any authenticated user, including the `client` role, can insert a row for any customer directly through PostgREST with the anon key.
- The app's real gate is in the API: the asset create/upload/sign/content/generate-md routes allow admin, super_admin, pm and marketing, and write through adminClient.
- UPDATE/DELETE are `allowed_roles`-based (a documented exception) and out of scope.

## Change
- One migration (next free number: confirm. 201 is 509a PR2 and 202/203 are reserved for 509b, so likely **204**). Written, not applied; Allen applies it.
  - Replace both INSERT policies with `coalesce(get_my_role(), '') in ('admin','super_admin','pm','marketing')`, or the CASE pattern.
  - Keep the Test User policies (181) working.
  - Idempotent, in `begin; … commit;`, with rollback SQL in the header.
- Before writing it: check the policies' final state across all migrations, and check whether any code inserts these rows with a **user** client. Report if so.
- A read-only post-apply check SQL for Allen.
- 509b PR 2 later switches this to `my_permission('customers.manage_assets')`.

## Pass criteria
- Throwaway loopback Postgres:
  - client, developer and hr: insert denied;
  - admin, super_admin, pm and marketing: allowed;
  - service_role: allowed;
  - a Test User on a test customer: per 181.
- Applies twice cleanly. Rollback restores the old state.
- tsc passes (no app change expected). No production writes.
