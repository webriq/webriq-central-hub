# 551: Dashboard polish (549 follow-ups)

**Created:** 2026-12-04
**Priority:** LOW
**Type:** Enhancement (UI stability)
**Status:** Assigned to developer-2 (2026-12-04, standing auto-assign). Plan first.
**Source:** QA report for 549 (`_docs/task/549-dashboard-route-skeleton.md`, QA section).

## Fixes
1. **Skeleton bones at 360 px:** in `src/app/(hub)/dashboard/(overview)/loading.tsx`, the `w-28`/`w-32` bones spill past their 63 px tiles (no page overflow). Add `max-w-full` to the bone class.
2. **"120-Day Programme" card layout shift (pre-existing):** on /dashboard, a 0.48 layout shift happens when the card's client data arrives. It pushes the Clients and Developer queue grids down, both on a direct load and via the sidebar. Reserve the card's loaded height while it loads (a placeholder or min-height), so nothing below it moves.

## Pass criteria
- At 360 px, no bone extends past its tile.
- /dashboard CLS from that card goes from ~0.48 to ≈0. Measure with a PerformanceObserver (`layout-shift`, excluding input) before and after, 3 runs, on a local `next start`.
- No visual change once loaded. `npx tsc --noEmit` and `pnpm build` (webpack) pass. Look-only; no production writes.
