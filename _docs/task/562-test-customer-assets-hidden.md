# 562: Hide test (is_test) customers' assets and folders from non-test users

**Created:** 2026-12-05
**Priority:** MEDIUM
**Type:** Security / test-data isolation (migration)
**Status:** Implemented by developer-1 (2026-12-05, worktree `hub-dev1-562`, migration 205 written, not applied); in QA after 509b PR 2. Plan decisions (manager, 2026-12-05): add the restrictive `storage.objects` SELECT for the `customer-assets` bucket, `asTestRole` on the asset and folder write gates, and a restrictive INSERT guard. Separate finding: the `onboarding-assets` bucket is publicly readable (migration 005); not changed.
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
