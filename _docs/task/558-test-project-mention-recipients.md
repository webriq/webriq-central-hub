# 558: Mentions on test projects notify non-Test Users (test-data leak)

**Created:** 2026-12-05
**Priority:** HIGH
**Type:** Security / data-isolation fix
**Status:** QA PASS 2026-12-05 (code review plus the fail-open re-check). Committed to `allen-branch`, waiting for the next PR.
**Source:** QA, Testing backlog 466 write-test planning (2026-12-05). Found by reading the code; no write was needed.

## Facts
- `src/lib/comments/notify-mentions.ts`: the recipient pool is `getAssignableMembers()` (all active staff), with no `is_test` / `is_test_user` filter.
- `createNotification` also sends a best-effort push.
- So an @mention on an `is_test` project's task or ticket notifies non-test staff. The notification title and body carry the test task's display ID and title, and the link goes to a page RLS hides from them (404).
- That conflicts with task 476 / migration 181: test data is visible only to `profiles.is_test_user` users.

## Change
- When the task's or ticket's project is `is_test`, keep only `is_test_user` recipients. Use `loadTestScope()` and the helpers in `src/lib/test-data.ts`.
- Cover tasks and tickets, v2 and legacy composers.
- Audit the other notification paths for the same gap and report them: assignment, status change, digests, Cliq DMs, push. Fix them in this task if they share the helper; otherwise list them as follow-ups.

## Pass criteria
- A pure check: on an is_test project the recipients are filtered to Test Users; on a normal project they're unchanged; the actor is still excluded.
- No change for non-test projects (code read plus check).
- tsc and the webpack build pass. No production writes. A live delivery test needs Allen's per-task OK.

## Implementation (developer-1, 2026-12-05)
- **New `src/lib/test-recipients.ts`:** the pure core, with injected lookups. When 181 is applied and a lookup throws, it returns `[]`.
- **`src/lib/test-data.ts`:** new `filterRecipientsForProject()` (adminClient). On test projects it keeps only `is_test_user` recipients.
- **Applied in:**
  - `notify-mentions.ts` (task and ticket mentions, push included);
  - `notifyProjectMembers` (onboarding, programme reminders, deliverables, complete-phase);
  - the members route (added, owner-changed and other-members notices, one batched lookup).
- **Reported, not changed:** `api/plan` (a single explicit reviewer); Cliq DMs (hard-disabled). Legacy comments don't send mention notifications.
- **Check:** `npx tsx _docs/task/558-test-project-recipients.check.ts`.

## QA (2026-12-05): code review PASS
- Every project-scoped `createNotification`/push path is covered and none were missed. Nothing changes on non-test projects. No N+1.
- **Production evidence (read-only):** the leak was real.
  - ABC Test Company Website has 5 non-test members.
  - deliverable_complete (14) and programme_reminder_* notices went to non-test users, the latest on 2026-12-02.
  - Also project_collaborator_added (2) and project_owner_changed (2).
- **Fail-open edges, being fixed:**
  - A: `testFlagsApplied()` treats any error as "unapplied".
  - B: a failed task/ticket lookup in notify-mentions passes the list through unchanged.
- **Follow-up:** Cliq channel broadcasts → 559. Past leaked rows are kept (Allen, 2026-12-05: don't delete).

## Fail-open fixes (developer-1) and QA re-check (2026-12-05): PASS
- **A:** `testFlagsAppliedStrict()` uses `flagsAppliedFromProbe()`. Only 42703, 42P01, PGRST204 and PGRST205 mean "unapplied". Any other error throws, so the filter fails closed (`[]`). `testFlagsApplied()` is unchanged for its other callers.
- **B:** notify-mentions gates on `entityLookupUsable()`. If the task/ticket lookup errors or finds no row, nobody is notified. An entity with project_id null passes unchanged.
- The check covers both directions. A rule line was added to the CLAUDE.md test-data bullet.
