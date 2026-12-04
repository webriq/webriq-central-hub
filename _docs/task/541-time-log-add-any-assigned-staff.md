# 541: Any assigned staff member can add a time log on tasks and tickets

**Created:** 2026-12-04
**Priority:** MEDIUM (Allen approved, 2026-12-04)
**Type:** Permission fix (UI gate matches the API)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` in f451207 (2026-12-04), pushed; PR not opened yet.

## Implementation (developer-2)
- New `src/lib/time-logs/can-log-time.ts`: `roleCanLogTime(role)` (a role is set and it isn't client) and `canLogTime(role, assigneeIds, userId)`.
- GET `canAdd` and the POST guards in `api/v2/tasks/[taskId]/time-logs/route.ts` and `api/v2/tickets/[ticketId]/time-logs/route.ts` use them. The 403 messages are unchanged.
- PATCH/DELETE (own entries only) and the components are unchanged. RLS already allows it: `time_logs_own` from migration 113; the 523 saves as a Super Admin succeeded.

## QA (2026-12-04): PASS
- **Unassigned Super Admin:** no button on the ABC task and ticket in both trees (`canAdd` false). A direct POST on unassigned task T0004 returns 403 "You must be assigned…" and creates no row.
- **Assigned Super Admin** (temporary, approved by Allen): the native Add Time Log button worked on the legacy task and the [classification] ticket. Saves on the task: Start & End 1f15464f…, Duration 2dd4dffe…; edits both ways; ticket Duration 8c1928b3… saved and deleted through the UI. All 201/200.
- **Developer and client:** checked by reading the code. Developers behave as before; clients and a missing role are refused.
- **Cleanup:** all 3 entries deleted. Task and ticket assignments restored to the baseline (task `[]`, ticket assignee fields null). 0 entries, totals 00:00, ABC still has 26 members. The ticket unassign PATCH was aborted when the script was interrupted (a dialog-handler clash) and was redone on its own (200), still inside the approved scope.
- **Gap, accepted:** the "button visible" counts for the [classification] task and the legacy ticket were lost when the script was interrupted. Both use the same component and the same `canAdd` as the pages that were checked.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

3 files: one helper used by 2 routes; GET now matches POST. No deviations.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-timelog-any-staff`, created from `allen-branch` (b7e8c70) before touching any file. `.env.local` is symlinked, never copied.

---

## Problem (QA, task 523)
On task and ticket pages the Add Time Log button only appears for a **Developer** who is assigned. Assigned PMs, admins, Super Admins (and hr/marketing) never see it, although the POST routes already accept any internal role that is an assignee. They have to log time from `/dashboard/timelogs` instead. It also matters for the planned team-performance "stale" rule (no time log for 2 business days).

- `src/app/api/v2/tasks/[taskId]/time-logs/route.ts:72-77`: GET sets `canAdd` only when `profile.role === "developer"` and the user is in `tasks.assignees`.
- `src/app/api/v2/tickets/[ticketId]/time-logs/route.ts:72-77`: the same with `ticketAssigneeIds(ticket)`.
- POST (task `:99-107`, and the ticket equivalent): any role except `client`, and the user must be an assignee.

## Fix
- GET `canAdd` = the same rule as POST: a signed-in, non-client profile that is an assignee of the task/ticket. One shared helper for "can log time on this item" is welcome if it keeps the GET and POST rules from drifting. Don't loosen POST.
- Check whether anything else hides the button or the edit/delete actions by role (`_task-time-logs.tsx` / `_ticket-time-logs.tsx` in both trees, PATCH/DELETE routes, RLS `time_logs_developer_own` from migration 026). Report what you find. Edit/delete rules stay as they are unless they block an assignee from managing their **own** entries, then report before changing anything.
- Leave `projects-old/` alone. No migration expected; if RLS turns out to block non-developers, stop and report.

## Pass criteria
- An assigned PM / admin / Super Admin sees Add Time Log on a task and a ticket (both trees) and can save, edit and delete their own entry. A Developer assignee behaves as before. A non-assigned staff member and a client don't see the button, and POST still returns 403 for them.
- No console errors. `npx tsc --noEmit` and `pnpm build` pass.

## Process
1. Create the worktree. Report the plan (file:line, the helper, what else gates by role). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3250-3299 (`next dev --webpack`), PID to the manager.
4. **Allen approved QA's write plan for 541 on 2026-12-04** ("Yes, as planned"). Scope: ABC task 46305B0C01-T0002 and ticket 46305B0C01-TKT0001; a temporary assignment of the local Super Admin; 2 task entries and 1 ticket entry, edited and then deleted; one 403 probe on unassigned task T0004; then a restore to the baseline. Nothing else.
   Original rule: Production database: **no writes without Allen's explicit OK for 541.** He said on 2026-12-04 that the 523 OK does not carry over. QA proposes the record, account, entries and cleanup, and the manager asks Allen. If allowed: only on ABC Test Company with the local Super Admin (a Test User), entries deleted and any temporary assignment removed afterwards.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.
