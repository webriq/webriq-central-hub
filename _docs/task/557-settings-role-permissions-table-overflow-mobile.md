# 557: Settings → Role permissions table overflows sideways on phones (508 follow-up)

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Bug fix (layout)
**Status:** QA PASS 2026-12-05 (second round). Committed to `allen-branch`, waiting for the next PR.
**Source:** Testing-backlog QA of 476, 2026-12-05.

## Facts
- At 375 px, /settings scrolls sideways (428/370): the Role permissions table's HR column, the Reset column and their selects end at x≈420–436.
- The 476 boxes on the same page fit.

## Change
- Add `overflow-x-auto` (or an equivalent responsive layout) to the Role permissions table wrapper, so the table scrolls inside its card. The page itself must not scroll sideways. Static Tailwind classes only.
- Check that the new "Projects" area from 509a fits too.

## Pass criteria
- /settings at 360/375/768: no page-level horizontal overflow, and every cell is reachable by scrolling the table.
- At 1440 the page is unchanged. tsc and the webpack build pass. Look-only checks.

## Implementation (developer-2, 2026-12-05)
- `settings/page.tsx:37`: the page root gets `w-full min-w-0`, so the flex column can shrink to the viewport.
- `_role-permissions.tsx:105`: the table scroller is now `relative overflow-x-auto`.

## QA (2026-12-05)
- **Round 1: FAIL.** The table scrolled inside its card, but the page still scrolled sideways: root scrollWidth was 428 at 375, the same as before the fix.
  - Diagnostic: the cause was the absolute `sr-only` spans in the table cells (the "Reset" header and the legend). The scroller wasn't positioned, so they escaped its clip and landed at page-x 427–435.
  - Other pages (e.g. /dashboard/tasks) were clean. The problem predates 557.
- **Round 2: PASS** (:3274) at 360/375/768/1440:
  - root scrollWidth equals innerWidth, and a real swipe moves 0 px;
  - the table scrolls in its card, and the 509a Projects row can be reached by scrolling;
  - 1440 is unchanged from :3100;
  - 0 console errors.

