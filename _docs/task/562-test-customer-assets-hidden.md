# 562: Hide test (is_test) customers' assets and folders from non-test users

**Created:** 2026-12-05
**Priority:** MEDIUM
**Type:** Security / test-data isolation (migration)
**Status:** QA PASS 2026-12-05; committed to `allen-branch`. Migration 205 is written, not applied; the manual step `supabase/manual/205b_…` is required after it (run as the storage owner). Then run `_docs/task/562-post-apply-check.sql`.
**Source:** 509b PR 2 plan review, question Q3 (developer-1 and manager, 2026-12-05).

## Facts
- Task 476 / migration 181 hides `is_test` customers and projects, and their tasks and tickets, from non-test users with restrictive RLS. 509b PR 2 (migration 203) adds the same for `customer_products`.
- `customer_assets` and `customer_asset_folders` have no customer join in their RLS. Their SELECT policies check visibility (`allowed_roles` / `allowed_user_ids`) only. So files and folders of an `is_test` customer stay visible to non-test staff.
- CLAUDE.md test-data rule: flagged rows are visible only to `profiles.is_test_user` users, admins included in the hiding.

## Change
1. A restrictive SELECT policy on `customer_assets` and `customer_asset_folders` that hides rows whose customer has `is_test = true` from non-test users. Model it on 181's customer policies. Join on the row's customer key; check which column each table uses.
2. A permissive policy so Test Users keep full access on test customers' rows, as in 181.
3. App: check that asset listings, folder trees and the signed-URL / download routes behave correctly for a Test User and a non-test user on a test customer. Check `adminClient` reads too: wrap them with `loadTestScope()` where they serve listings to non-test users.
4. Written, not applied, idempotent, with rollback SQL in the header. Take the next free migration number after 509b PR 2's 203, and after 204.

## Pass criteria
- On a throwaway Postgres: a non-test staff user sees 0 assets and 0 folders of an `is_test` customer, a Test User sees them all, and real customers are unchanged for everyone.
- No route returns a test customer's file to a non-test user, including signed URLs.
- `tsc` and the webpack build pass. Look-only checks in production.

## Implementation (developer-1, 2026-12-05)
**Migration 205** (`supabase/migrations/205_customer_assets_test_data.sql`, verbatim rollback in the header; needs 181, independent of 203):
1. `is_test_customer(text)` recreated with the same body as 203 (the two must stay identical); unknown ids, NULL and non-id paths are false, never an error.
2. `customer_assets` and `customer_asset_folders`, each: restrictive SELECT `_test_hidden`, restrictive INSERT `_test_insert_guard`, permissive ALL `_test_user_all`. Both tables join on `customer_id`. Admins are hidden too. The INSERT guard stops a non-test pm/marketing user blind-inserting into a test customer (203's INSERT policy only needs `manage_assets`).
3. **Not in 205:** the `storage.objects` policy is the manual, fail-loud `supabase/manual/205b_customer_assets_storage_test_hidden.sql` (restrictive SELECT, `to authenticated`, bucket `customer-assets` only; service_role signing unaffected; a path that isn't a customer id stays visible). On hosted Supabase `storage.objects` is owned by `supabase_storage_admin` and the applying role isn't a member, so a migration could only skip it silently. **The manual step is required**: without it a non-test admin/super_admin/pm/developer can still read a test customer's files straight from the bucket. Run it in the SQL editor as the storage owner, or create the policy in Storage → Policies (steps and fallback in its header). `_docs/task/562-post-apply-check.sql` RAISES if the policy, the 6 table policies or the anon revoke are missing.

**App:** `canManageAssets(role, userId, customerId)` in `src/lib/customers/permissions.ts` (asTestRole, then `customers.manage_assets`) replaces the raw-role gate in 10 gated handlers: asset POST / DELETE / PATCH, upload, upload/sign, content, generate-md, folder POST / PATCH / DELETE. `canSeeAsset` is unchanged. Listings, file-url, download-manifest and the other readers read rows with the user's session client and use `adminClient` only to sign or write afterwards, so RLS hides test files with no code change and no `loadTestScope()`. Folder GET already checks the customer is visible before provisioning. Merge loaders get their `db` from `authorizeMerge()` (the session client), so the merge plan only lists visible files; `execute` writes with adminClient after that plan. `api/admin/zoho-import/documents` is an admin tool that is unfiltered by design (documented exception).

**Separate finding (not changed):** the `onboarding-assets` bucket has a public read policy (migration 005).

**Checks:** `562-test-assets.sql-check.sh` (throwaway Postgres 17, real 196 + 204 + 203 then 205; 9 roles × 14 ops): real-customer cells unchanged for every role; every non-test role incl. admin loses all 77 test-customer cells; both Test Users get all 11 without `manage_assets`; blind insert denied; service_role / postgres unfiltered; flag flips followed; unknown / legacy / other-bucket storage paths unchanged; 205 alone leaves the bucket open and the post-apply check fails until 205b; 205b as a non-owner fails loudly and creates nothing; 205 as the table owner (not the storage owner) creates the 6 table policies; idempotent; rollback (205 + 205b headers) restores the exact pre-205 matrix. Rollback order: 205 before 203 (203 drops is_test_customer). Plus `tsc`, the webpack build, 508 / 509a / 509b / 558 checks and the 509a / 509b SQL scripts.

**Not live-tested:** needs 205 applied; nothing ran against production.

## QA (2026-12-05): PASS
- **Matrix** (QA's own harness, real function bodies, real 205 file):
  - real-customer cells unchanged for every role;
  - every non-test role, admins included, denied on all 77 test-customer cells;
  - Test Users get full access without `manage_assets`;
  - blind INSERT denied;
  - an UPDATE that moves a real row into a test customer is rejected;
  - making `is_test_customer` SECURITY INVOKER brings the leak back, which proves DEFINER is needed.
- **First round:** the storage block was written to warn and skip. In production the applying role isn't the `storage.objects` owner, so it would have skipped silently. It was moved to the fail-loud `supabase/manual/205b` script, with a post-apply check that raises.
- **Re-check, all 6 PASS:**
  1. 205 as a non-owner applies the table policies, and the check then fails and points to 205b.
  2. 205b as a non-owner raises and creates nothing.
  3. 205b as the owner creates the policy, re-applies cleanly, and the check passes.
  4. After 205b, a non-test pm can't read a test customer's object; real objects, other buckets, legacy paths and service_role are unaffected.
  5. Both rollbacks are clean, and `is_test_customer` is kept.
  6. The check is read-only apart from its RAISE.
- **Code read:** `canManageAssets()` sits at all 10 gated handlers, with no raw-role gate left; `canSeeAsset` is unchanged; the merge loaders use the session client.

