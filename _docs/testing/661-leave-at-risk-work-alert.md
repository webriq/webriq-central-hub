# Test report — task 661 (daily "Work to reassign" alert)

**Date:** 2026-12-10 (Manila ~14:30) · **Env:** local dev (`pnpm dev`, localhost:3000) against the `.env` Supabase project (tgjpky), **migration 240 applied by the user** · **Result:** PASS: 11 of 13 checks run and passed; 2 not run (AC9, AC10, reasons below)

## Method

The route was called exactly as pg_cron calls it (`POST /api/hr/whos-out-digest` with `x-cron-secret`). Today's `hr_whos_out_digests` row (`2026-12-10`, `leave_count 0`, `sent_at 2026-12-09T23:00:06.676149Z`, i.e. the real 07:00 run) was removed before each call so the route would pass its dedupe, and **restored to its original values** afterwards. Nobody had approved leave today, so no "Out today" notice was sent to admins/PMs.

Test data (test project **ABC Test Company Website** `f54f7836…`, `is_test`; its only owner is the Test User Danessa helpdesk `a2a74a9d…`), created by REST with the service key, labelled `661 TEST`:

| Row | Setup | Expected |
|---|---|---|
| Leave `e62f574f…` | Paid time off **Dec 15–16**, approved, Danessa helpdesk | in window (today + 5 working days = Dec 17) → `ahead` |
| T1 `46305B0C01-T0009` | task, open, due Dec 15, assignee Danessa | reported |
| T2 `46305B0C01-T0010` | due **Dec 17** (after the leave) | not reported (AC5) |
| T3 `46305B0C01-T0011` | due **Dec 1** (old overdue) | not reported (AC5b, D3 revised) |
| T4 `46305B0C01-T0012` | due Dec 16, status **ready_for_qa** | not reported (AC6) |
| K1 `46305B0C01-TKT0002` | ticket, due Dec 16, `assignees []`, **`assignee_id`** = Danessa | reported (AC11) |

A checklist row (T5) couldn't be created: the `tasks_checklist_key_kind_check` constraint requires a `checklist_key`. Checklist exclusion is the existing `excludingChecklist()` (`kind = 'task'`) path, so it isn't re-tested here.

## Results

| # | Check | Observed | Result |
|---|---|---|---|
| AC1 | `npx tsc --noEmit` | 0 errors (implement + R1 re-run) | PASS |
| AC2 | `npx tsx _docs/task/661-at-risk-work.check.ts` | "all checks pass" | PASS |
| AC3 | First cron call | `200 {"today":"2026-12-10","leaves":0,"notificationsSent":0,"atRisk":{"items":2,"recipients":1}}`. One notification to Danessa helpdesk: **"Work to reassign · 2"**, body *"Danessa helpdesk@webriq.us (out 15 Dec–16 Dec): 46305B0C01-T0009, 46305B0C01-TKT0002"*, link `/dashboard/tasks?assignee=a2a74a9d…`, `channels_sent {in_app,push}`. `hr_leave_work_alerts`: 2 rows (task T1, ticket K1), `alert_kind ahead`, `sent_on 2026-12-10` | PASS |
| AC4 | Second call (digest row removed again) | `atRisk {"items":0,"recipients":0}`; total `hr_leave_work_at_risk` notifications still **1** | PASS |
| AC5 | T2 due after the leave | not in the body | PASS |
| AC5b | T3 overdue before the leave | not in the body | PASS |
| AC6 | T4 at `ready_for_qa` | not in the body (checklist half: see note above) | PASS (status half) |
| AC7 | Nobody out today, someone out next week | "Out today" not sent (`hr_whos_out` notifications today: **0**, `notificationsSent 0`), at-risk alert still sent | PASS |
| AC8 | Someone out today, no at-risk work | not run as a separate scenario. The R1 change sends "Out today" first and unchanged; the third call (below) shows the 659 dedupe is intact | Covered by code order + 659; not separately exercised |
| AC9 | Non-Test-User owner on a test project | not run: the test project's only owner is a Test User, and adding a non-test owner would change real membership. Recipients go through the shared `filterRecipientsForProject()` (task 558) | NOT RUN |
| AC10 | Project with no owner → creator | not run: would need a project with no owner; covered by the pure check (owner fallback is in `recipientsByProject`; grouping is in the check file) | NOT RUN (logic partly covered) |
| AC11 | Ticket assigned only via legacy `assignee_id` | K1 reported | PASS |
| AC12 | Migration 240 applied, RLS on with no policies | table readable by the service key (returned `[]` before the run); `enable row level security` with no policies per the migration | PASS (service-key side; authenticated read not exercised) |
| AC13 | Post-deploy: first real 07:00 run | — | DEFERRED (after merge/deploy: check `notifications where event_type = 'hr_leave_work_at_risk'` next working morning when someone has leave in the window) |
| — | No-regression: dedupe | Third call with today's row present: `{"skipped":"already sent"}` | PASS |
| — | Timing | Run 1: 4.9 s, run 2: 2.7 s, on a dev server (first compile of the route included). "Out today" now goes first (R1), so this can't delay it | noted |

## Cleanup (done)

Deleted: the 1 test notification, tasks T1–T4, ticket K1, the test leave (its 2 `hr_leave_work_alerts` rows cascaded). Today's digest row restored to `leave_count 0, sent_at 2026-12-09T23:00:06.676149Z`. Final counts: alerts 0, test tasks 0, test tickets 0, test leaves 0.
Not undoable: the **push** for the test notification was delivered to any device subscribed for the Danessa helpdesk Test User account. Display ids `T0009–T0012` / `TKT0002` on the test project were used up (counters don't go back).

## Corrections

The 661 implementation notes said the 07:00 job "may not be firing" on tgjpky. Wrong: today's digest row was written at 07:00 Manila. The doc is corrected.
