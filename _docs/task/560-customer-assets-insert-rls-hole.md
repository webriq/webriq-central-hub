# 560: Any signed-in user can insert customer_assets / asset-folder rows for any customer (RLS hole)

**Created:** 2026-12-05
**Priority:** HIGH
**Type:** Security fix (migration)
**Status:** QA PASS 2026-12-05. Committed to `allen-branch`. Migration 204 is written, not applied: Allen applies it, then runs `_docs/task/560-post-apply-check.sql`.
**Source:** developer-1's 509b customers audit, 2026-12-05.

## Facts
- `customer_assets` and `customer_asset_folders` have an INSERT policy `with check (true)`. Any authenticated user, including the `client` role, can insert a row for any customer directly through PostgREST with the anon key.
- The app's gate is in the API: the asset create/upload/sign/content/generate-md routes allow admin, super_admin, pm and marketing. **Correction (developer-2):** these routes insert with the **user** client, not adminClient. So does `assets/folders` (POST had no role gate; GET lazily provisions the system folder tree for any viewer). Only `admin/zoho-import/documents` uses adminClient.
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

## Decision (manager, 2026-12-05)
For folders, an allow-list of all staff roles (option B). Limiting folders to the 4 roles would have cost developer/hr the Files tab on unprovisioned trees, and taken away their folder creation. Developer/hr folder inserts through PostgREST remain possible until 509b PR 2 tightens folders with a key. The client hole is closed now.

## Implementation (developer-2, 2026-12-05)
- **`supabase/migrations/204_customer_assets_insert_rls.sql`** (written, not applied; begin/commit, idempotent, rollback SQL in the header):
  - `customer_assets_insert`: admin/super_admin/pm/marketing;
  - `customer_asset_folders_insert`: those four plus developer and hr.
- **`_docs/task/560-post-apply-check.sql`:** read-only; shows each policy's `with_check`.
- **`assets/folders/route.ts`:** `FOLDER_WRITE_ROLES`. POST returns 403 for client/null/unknown. GET provisions only for staff, and a client gets the existing rows or an empty list (no 500).
- **Throwaway Postgres:** before 204, all 20 cases were allowed, client included. After 204:
  - client, null role and no profile are denied on both tables;
  - developer/hr are denied on assets and allowed on folders;
  - the 4 roles and service_role are allowed on both.

  Applying twice is clean, and the rollback restores 20/20 allowed. 181 has no INSERT policy on these tables.
- tsc and the webpack build pass.

## QA (2026-12-05): PASS, safe to apply
- **204, read independently:** null roles are denied, it's idempotent, and the rollback restores 085's `with check (true)`.
- **Matrix on loopback Postgres:**
  - before 204, every case was allowed;
  - after 204, the 4 roles are allowed on both tables, developer/hr only on folders, and client/null/no-profile on neither. service_role is allowed.
  - Applying twice is identical, and the rollback restores 20/20 allowed.
- **`folders/route.ts`:** POST returns 403 for client/null/unknown. GET provisions only for staff, and a client gets visible rows or `[]`.
- **Every insert path** is behind a matching 403 or uses adminClient. None runs as a role 204 blocks.
- **Production (read-only):**
  - both policies are still `with check (true)`, so the hole is live;
  - `customer_assets.uploaded_by` has 0 client rows out of 10,054;
  - folders have no authorship column, so a client insert there can't be ruled out (1,368 folders).
- `560-post-apply-check.sql` is SELECT-only. tsc is clean.
