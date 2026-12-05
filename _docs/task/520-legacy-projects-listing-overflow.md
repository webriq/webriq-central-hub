# 520: Legacy projects listing scrolls sideways on phones and tablets

**Created:** 2026-12-03
**Priority:** MEDIUM (found by QA on production after PR #1; 513 fixed the v2 listing only)
**Type:** UI / layout bug fix
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in 2567efc (2026-12-03), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-legacy-listing`, created from `allen-branch` before touching any file. `.env.local` is symlinked, never copied.

---

## Problem (QA, production, 2026-12-03)
`/projects/legacy` overflows sideways: main scrollWidth/clientWidth is 354/349 at 360 and 705/493 at 768 (sidebar expanded). 513 fixed the same problem on the v2 listing (`_project-row.tsx`, `_project-card-parts.tsx`: date span shrinks below md, fixed columns moved up, date wraps from xl with a `title`). The legacy listing (`src/app/(hub)/projects/_legacy-listing/`, e.g. `_project-list-view.tsx`) was not covered.

## Notes
- Find the overflowing element(s) at 360 and 768 and apply the 513 pattern: fixed-width columns only where they fit (lg/xl), shrink/truncate/wrap below, `title` on truncated text.
- Check list and grid views if the legacy listing has both, and the filter/toolbar row.
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:`. Scale values over arbitrary `[..px]`. Layout classes only.
- `_legacy-listing/_filter-controls.tsx` has an uncommitted stray diff in the main checkout (506-era); work only in the worktree.

## Pass criteria
- `/projects/legacy`: main scrollWidth == clientWidth at 360/393/430/768/1024/1280/1440 with the sidebar expanded, list and grid views.
- Row text readable; truncation with ellipsis and `title` acceptable below md. 1440 visually unchanged.
- The v2 listing (513) unchanged. No console or hydration errors. `npx tsc --noEmit` and `pnpm build` pass.

## Process
1. Create the worktree. Report the overflowing elements (file:line) and the plan. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 with `next dev --webpack`, PID to the manager.
4. Read-only against production: no edits, status changes or project creation. View-only filters are fine.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and plan (2026-12-03, approved by manager, option b)
- Cause: `_legacy-listing/_project-list-view.tsx:73` the row is `md:flex-nowrap` with fixed columns (`md:w-32/44/48/40/28`, :84-150), about 1050px of content in a ~440px (768) / ~950px (1280) row.
- Plan: move every md switch to `xl:` (nowrap, order-last, line break, tags dash, widths, justify-end), with slimmer columns at xl (status w-28, type w-40, tags w-36, tasks w-36, avatars w-24 = 656px), so the identity column gets ~180px at 1280. `title` on the truncated company name. `_projects-index.tsx:179, :337` `px-4 sm:px-8`. Measure 360 and fix any remainder (e.g. ProgressStat nowrap). Grid view checked only.
- Accepted deviation: 1440 is not pixel-identical; the identity column gets wider (~340 vs ~230px).

## Implementation and builds (2026-12-03)
- Developer-1: 2 files +12/-12 as planned. ProgressStat not touched yet (waits for QA's measurement at 360).
- `npx tsc --noEmit` and `pnpm build` (Turbopack) pass. `next dev --webpack` works.
- **`next build --webpack` fails, not caused by 520:** compile succeeds and the service worker is built, then "Running TypeScript" fails with `src/app/(hub)/dashboard/users/page.tsx`: "ROLE_OPTIONS" is not a valid Page export field (a non-allowed named export from a page file). This is the error developer-2 hit; it was hidden behind the rtk summary. Fix belongs to proposed task 521 (move `ROLE_OPTIONS` out of page.tsx, then add `--webpack` to the build script).
- The webpack build modified the tracked `public/sw.js` in the worktree; excluded from the 520 commit.

## QA round 1 (2026-12-03): list PASS, grid FAIL (pre-existing), sent back
- List view: main scrollWidth == clientWidth at 360/393/430/768/1024/1280/1440 (prod was 354/349 at 360, 705/493 at 768). Rows wrap readably below xl, one line at xl (79px). Identity column 180px at 1280, 331px at 1440; other xl columns match w-28/40/36/36/24. v2 listing unchanged; no console errors.
- Grid view FAIL at 768 (main 540/493, 7 of 15 cards overflow) and 1024 (778/749, 4 cards): the card footer (`_project-grid-view.tsx:163-182`) holds two nowrap ProgressStats in a `shrink-0` group, wider than a ~175px card body. Pre-existing (files identical to main), fixed in round 2.

## Round 2 and result (2026-12-03): PASS
- Fix: grid card footer `_project-grid-view.tsx:163` `flex flex-wrap ... gap-x-2 gap-y-2`; the stats group (:167) `flex min-w-0 flex-wrap ... gap-x-3 gap-y-1`, `shrink-0` removed. ProgressStat unchanged (shared with v2).
- QA PASS: grid main == client at 360-1440 (768 493/493, was 540; 1024 749/749, was 778); 0 of 15 cards overflow; narrow cards put the stats under the avatars; 1-column widths and 1280/1440 keep a one-row footer, 1440 unchanged. List view from round 1 still passes; v2 listing unchanged; no console errors.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

3 files, classes and one `title`. Deviations (minor): 1440 list row has a wider identity column (accepted, option b); grid footer fix added in round 2 (pre-existing). `public/sw.js` modified by a local webpack build was excluded from the commit.
