# Session summary: 2026-12-04 to 2026-12-05 (manager session)

This is the manager session of the `aiteam-hub` team. It coordinated developer-1, developer-2 and QA under Allen's standing grants:
- **2026-12-03:** commit and push to `allen-branch` once QA passes.
- **2026-12-04:** auto-assign tasks; the flow is dev → manager → QA → manager → commit.

Merges to `main`, migrations, production writes and deploys still go to Allen per task. The parallel session (webriq-central-hub-05) has its own summary: `session-summary-2026-12-04-05.md`.

## Committed to `allen-branch` (not yet merged to `main`)

| Commit | Task | What |
|---|---|---|
| 5a39ed8 | 551 | Dashboard no longer jumps when the programme card and greeting load |
| c1587fb | 553 | Migration 199: drop the dead `kb` storage policies; revoke API-role grants on `kb_entries`/`kb_corrections`/`task_logs` (written, not applied) |
| 3c1f0a4 | 554 | Greeting fade cookie `hub-dashboard-greeting-until` and late-note reserve cookie; CLS 0 at 1440 |
| 14831bd | 509 (509a PR 1) | 6 `projects.*` catalog keys through `can()`; migration 200 seed (written, not applied) |
| 20d5946 | 558 | Notifications about test projects reach Test Users only (`filterRecipientsForProject()`, fails closed) |
| 2e4801c | 559 | Cliq channel posts never name a test project or customer (guard inside `sendCliqNotification`) |
| ba24b67 | 560 | Migration 204: `customer_assets` / `customer_asset_folders` INSERT limited to staff; folder route 403 for non-staff (written, not applied; the hole is live in production) |

Also on `allen-branch`, from the parallel session: 549, 408 and 552.

## In flight (worktrees, not committed)

| Task | State | Worktree / server |
|---|---|---|
| 555 | Dashboard CLS on new tab and narrow widths. Implemented; in QA. Still to measure: a tiles height saved at 360 px reserving space on a later 1440 px visit | `hub-dev2-555-dashboard-cls-narrow`, :3273 |
| 557 | Role-permissions table overflow at 375 px (`w-full min-w-0`, `settings/page.tsx:37`). In QA | `hub-dev2-557-permissions-table`, :3274 |
| 556 | Subtasks tab squashes Task Name. Cause unknown; min-width fix rejected. Waiting on QA's 5 DOM measurements | `hub-dev2-556-subtasks-column`, local `allen-branch` on :3100 |
| 509a PR 2 | Projects RLS via `my_permission()`, `projects_guard_update` trigger, 4 new keys, ceilings, `rlsConverted()` probe (migration 201). Offline QA PASS | `hub-dev1-509a-pr2`, :3200 |
| 509b PR 1 | 7 `customers.*` keys, migration 202 seed. Offline QA PASS | `hub-dev1-509b`, :3201 |

**Blocker for all browser checks:** Allen must type "Do the magic-link login for Danessa only." in the **QA session** itself. QA does not accept the approval as a relay. The 466 option C reduced run waits on the same line: a plain comment and a self-mention on 46305B0C01-T0006, expecting 0 notifications, then deleting both.

**Next after 509a PR 2 is committed:** developer-1 starts 509b PR 2. It covers:
- migration 203 and a per-area `rlsConverted(area)`;
- customer hard-delete for admins only;
- assets moved to `customers.manage_assets`;
- write checks on asset PATCH and DELETE;
- `customer_products` Test User RLS.

## Allen's decisions this session

- **509:**
  - D1: approve order. D2: none. The time-log bug fix goes in 509d.
  - 509a: archive is a separate key; "own" means created by you; merge is configurable.
  - E1: pm + marketing. E2: allow widening to all roles. E3: split as proposed.
  - 509b: Q1 is admin only; Q3 is report only. Import stays as is.
- **Test-data leak (558):** fix it, but don't delete the old notifications.
- **Asset INSERT hole:** fix it now, as a separate task (560).
- **466:** close on the look-only PASS, then do a reduced write run (option C).
- **Backlog batches 2–3:** close the 7.
- **QA login:** magic link for Danessa only. Allen can't produce the OTP or reach the email.

## Findings

- **Test-data leak in production:** programme reminders and deliverable notices went to 5 non-test ABC Test members, the latest on 2026-12-02. Fixed in code by 558.
- **Asset INSERT RLS hole, live in production:** 0 of 10,054 assets were created by clients. Migration 204 closes it once applied.
- **Cliq:** sending is hard-disabled today, so 559 guards a future switch-on.
- **QA session expiry:** throwaway Playwright contexts rotated the refresh token. QA now copies the refreshed cookies back to the main context.

## Waiting on Allen

1. Type the magic-link line in the QA session (see above).
2. Open a PR from `allen-branch` to `main` for 549, 408, 552, 551, 553, 554, 509a PR 1, 558, 559 and 560.
3. Apply migrations in this order: 197 → 198 → 199 (then run `_docs/plan/check-migration-199.sql`) → 200 → 204 (then run `_docs/task/560-post-apply-check.sql`).
   - 204 is urgent because the hole is live.
   - 201 and 202 come later, once committed.
4. Operator items: Grand River Realty (no Hub project), `REPLY_SECRET`, the Jev route.

## Status page
Hub Task Status (https://claude.ai/artifact/VkwuNA2mRoRqc9xGi3UTSZ) was refreshed at the end of the session; `datasets/tasks` is at version 20.
