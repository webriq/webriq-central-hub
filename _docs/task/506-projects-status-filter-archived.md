# 506: Projects status filter: untick "Archived" when "All" is selected

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** bug/UX
**Status:** QA PASS 2026-12-02 (look-only on production). Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
On the Projects listing, choosing "All" in the Status filter must not tick Archived. Archived stays an extra option the user can tick on top.

## Existing partial work
An uncommitted change sits in the shared checkout in `src/app/(hub)/projects/_legacy-listing/_filter-controls.tsx` and `src/app/(hub)/projects/_v2-listing/_filter-multi-select.tsx` (adds `excludeFromDefault` / `excludeFromAll`). Nothing yet passes those props from the Status filter callers, so it may be unfinished. Copy the diff into your worktree and finish it. Report whether the callers, the URL param default (`parseMultiParam`) and the server-side query all agree.

## Pass criteria
- Fresh load of Projects: Status shows "All" and Archived is not ticked or listed.
- Ticking "All" from a custom selection leaves Archived unticked; ticking Archived adds it and the summary reads "All + Archived".
- The URL param round-trips (reload and shared link keep the selection). Legacy and v2 listings behave the same.
- Other multi-select filters are unchanged.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-1 in `/Volumes/SSD_256/projects/worktrees/hub-dev1-status-filter` (branch `dev1/status-filter`, 5 files). Both listings pass `excludeFromAll="archived"`; the legacy server now hides Archived when the status param is absent; `statusIsDefault` is set-based.
- QA PASS (look-only, production DB): fresh load "All" without Archived, "All + Archived" on tick, param cleared on untick, round trips (`status=archived`, `status=` gives None), unchanged Health filter, 360/393/430/768/1440 with no overflow.
- Not verified: archived cards on StackShift I and Legacy (no archived rows there). From a custom selection that already includes Archived, ticking "All" keeps Archived ticked, which is intended.
- Behaviour change: legacy URLs with no status param no longer show Archived.
- Unrelated observations from QA, not in scope: the sidebar re-expands on every navigation and squeezes the main area on phones; the v2 "New Project" button is cut off at 430.
