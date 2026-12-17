# 661 — Daily alert: open work assigned to people on leave

**Type:** feature · **Priority:** HIGH · **Migration:** `240_hr_leave_work_alerts.sql` (written, not applied) · **Date:** 2026-12-10

> **Renumbered 2026-12-17:** the migration is now `258_hr_leave_work_alerts.sql` (rollback `supabase/rollbacks/258_hr_leave_work_alerts_down.sql`). It shared 240 with `240_escalation_email_recipients.sql`, which stopped `supabase db push`. "Migration 240" below means this file.
**Recommended Tier:** balanced
**Status:** Planned — awaiting review

## Overview

The 07:00 "Out today" notice (task 659) says **who** is out, not **which work** is affected. This task extends the same 07:00 cron run: for each approved leave from today through the next 5 working days, find that person's open tasks/tickets due during the leave (or already overdue), and send each project owner **one summary notification** so they can reassign in time. Task 660's on-leave confirm dialog then stops them reassigning to someone else who's out.

No AI: this is a deterministic query.

## Decisions (asked via AskUserQuestion, 2026-12-10)

| # | Decision | Status |
|---|---|---|
| D1 | Window: approved leaves overlapping **today → 5 working days ahead** (weekends + `hr_holidays` skipped). | RESOLVED |
| D2 | Recipients: **project owners** (`project_members.is_owner = true`); a project with no owner falls back to `projects.created_by`. **One summary notification per recipient per run**, not one per item. | RESOLVED |
| D3 | ~~Affected item: open task/ticket assigned to the person with `due_date <= leave.end_date` (due during the leave, or already overdue).~~ **Revised 2026-12-10 (AskUserQuestion, after the dry run below):** open task/ticket assigned to the person and **due between the leave's first and last day**. Older overdue backlog is not reported. **No due date → skipped.** | RESOLVED |

Assumptions (small; reverse in one place):
- A-1 **Repeat rule:** each (leave, item) pair is reported at most twice: once as `ahead` (first run the leave enters the window) and once as `day_of` (first working day of the leave). Leaves approved late inside the window are picked up on the next run. Stored in `hr_leave_work_alerts` (unique).
- A-2 **"Open"** = status not in `RISK_CLEARED_STATUSES` (`src/lib/list-filters/params.ts`: ready_for_qa, testing_completed, for_client_approval, ready_to_merge, post_live_qa, closed, done, cancelled), compared lower-case. Work at QA or later isn't the assignee's to move.
- A-3 Tasks go through `excludingChecklist()` (checklist rows are never tasks).
- A-4 A recipient who is **also the person on leave** is still notified (they may reassign before leaving); the actor-exclusion rule doesn't apply (no actor, it's a cron).
- A-5 Test projects (`projects.is_test`): recipients go through `filterRecipientsForProject()` (CLAUDE.md, task 558), so only Test Users hear about them. Fails closed.
- A-6 Runs only on working days, like the digest (A-1 in 659), so the "5 working days" window is counted from a working day.

## Out of scope / must not change

- The existing "Out today · N" notice (659): wording, recipients, dedupe row and "Also out today" stay exactly as they are.
- No auto-reassignment, no suggestion of a replacement assignee.
- No Cliq / email channel (task 460 owns Cliq DMs).
- No new cron job: the same `hr-whos-out-digest` job (migration 236) drives it.

## Proposed file changes

| File | Change |
|---|---|
| `supabase/migrations/240_hr_leave_work_alerts.sql` (new) + `supabase/rollbacks/240_hr_leave_work_alerts_down.sql` | `public.hr_leave_work_alerts` (`leave_request_id uuid → hr_leave_requests on delete cascade`, `item_kind text check in ('task','ticket')`, `item_id uuid`, `alert_kind text check in ('ahead','day_of')`, `sent_on date not null`, `primary key (leave_request_id, item_kind, item_id, alert_kind)`). RLS on, **no policies** (service role only, like `hr_whos_out_digests`). |
| `src/lib/hr/dates.ts` | `addWorkingDays(ymd, n, holidays)` (pure) |
| `src/lib/hr/at-risk-work.ts` (new) | pure `groupAtRisk()` + loader `loadAtRiskWork(today, db)` |
| `_docs/task/661-at-risk-work.check.ts` (new) | assert-based check for the pure parts (`npx tsx`) |
| `src/lib/hr/notify.ts` | `notifyAtRiskWork(groups)` |
| `src/app/api/hr/whos-out-digest/route.ts` | call the at-risk step **before** the "nobody out today → return" early exit; add `atRisk` counts to the JSON response |

## Code context

- `src/app/api/hr/whos-out-digest/route.ts` (task 659): cron auth (`x-cron-secret` or HR manager), weekend + holiday skip, inserts the `hr_whos_out_digests` row first (unique = already ran today), then **returns early when nobody is out today** (`if (!leaves.length) return …`). The at-risk step must run before that return, because people out *later this week* still matter when nobody is out today. Don't move the dedupe insert: a re-run after the dupe check stops before the at-risk step too, so the at-risk step needs no separate "ran today" guard beyond `hr_leave_work_alerts`.
- `loadCalendarLeaves(from, to, db)` (`src/lib/hr/queries-requests.ts:78`): approved leaves overlapping a range, paginated with `fetchAll`. After task 660 it carries `profile_id`; **if 660 hasn't landed, add `profile_id` here** (same one-line select change: `employees:hr_employees(full_name, profile_id)`).
- `tasks`: `project_id`, `status`, `assignees uuid[]`, `due_date`, `kind`. `tickets`: `project_id`, `status`, `assignees uuid[]`, legacy scalar `assignee_id`, `due_date`. Mirror `assigneeOrFilter()` (`src/lib/list-filters/params.ts:145`): tickets match `assignees` **or** (empty `assignees` and `assignee_id = X`).
- `project_members` (`project_id`, `user_id`, `is_owner`); `projects.created_by`, `projects.name`, `projects.is_test`.
- `createNotification(profileId, { type, title, body, url })` (`src/lib/notifications/index.ts:16`) writes the in-app row and sends push. `fanOut()` in `notify.ts` chunks 25 at a time.
- `filterRecipientsForProject(userIds, projectId)` (`src/lib/test-data.ts:149`).
- Display ids: `tasks.display_id` / `tickets.display_id` (display only).
- Pagination: any select that could pass 1000 rows loops with `.range()` (CLAUDE.md). Assignee-filtered open items per person are small, but use `fetchAll` anyway for the task/ticket queries.

## Implementation steps

1. Migration 240 + rollback (above). Guard with `create table if not exists`.
2. `addWorkingDays(ymd, n, holidays)`: step day by day, counting only non-weekend, non-holiday days.
3. `loadAtRiskWork(today, db)`:
   - `windowEnd = addWorkingDays(today, 5, holidays)`; `leaves = loadCalendarLeaves(today, windowEnd, db)`, keep those with `profile_id`.
   - For each leave: open tasks (`excludingChecklist`, assigned to `profile_id`, `due_date <= leave.end_date`, status not cleared) and open tickets (same, with the scalar fallback). Batch: one task query and one ticket query with `assignees.ov.{all profile ids}`, then match in memory.
   - `alertKind = leave.start_date <= today ? 'day_of' : 'ahead'`.
   - Drop pairs already in `hr_leave_work_alerts` with the same `alert_kind`.
4. Pure `groupAtRisk(items, ownersByProject, creatorByProject)` → `Map<recipientId, { person, leaveRange, items[] }[]>`. Owners from `project_members.is_owner`, else `created_by`, else dropped (logged).
5. Per project, filter recipients through `filterRecipientsForProject()` before grouping.
6. `notifyAtRiskWork`: one notification per recipient:
   - `type: "hr_leave_work_at_risk"`, title `"Work to reassign · N"` (N = items),
   - body: `"Ana (out Dec 22–24): TSK-101, TSK-118, TKT-40 · Ben (out today): TSK-7"`, max 6 ids per person, `+N more`,
   - `url`: `V2_ROUTES.DASHBOARD_TASKS + "?assignee=<id of the first person>"` when that person has tasks, else `V2_ROUTES.DESK_TICKETS + "?assignee=<id>"`.
7. Insert the `hr_leave_work_alerts` rows **after** the notification for that recipient group succeeds (a failed send is retried on the next run). Insert with `onConflict ignore`.
8. Route: run steps 3–7 after the holiday/weekend skip and the dedupe insert, before the "nobody out today" return; wrap it in try/catch so a failure never blocks the "Out today" notice (log `[hr] at-risk work failed`). Response gains `atRisk: { items, recipients }`.
9. `_docs/task/661-at-risk-work.check.ts`: `addWorkingDays` across a weekend + a holiday; `groupAtRisk` owner fallback; one summary per recipient; `alertKind` boundary (`start_date == today` → `day_of`).

## Acceptance criteria

| # | Check | Expected | When |
|---|---|---|---|
| AC1 | `npx tsc --noEmit` | 0 errors | pre-merge |
| AC2 | `npx tsx _docs/task/661-at-risk-work.check.ts` | all asserts pass | pre-merge |
| AC3 | Test user X: approved leave starting in 3 working days; open task on a test project (owner = test-user PM P), due inside the leave. `curl -X POST <base>/api/hr/whos-out-digest -H "x-cron-secret: …"` after deleting today's `hr_whos_out_digests` row | P gets one "Work to reassign · 1" notification naming the task; one `hr_leave_work_alerts` row (`ahead`) | pre-merge (local/staging) |
| AC4 | Re-run AC3 (delete digest row again) | No second notification; response `atRisk.items = 0` | pre-merge |
| AC5 | Same task, due date **after** the leave ends | Not reported | pre-merge |
| AC5b | Same task, due date **before** the leave starts (overdue backlog) | Not reported (D3 revised) | pre-merge |
| AC6 | Task status `ready_for_qa`, or a checklist row | Not reported | pre-merge |
| AC7 | Nobody out today, X out next week | "Out today" not sent (no-regression), at-risk alert still sent | pre-merge |
| AC8 | Someone out today, no at-risk work | "Out today · N" sent exactly as before (**no-regression**); no at-risk notification | pre-merge |
| AC9 | Non-Test-User owner on a test project | Receives nothing about it (A-5) | pre-merge |
| AC10 | Project with no owner | `created_by` receives it | pre-merge |
| AC11 | Ticket with empty `assignees` and `assignee_id = X` | Reported | pre-merge |
| AC12 | Migration 240 applied; `select * from hr_leave_work_alerts` as an authenticated user | 0 rows / permission denied (no policies) | post-deploy |
| AC13 | First real 07:00 run after deploy: `select atRisk…` from the cron response in `net._http_response`, or check `notifications where event_type = 'hr_leave_work_at_risk'` | rows present when expected, no errors in logs | post-deploy |

## Verification

`npx tsc --noEmit`; `npx tsx _docs/task/661-at-risk-work.check.ts`; manual cron calls with test data (Test Users / test project only), cleaning up the test leave, the digest row and alert rows afterwards.

## Coordination

- **659 (In Progress)** — same route (`whos-out-digest/route.ts`) and `src/lib/hr/notify.ts`. **Land after 659.**
- **660 (Planned)** — both add `profile_id` to `CalendarLeave` / `loadCalendarLeaves`. Whichever lands second drops its copy of that change. Preferred order: 659 → 660 → 661.
- **662 (Planned)** — adds per-type push mutes in `createNotification`; `hr_leave_work_at_risk` must be listed in its type catalog. No file overlap besides that list.

## Open Decisions

None (D1–D3 resolved 2026-12-10).

## Operator Steps

1. Apply `supabase/migrations/240_hr_leave_work_alerts.sql` (SQL editor or `supabase db push`). Migration numbering: if `main` has taken 240 by merge time, renumber.
2. Nothing else: the existing `hr-whos-out-digest` pg_cron job (migration 236) and Vault secrets drive it. Confirm that job exists (`select * from cron.job where jobname = 'hr-whos-out-digest'`).
3. Deployables: the Next.js app only (the route + `src/lib/hr/*`; found by `grep -rn "lib/hr/notify\|whos-out-digest" src supabase`, which shows no other importer outside the app).

## Implementation Notes

### What Changed
- Migration 240 + rollback: `hr_leave_work_alerts` (service role only), which (leave, item, ahead|day_of) pairs were reported.
- `addWorkingDays()` (`src/lib/hr/dates.ts`).
- Pure rules in `src/lib/hr/at-risk-work.ts`: `isOpenStatus`, `alertKindFor`, `hitsFor` (D3 revised), `withoutSent`, `groupByRecipient`, `summaryBody`.
- I/O in `src/lib/hr/at-risk-work-run.ts`: `loadAtRiskWork(today)` (read-only) + `runAtRiskWork(today)`: one notification per recipient (`type: "hr_leave_work_at_risk"`, title `Work to reassign · N`, body `"Ana (out 15 Dec–16 Dec): TSK-1, TSK-7"`, link to `/dashboard/tasks?assignee=…` or `/desk/tickets?assignee=…`), then marks the reported pairs.
- `POST /api/hr/whos-out-digest` runs it after the weekend/holiday/dedupe checks and **before** the "nobody out today" return. Wrapped in `.catch`, so the "Out today" notice always goes out; the response gains `atRisk: { items, recipients }` (+ `error: true` on failure).

### Files Changed
- `supabase/migrations/240_hr_leave_work_alerts.sql`, `supabase/rollbacks/240_hr_leave_work_alerts_down.sql` (new)
- `src/types/database.ts`: `hr_leave_work_alerts`
- `src/lib/hr/dates.ts`: `addWorkingDays`
- `src/lib/hr/at-risk-work.ts` (new, pure), `src/lib/hr/at-risk-work-run.ts` (new, I/O)
- `src/app/api/hr/whos-out-digest/route.ts`: the call + `atRisk` in the response
- `_docs/task/661-at-risk-work.check.ts` (new)

### Deviations From Plan
- **D3 revised with the user** (see Decisions): the dry run showed most open assigned work is old overdue backlog (5 sampled people: 591 / 85 / 45 / 3 / 0 tasks overdue > 30 days; 1 task due in the next 5 working days), so "or already overdue" would have produced 600-item alerts.
- The pure logic and the I/O are split into two files (`at-risk-work.ts` / `at-risk-work-run.ts`, not one), so the assert check can import the rules without loading `adminClient`. `notifyAtRiskWork` lives in `runAtRiskWork` rather than `notify.ts` (one caller; it needs the hit structure).
- A DB-side status pre-filter (`not.in` the cleared + closed statuses) was added to the task/ticket reads. `isOpenStatus()` stays the case-insensitive rule.
- Holidays are read with `adminClient` directly: `loadHolidayDates()` uses the session client, which a cron doesn't have.
- Multiple owners: pairs are marked after **all** sends (`createNotification` logs instead of throwing), not per recipient group.

### Verification Run
- `npx tsc --noEmit`: PASS (baseline 0 → 0).
- `npx eslint` on the new/changed files: PASS (no findings).
- `npx tsx _docs/task/661-at-risk-work.check.ts`: PASS (addWorkingDays incl. weekend/holiday; alert kinds; open statuses; D3 revised incl. "overdue before leave → no"; already-sent filtering; grouping per recipient with owner fan-out and no-recipient drop; body wording).
- `npx tsx _docs/task/659-hr-2027.check.ts` / `660-leave-window.check.ts`: PASS (no regression).
- **Read-only dry run** against tgjpky of the exact query shapes (script in a git-ignored folder, deleted after): task read with `overlaps` + checklist exclusion + status pre-filter, ticket read with the `assigneeOrFilter` `.or()` + `due_date` timestamp cast, and the holiday read all succeed. `hr_leave_work_alerts` returns **PGRST205** (migration 240 not applied); the route's `.catch` covers this.
- AC3–AC13 (cron run, notifications): **NOT RUN**. They need migration 240 applied and test leave + test tasks; calling the route also sends the real "Out today" notice to every admin/PM if anyone is out. Left for `test`, with the user's go-ahead.

### Attempts That Failed
- First dry run without a status pre-filter: 1000+ task rows for 5 people (paginated, so correct, but wasteful) → added the pre-filter (762 → then the D3 revision bounds rows to the leave window).

### Operator Steps
- Apply `supabase/migrations/240_hr_leave_work_alerts.sql` to tgjpky (and prod when merged). Renumber if `main` has taken 240 by merge time.
- No new cron/env: the existing `hr-whos-out-digest` job (236) drives it. Confirm it exists: `select jobname, schedule from cron.job where jobname = 'hr-whos-out-digest'`. ~~Note the tgjpky `hr_whos_out_digests` table had no rows on 2026-12-10…~~ **Corrected in test (2026-12-10):** that reading was wrong (truncated output). Today's row exists with `sent_at 2026-12-09T23:00:06Z` = 07:00 Manila, so the job **is** firing on tgjpky.
- Deploy set: the Next.js app only. The changed modules are imported by `api/hr/whos-out-digest` only (`grep -rn "at-risk-work" src`).

## Quality Gate Notes

### Result
FAIL (one required fix, small)

### Standards Review
- Changed files were taken from Implementation Notes (no `git diff`: CLAUDE.md forbids git commands). All were read: migration 240 + rollback, `database.ts` entry, `dates.ts`, `at-risk-work.ts`, `at-risk-work-run.ts`, route, check file.
- Rules and I/O are split cleanly. The pure rules have a behavioural assert check (not a structural one). Reuses `excludingChecklist`, `fetchAll`, `assigneeOrFilter`, `filterRecipientsForProject`, `loadCalendarLeaves`, `createNotification`; no copied guard or query helper.
- CLAUDE.md conventions: `adminClient` only for cron reads/writes (commented); pagination through `fetchAll`; checklist rows excluded; test-project recipients filtered and failing closed; the migration is "written, not applied" and the route degrades (PGRST205 is caught).
- The type casts (`as unknown as PromiseLike<…>`) match the existing pattern in `queries-requests.ts`.
- **R1 (blocking):** `runAtRiskWork` is awaited **before** `notifyWhosOut`, and it sends one `createNotification` at a time (each does a push call first). Slow pushes or many owners delay the "Out today" notice, and on a function timeout they lose it. That breaks the "a failure never blocks Out today" promise (route comment, doc step 8), because `.catch` covers errors, not time.
- Minor: `loadAtRiskWork` is exported but has no caller outside the module now that the dry-run script is gone. It stays as the read-only entry point the plan named; harmless.
- Minor: a project with no owner and no creator logs a `console.warn` on every run while it has at-risk items. Acceptable (it's actionable), noted.
- Minor: `hr_holidays` is read twice per run (route's holiday skip + loader's window). Two small queries; not worth coupling the route to the loader.
- Every acceptance criterion names a check that can fail. AC3–AC13 need migration 240 + test data (test stage).

### Deviations
- **Medium (approved by user):** D3 revised to "due between the leave's first and last day", based on dry-run evidence (old backlog would have produced 600-item alerts). Recorded in Decisions.
- Minor: two files instead of one (testability), `notifyAtRiskWork` folded into `runAtRiskWork`, DB-side status pre-filter, `adminClient` holiday read, mark-after-all-sends. All documented in Implementation Notes; none change scope.

### Required Fixes
- **R1:** in `whos-out-digest/route.ts`, send "Out today" first (load leaves → update count → `notifyWhosOut` when any), **then** run `runAtRiskWork` (still `.catch`-wrapped), then return one JSON with both results. In `runAtRiskWork`, send recipients in chunks of 25 in parallel (export and reuse `fanOut` from `notify.ts` instead of a second chunk loop). Re-run tsc, eslint and the three check files afterwards.

### R1 fix (2026-12-10)
- `whos-out-digest/route.ts`: "Out today" now goes first (load today's leaves → update `leave_count` → `notifyWhosOut` when any), then `runAtRiskWork` (still `.catch`-wrapped), then one JSON response. The response shape is unchanged for the "nobody out" case (`leaves: 0, notificationsSent: 0`) plus `atRisk`.
- `notify.ts`: `fanOut` exported (no behaviour change). `runAtRiskWork` sends through it (25 in parallel) instead of one `await` per recipient. Pairs are still marked after all sends.
- Re-ran: `npx tsc --noEmit` PASS; eslint on the 3 files PASS; `661-at-risk-work.check.ts`, `659-hr-2027.check.ts`, `660-leave-window.check.ts` PASS.

## Quality Gate Notes (re-run after R1)

### Result
PASS

### Standards Review
- R1 resolved: the at-risk step can no longer delay or drop "Out today" (it runs after, and a failure is still caught). Sends are chunked like the existing notice. No import cycle (`at-risk-work-run` → `notify`, not the reverse).
- Earlier minor findings are unchanged and accepted.

### Deviations
- As in the first gate. No new deviation.

### Required Fixes
- None.

### Migration renumbered (2026-12-10)
`main` took 237–239 (tasks 601, 603, 607), so this task's migration is now **240** (was 237). The SQL is unchanged. tgjpky already has it (applied under the old number) together with main's 237; production applies 240.
