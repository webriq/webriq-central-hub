# 548: Role guards on execution revert, reclassify and KB list routes

**Created:** 2026-12-04
**Priority:** HIGH (security: any signed-in client can call these)
**Type:** Bug fix (security)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` as b28e1dd (a cherry-pick of d2a4500 on top of 3fda584) and pushed 2026-12-04 (Allen asked). Merged to `main` in PR #3 (bbba2f3), 2026-12-04.

## QA (2026-12-04): PASS
- **Signed out:** 401 `{"error":"Unauthorized"}` on all three routes (curl, dev server :3150 from this worktree; PID and cwd checked).
- **Client:** Allen OK'd a temporary account for 548 (2026-12-04). There were no `client`-role profiles in production, so I created a temp user with `admin.createUser` (`qa548-client-…@example.invalid`, profile role `client` from `handle_new_user`) and got its session through `generateLink` + `verifyOtp` (no email sent). Revert, reclassify and KB list all returned **403** `{"error":"Forbidden"}`. Fake ids only.
- **Staff:** the Super Admin Test User `a2a74a9d…` got past the guard. Revert on the zero UUID returned 404 "Execution record not found". Reclassify on the zero UUID returned 500 "Failed to update classification". That is the existing `.single()` behaviour on a missing row, not a regression, and 0 rows changed. KB list returned 200 `{"files":[]}`.
- **Cleanup:** the temp user was deleted with `admin.deleteUser`, and its profile row is gone (`on delete cascade`). No other writes. The script is in the session scratchpad (`qa548/qa.mjs`).
- **Gates:** `npx tsc --noEmit` passes on `allen-branch` after the cherry-pick; `pnpm build` (webpack) passes on the 548 branch.
- **Not checked in a browser:** clicking Revert on `/orchestration` and reclassifying from the PM tasks tab. The shared Playwright profile was in use. The API pass-through above covers the same code path.

## Implementation (2026-12-04)
- **New `src/lib/auth/require-staff-api.ts`:** `requireStaffApi()` returns `{ denied }` (401 when signed out, 403 when the role isn't allowed) or `{ userId, role }`. It reads `profiles.role` through `adminClient`, the same read as `classification/[id]/assign` and `cron-auth.ts`. `API_STAFF_ROLES = admin, super_admin, pm`.
- **`api/execution/[id]/revert`, `api/classification/[id]` (PATCH) and `api/kb/[customerId]`:** the "signed in" check is replaced by `requireStaffApi()`, before any `adminClient` call. Reclassify now uses `auth.userId` for `reviewed_by`. Nothing else in the handlers changed.
- **Checks:** `npx tsc --noEmit` passes. `pnpm build` (webpack) passes and `public/sw.js` is generated. Runtime 401/403 probes have not been run yet; they are left for QA.
- **Sibling routes, reported only (not changed):**
  - `classification/[id]/assign`: already guarded. It checks for `pm/admin/super_admin` at `:18-25`.
  - **`kb/upload` (`:23`), same gap:** any signed-in user can upload into any `customers/{id}/` or `global/` KB folder through `adminClient` (`:46`). KB content feeds LLM context, so this is also a prompt-injection path.
  - **`orchestrate/resume` (`:25`), same gap:** any signed-in user can resume a lane-3 task. It reads `task_logs`/`projects`/`classification_records` and updates `task_logs` (`:119`) through `adminClient`.
  - **`kb/lint`, cron-class gap:** a plain `===` secret compare (`:12`), and the session fallback accepts any role, so any user can trigger an LLM lint run.
  - **`dev/ask` and `dev/assign`: low risk.** They act only as the caller, through their own Zoho `external_id`. A client has none, so the route returns 400.
  - Suggested follow-up task: apply `requireStaffApi()` to `kb/upload` and `orchestrate/resume`, and `authorizeCronOrStaff()` to `kb/lint`.
- **`api/kb/[customerId]`** has no live caller; only `_hub_(OLD)/kb/page.tsx` uses it. It can be removed later.

---

## Problem
`src/proxy.ts:65` lists `/api/` in `nonHubPrefixes`, so API routes get no role gate from the proxy. Every signup gets `role='client'` (`handle_new_user()`). Each of these routes only checks that **a user exists**, then reads or writes with `adminClient`:

1. **`src/app/api/execution/[id]/revert/route.ts:12-19`** (POST): any signed-in user can revert any COMPLETED/PARTIAL_EXECUTION record, which closes the GitHub PR / deletes the branch or reverts Sanity documents.
   - Only caller: `src/app/(hub)/orchestration/_content.tsx:501`. `/orchestration` is `pm`/`admin` only (`src/lib/auth/role-access.ts:7`).
2. **`src/app/api/classification/[id]/route.ts:22-26`** (PATCH): any signed-in user can change `task_type`, `priority` and `llm_eligible` on any `classification_records` row, including switching it to `YES` for LLM execution.
   - Caller: `src/components/hub/pm-tabs/tasks-tab.tsx:149` (PM tabs).
3. **`src/app/api/kb/[customerId]/route.ts:9-15`** (GET): any signed-in user can list any customer's files in the `kb` storage bucket (`customers/{customerId}/…`), which leaks cross-customer data.
   - The only callers are in the dead `src/app/_hub_(OLD)/kb/page.tsx:49,66`. No live UI uses it.

## Fix
- Add one small server helper, e.g. `src/lib/auth/require-staff-api.ts`. It returns either `{ user, role }` or a `NextResponse`: 401 when signed out, 403 when the role isn't allowed. It reads `profiles.role` for the session user, following the pattern in `src/lib/stackshift-support/cron-auth.ts:18-29`.
- Allowed roles: `admin`, `super_admin`, `pm`, the same list as `cron-auth.ts:9` and `inbox-staff-gate.ts:7`. This matches the pages that call the routes (`/orchestration`, PM tabs). If `developer` turns out to need reclassify, report it before widening the list.
- Use it in the three routes above, before any `adminClient` call. Leave the rest of each handler unchanged.
- **KB list (`api/kb/[customerId]`):** staff-gate it like the others. Don't delete it in this task. Report that it has no live caller so the route can be removed later.
- **Check the sibling routes and report, without changing them unless they have the same gap:** `api/classification/[id]/assign`, `api/kb/upload`, `api/kb/lint`. QA also flagged `api/dev/ask`, `api/dev/assign` and `api/orchestrate/resume` as possibly unguarded (unverified). Give file:line and what each checks. If any of them has the same gap, report before fixing, since it may become a follow-up task.
- Not a `can()` / catalog action: these are pipeline staff routes, not catalog tiers. Keep the check hard-coded, the same as `cron-auth.ts`. Don't refactor the other copies of `STAFF_ROLES` (out of scope).
- No migration. Leave `_hub_(OLD)/` and `projects-old/` alone.

## Pass criteria
- Signed out: 401 on all three. `client` role: 403 on all three, with no side effect: no revert, no row update, no file list.
- `pm`, `admin` and `super_admin`: behaviour unchanged (revert works from `/orchestration`, reclassify works from the PM tasks tab, KB list returns files).
- Test Users (`is_test_user`) with a staff role behave like their role. No `asTestRole()` is needed, because these routes aren't test-data scoped.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass. No console errors on `/orchestration`.

## Verification notes
- The 403 path can be checked against any id. The guard runs before the lookup, so a client-role call never touches data.
- The success path for revert has real side effects (GitHub PR close, Sanity revert). **Don't run a real revert.** Verify by reading the code, or against a local/test record only. **No production writes** without Allen's explicit OK for 548, relayed by the manager. An earlier task's OK does not carry over.
- Reclassify writes a row. Only on ABC Test Company data, and only with Allen's OK. Otherwise verify by reading the code plus a 403 probe.

## Process
1. Create the worktree from `allen-branch`. Symlink `.env.local`, never copy it. Report the plan (file:line, helper shape, sibling-route findings). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, a dev server if needed, PID to the manager.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.
