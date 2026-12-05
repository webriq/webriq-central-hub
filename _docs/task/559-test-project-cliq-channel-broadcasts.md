# 559: Cliq channel broadcasts name test projects in real channels (558 follow-up)

**Created:** 2026-12-05
**Priority:** LOW (`sendCliqNotification` is hard-disabled today, so this is a guard for a future switch-on)
**Type:** Data-isolation fix
**Status:** QA PASS 2026-12-05 (code review). Committed to `allen-branch`, waiting for the next PR.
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
- Past leaked notification rows for the 2 test projects: **kept**. Allen decided on 2026-12-05 not to delete them.

## Implementation (developer-2, 2026-12-05)
- **`sendCliqNotification(message, channel, about)`:** after the `CLIQ_NOTIFICATIONS_ENABLED` gate, it returns without posting when `cliqChannelPostAllowed(about)` is false. Callers that pass no ids behave as before.
- **Pure `channelPostAllowed()`** in `src/lib/test-recipients.ts`:
  - blocks an is_test project or customer;
  - resolves an external (Zoho) project id first, and posts if it doesn't resolve;
  - fails closed on lookup errors;
  - posts when 181 is unapplied or no id is given.
- **Shared `projectIsTestStrict`** (`src/lib/test-data.ts`) is used by both 558 and 559. 558's behaviour is unchanged.
- **Call sites:** programme/reminders, programme/phase ×2, complete-phase ×2 and `seed.ts` (`projectId`); dev/assign and classification assign (`externalProjectId`); onboarding, `ai/classify.ts:204` and `execution:344` (`customerId`).
- **Check:** `npx tsx _docs/task/559-channel-guard.check.ts` (15/15).

## QA (2026-12-05): code review PASS
- The logic fails closed, and every named call site passes its id. The 558 check still passes.
- QA found `classify:204` and `execution:344`, which name customers in a real channel. They were folded in before the commit.
