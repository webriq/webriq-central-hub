# 559: Cliq channel broadcasts name test projects in real channels (558 follow-up)

**Created:** 2026-12-05
**Priority:** LOW (`sendCliqNotification` is hard-disabled today, so this is a guard for a future switch-on)
**Type:** Data-isolation fix
**Status:** Assigned to developer-2 (2026-12-05, standing auto-assign). The plan is approved: guard inside `sendCliqNotification` with optional project/customer ids, reusing 558's lookup after 558 is committed. It includes `seed.ts:392`; dev/assign and classification assign resolve the project by `external_project_id`.
**Source:** QA review of 558 (2026-12-05).

## Facts
- 558 filters in-app notifications and push for test (`is_test`) projects. Cliq **channel** broadcasts are a separate path and still fire for test projects, naming them in real channels:
  - `programme/reminders`:40
  - `programme/phase`:161 and :222
  - `complete-phase`:156 and :166
  - the onboarding route:84
- Also check `dev/assign` and classification assign. They aren't keyed on is_test.
- `sendCliqNotification` (DMs) is hard-disabled (`CLIQ_NOTIFICATIONS_ENABLED = false`), so it's not reachable today. It needs the same guard if it's ever enabled.

## Change
- Skip Cliq channel posts (or send them to a test channel, if one exists) when the project is `is_test`. Reuse the 558 helpers in `src/lib/test-data.ts`. Fail closed when the lookup errors.

## Pass criteria
- A pure check: test project → no channel post; real project → unchanged.
- tsc and the webpack build pass. No production writes or real Cliq posts during testing.

## Operator item (Allen)
- Optional: delete the past leaked notification rows for the 2 test projects (deliverable_complete 14, programme_reminder_* many, project_collaborator_added 2, project_owner_changed 2). This is a production write and needs Allen's OK.
