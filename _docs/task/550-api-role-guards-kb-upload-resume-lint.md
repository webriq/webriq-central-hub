# 550: Role guards on KB upload, orchestrate resume and KB lint

**Created:** 2026-12-04
**Priority:** HIGH (security: any signed-in client can call these)
**Type:** Bug fix (security)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` as 48e9e03 (fast-forward on top of b28e1dd) and pushed, 2026-12-04. Merged to `main` in PR #4 (1a9a8e4), 2026-12-04. Worktree removed.
**Source:** sibling-route check in 548 (`_docs/task/548-api-role-guards-revert-reclassify-kb.md`, Implementation). **Depends on 548** for `src/lib/auth/require-staff-api.ts` (`requireStaffApi()`): branch from `allen-branch` after 548 is committed there.

## Implementation (2026-12-04)
- **`api/kb/upload`** and **`api/orchestrate/resume`:** the signed-in check is replaced by `requireStaffApi()` (admin/super_admin/pm), before `formData()` / body parsing and any `adminClient` call. `user` wasn't used later in either route; the `createClient` import was removed.
- **`orchestrate/resume` was worse than this doc first said:** after the guard it runs `buildContextChain` and `executeSanityPlan` (an LLM call through `getModel('execution')` and Sanity mutations) before the `task_logs` update. Developer-1 confirmed this, read-only.
- **`api/kb/lint`:** the `===` compare and the any-session fallback are replaced by `authorizeCronOrStaff(req)` from `stackshift-support/cron-auth.ts` (timing-safe secret, staff-only session).
  - pg_cron `weekly-wiki-lint` (`078_cron_jobs_vault_rename.sql:61-90`) sends `x-cron-secret` from Vault `cron_secret_key`, so it keeps working as long as that matches the deployed `CRONJOB_SECRET_KEY` (unchanged requirement).
- **Callers:** no live UI calls any of the three. The only caller is the unrouted `_hub_(OLD)/kb/page.tsx:64`.
- 3 files, +10/−31. `npx tsc --noEmit` and `pnpm build` (webpack, `public/sw.js` generated) pass.

## QA (2026-12-04): PASS
- **Signed out**, dev server :3150 from the 550 worktree (PID and cwd checked): `kb/upload`, `orchestrate/resume`, `kb/lint` with no secret, and `kb/lint` with a wrong `x-cron-secret` all returned **401**.
- **Client:** Allen OK'd the write plan for 550 (2026-12-04). I created a temp user `qa550-client-…@example.invalid` with `admin.createUser` (profile role `client`) and signed it in with `generateLink` + `verifyOtp` (no email). All three routes returned **403** `{"error":"Forbidden"}`.
- **Staff**, Super Admin Test User `a2a74a9d…`, past the guard with no side effects: `kb/upload` with no file returned 400 "No file provided"; `resume` with `{}` returned 400 "Invalid request body".
  - `kb/lint` was **not** called as staff or with the real secret, because that runs an LLM lint. That path is the shared, already-live `authorizeCronOrStaff()`.
- **Cleanup:** the temp user was deleted and its profile is gone. No other writes.

---

## Problem
`/api/*` has no role gate in `src/proxy.ts:65`, and every signup is `role='client'`. These routes check only that a user is signed in (or, for lint, also accept a cron secret), then use `adminClient`:

1. **`src/app/api/kb/upload/route.ts:23`** (POST): any signed-in user can upload a file (≤ 25 MB, KB MIME list) into `kb/customers/{any customerId}/` or `kb/global/` (`:41-46`).
   - KB content feeds LLM context (`kb/lint`, context chain), so this is also a prompt-injection path into staff-facing AI output.
2. **`src/app/api/orchestrate/resume/route.ts:25`** (POST): any signed-in user can resume a lane-3 task by `task_id`.
   - It reads `task_logs`, `projects` and `classification_records` (`:42,66,80`) and updates `task_logs.result` (`:119`).
   - Check whether anything else downstream runs (LLM call, execution) and list it.
3. **`src/app/api/kb/lint/route.ts:9-20`**: the cron secret is compared with a plain `===` (`:12`), which is not timing-safe. When the secret doesn't match, it accepts **any** session, so a client can trigger an LLM lint run.

## Fix
- `kb/upload` and `orchestrate/resume`: replace the signed-in check with `const auth = await requireStaffApi(); if ("denied" in auth) return auth.denied;` before any body parsing or `adminClient` call. If either handler uses `user` later (uploader id, actor), use `auth.userId`.
- `kb/lint`: use `authorizeCronOrStaff(req)` from `src/lib/stackshift-support/cron-auth.ts`. It does a timing-safe secret compare and limits the session fallback to staff only. Keep the pg_cron caller working: confirm the job sends `x-cron-secret` (look in `supabase/migrations` for the cron schedule; the URL and secret come from Vault). Report before changing anything if the job doesn't send it.
- Find the UI callers of all three (grep `api/kb/upload`, `orchestrate/resume`, `kb/lint`) and confirm each one is reached only from staff pages. Report any caller a `developer` or `hr` user needs. Staff here means `admin`/`super_admin`/`pm`; don't widen it without Allen's OK.
- No migration. Leave `_hub_(OLD)/` alone. Don't refactor the other `STAFF_ROLES` copies.

## Pass criteria
- Signed out: 401 on all three. A `client` session: 403 on all three, with no upload, no `task_logs` update and no LLM call.
- `kb/lint` with the correct `x-cron-secret` and no session runs as before. A wrong secret with no session gets 401.
- Staff (`pm`/`admin`/`super_admin`) behave as before from the live UI callers.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass.

## Verification notes
- 401 probes are safe: the guard runs before any read or write.
- **Production rules:** a real upload, resume or lint run writes to storage or DB, or costs LLM money. Verify the success paths by reading the code. Any write needs Allen's explicit OK **for 550**; an earlier task's OK never carries over.
- The 403 path needs a `client`-role session. If no client test account exists, report that and propose one, the same as 548's QA.

## Process
1. Create a worktree under `/Volumes/SSD_256/projects/worktrees/` from `allen-branch` (after 548 is committed there). Symlink `.env.local`. Never work on `main`.
2. Report the plan: file:line for each route, its callers, and the lint cron caller. Wait for go-ahead.
3. Implement, then run tsc and the build.
4. Report: worktree, branch, `git diff --stat`, what was checked. No push or PR.
