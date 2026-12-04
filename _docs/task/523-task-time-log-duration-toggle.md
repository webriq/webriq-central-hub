# 523: Duration toggle on the task and ticket "Add time log" form

**Created:** 2026-12-04
**Priority:** MEDIUM (Allen's request, with screenshots)
**Type:** Feature (UI + API)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` in ecd1bf7 (2026-12-04), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-timelog-duration`, created from `allen-branch` (dd7ef00) before touching any file. `.env.local` is symlinked, never copied.

---

## Request (Allen, 2026-12-04)
On a task page (`/projects/legacy/[projectId]/tasks/[taskId]`, Time Logs tab), the inline Add time log form only takes Date + Start Time + End Time ("Date, start time, and end time are required."). Add a toggle that lets you enter a **duration** instead, like the Add Time Log modal on `/dashboard/timelogs`: a "DURATION" header with a "Set start and end time" / "Enter duration manually" link, and a Duration field (`00:00`, clock icon, info hint).

## Where
- Inline form: `projects/legacy/[projectId]/tasks/[taskId]/_time-log-form.tsx` and the byte-identical `projects/[classification]/[projectId]/tasks/[taskId]/_time-log-form.tsx`. They are used by `_task-time-logs.tsx` and `_ticket-time-logs.tsx` in both trees, so tickets get the toggle too. Leave `projects-old/` alone.
- Reference: `dashboard/timelogs/_time-log-entry-modal.tsx` (tasks 292/294): `TimeMode "period" | "duration"`, `DurationInput` from `_native-time-input.tsx`, `parseHHMMToHours`, `formatHoursAsHHMM`, the validation (required, > 00:00, ≤ 24h), clearing touched errors when switching modes, and an edit of a duration-only entry opening in Duration mode.
- API: the inline form posts to `apiBasePath` (`/api/v2/tasks/{id}/time-logs` and `/api/v2/issues/{id}/time-logs`, plus `/{logId}` for edits). Only `/api/v2/time-logs` accepts `duration_hours` today. Extend the task/issue routes to accept `duration_hours` (no start/end) with the same rules the `/api/v2/time-logs` route applies. Reuse its logic rather than copy it if that's practical.

## Notes
- Reuse the modal's pieces (`DurationInput`, the parse/format helpers) instead of writing new ones. If the toggle UI is shared by both forms, a small shared component is fine (page-scoped unless used across routes).
- Default mode for a new entry: Start & End (unchanged). Edit of an entry without start/end opens in Duration mode.
- Timer-sourced entries: keep today's edit rules (the comment at `_time-log-form.tsx:11`).
- Tailwind only, v2 `isDark` + `cn()`, no `dark:`. Phone widths: the form must fit at 360.
- Totals ("Total logged") and the list must show duration-only entries correctly (no "—" start/end crash).

## Pass criteria
- Task page and project ticket page, legacy and classification trees: the toggle switches between Start/End and Duration. Validation messages match the modal's. Switching modes clears stale errors.
- Saving a duration entry creates a time log with `hours` = duration and no start/end. It appears in the list and in Total logged, and on `/dashboard/timelogs` for that date. Editing it opens in Duration mode. Start/End entries behave as before.
- The API rejects a missing, zero or > 24h duration with a clear error.
- 360/768/1440 layouts fine. No console or hydration errors. `npx tsc --noEmit` and `pnpm build` (webpack) pass.

## Process
1. Create the worktree. Report the plan (files, API change, what's shared). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 with `next dev --webpack`, PID to the manager.
4. **Allen's OK (2026-12-04): QA may save, edit and delete test time logs on ABC Test Company only**, and must delete every entry it creates. Nowhere else.
   Original rule: **Production database: do not save any time log.** Check the form, toggle and validation without submitting. Saving, editing and deleting a test entry needs Allen's OK, and if he allows it, only on a test project (ABC Test Company), deleted afterwards.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Implementation (2026-12-04, developer-1, plan approved)
- **Moves:** `dashboard/timelogs/_native-time-input.tsx` moved to `src/components/time-input/native-time-input.tsx`. `parseHHMMToHours` moved to `src/lib/timer/format.ts`. The dashboard modal's imports were updated, with no shims left behind.
- **API:** `src/lib/time-logs/duration-hours.ts` (`readDurationHours`, `hoursRangeError`, with the same strings as `/api/v2/time-logs`). The task and ticket time-log POST/PATCH routes accept `duration_hours`: hours = duration, start/end stored as null. A PATCH that switches between modes nulls or sets start/end; break subtraction applies in Period mode only. Missing date returns "date_logged is required".
- **Form:** `_time-log-form.tsx` (legacy and [classification], still byte-identical). A Start & End / Duration toggle with the modal's field, hint and messages. New entries default to Start & End; an entry with no start/end opens in Duration mode. Switching modes clears errors. The stale `/api/v2/issues` comment is fixed.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass.

## QA (2026-12-04): PASS
- **Look-only, real projects (both trees, task and ticket):** QA forced `canAdd` on the client side and aborted every non-GET request. The toggle, the hint, the validation messages (empty / 00:00 / 24:30 / Period empty), error clearing and Cancel all work. Duration mode fits at 360/768/1440.
- **ABC Test Company writes:**
  - **Approvals:** Allen approved the writes. He also approved, directly to QA, temporarily assigning the Super Admin test user to the ABC task and ticket, because the routes require an assignee and `canAdd` is developer-only. Both were unassigned afterwards; the task's `assignees` may now be `[]` instead of null.
  - **Entries:** 3 entries were created, edited and deleted (task 6d88123d…, 9f019fc6…; ticket 6bc89f0d…):
    - duration save (1.5h)
    - duration edit opens in Duration mode
    - Duration to Start & End (1.25h)
    - Start & End to Duration (0.75h, start/end null)
    - ticket duration save + edit
  - They appeared on /dashboard/timelogs. The totals went back to 00:00 after the deletes.
  - **API checks:** `duration_hours` 0 or 25 returns 400 "Duration must be more than 0 and no more than 24 hours". A missing date returns 400.
- **Regressions:** a Start & End save works as before. The /dashboard/timelogs modal toggle and live 24:30 error still work. No console or hydration errors.
- **Noted, not 523:**
  - (a) Period-mode row (date + 2 times) is wider than the form at 360 (the row markup is unchanged since dd7ef00).
  - (b) A timer-sourced entry can be switched to Duration, which nulls start/end but keeps `timeline`. That's the same as the /dashboard/timelogs modal and is accepted.
  - (c) Admin/PM/Super Admin assignees never see Add Time Log (GET `canAdd` is developer-only, POST allows any assigned staff member).

## Retest as Allen (2026-12-04): PASS
- Allen asked for it. He logged in himself on localhost:3100 (allen-branch 5ee34c6, after the main merge), Developer role. The Add Time Log button shows natively. ABC Test Company isn't visible to his account, so Allen chose his own task 996DA23C01-T1366.
- **Checks:** same as round 1: toggle default, hint, all error messages, error clearing.
- **Saves:** duration 01:30, edit in Duration to 02:00, switch to Start & End (1.25h), and Start & End to Duration (0.75h). Both entries showed on /dashboard/timelogs.
- **Cleanup:** both test entries (80a53ed8…, dda8c43d…) deleted. Total back to 01:00, and his existing entry 092bc204… is unchanged. The login context is closed and the server stopped.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

11 files. The shared pieces moved to `src/components/time-input/` and `@/lib/timer/format` as CLAUDE.md asks once code is shared. One API helper is used by 4 routes. The `/api/v2/time-logs` routes are untouched. Deviations (minor): missing-field errors are split into "date_logged is required" and "start_time and end_time (or duration_hours) are required". `public/sw.js` regenerated by the build is excluded from the commit.
