# 547: Hydration-safe dates on 3 StackShift Desk pages + New Task saves the list's phase

**Created:** 2026-12-04
**Priority:** MEDIUM
**Type:** Bug fix
**Status:** Approved. Implemented by developer-2, QA PASS 2026-12-04, committed to `allen-branch`, waiting for the next PR. **Merged to `main` in PR #3 (bbba2f3), 2026-12-04.**
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-stackshift-dates-task-phase`, from `allen-branch`. `.env.local` symlinked, never copied.

---

## A. Dates without a time zone on StackShift Desk pages (follow-up of 542)
Task 542 listed these as the same pattern, not fixed:
- `src/app/(hub)/desk/stackshift-outbox/_outbox-index.tsx:43`
- `src/app/(hub)/desk/stackshift-parity/_parity-view.tsx:34`
- `src/app/(hub)/desk/stackshift-stepdown/_stepdown-view.tsx:31`

They call `toLocaleString(undefined, …)`. If those are server-rendered, the server (UTC) and the browser (local time) disagree, which causes hydration error #418. Use the shared `LocalDateTime` component (`src/components/local-date-time.tsx`, presets `DATE_TIME_FULL` / `DATE_TIME_SHORT`, or pass the exact existing options). Same visible text after mount, no layout change. First confirm each one is actually rendered on the server; if it's client-only after mount, say so and skip it.

## B. New Task form doesn't save the phase (found in QA, 2026-12-04)
Creating a task from the New Task modal (`src/app/(hub)/projects/_shared/_create-task-modal.tsx`) into a task list that belongs to a phase saves `tasks.milestone_id = null`. "+ Add task" on a group sends `milestone_id` and gets it. The listing reads the phase from the list, so nothing shows wrong, but anything reading `tasks.milestone_id` misses these tasks.
- Fix it in one place, preferably server-side in the create route (`src/app/api/v2/projects/[projectId]/tasks/route.ts`, or wherever the modal posts). When `tasklist_id` is given and `milestone_id` isn't, set `milestone_id` from the list's phase. Don't override an explicit `milestone_id`.
- Check other create paths (MCP `create_task`, Ops Chat, subtasks) and report whether they have the same gap. Fix them only if it's the same one-line rule in a shared helper.
- Note: task 430 will later rename `milestone_id` → `phase_id`. Keep the change small.

## Pass criteria
- A: the three pages show no #418 in a non-UTC browser time zone (e.g. Asia/Manila vs UTC), and the dates are the same text as before. They are admin pages, so look-only.
- B: logic check (a small `.check.ts` or reading the code) plus a local run against **test data only**. Creating a task on production needs Allen's OK through the manager, so plan it on ABC Test Company and ask; don't run it.
- `npx tsc --noEmit` and `pnpm build` pass.

## Process
1. Create the worktree. Report the plan (which of the 3 pages are server-rendered, the create route(s), the rule). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3250-3299, PID to the manager.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.
