# 557: Settings → Role permissions table overflows sideways on phones (508 follow-up)

**Created:** 2026-12-05
**Priority:** LOW
**Type:** Bug fix (layout)
**Status:** Implemented by developer-2 (2026-12-05; fix is `w-full min-w-0` on the settings column, `settings/page.tsx:37`); in QA. Browser check waits on the QA login.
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
