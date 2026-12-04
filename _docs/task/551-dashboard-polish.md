# 551: Dashboard polish (549 follow-ups)

**Created:** 2026-12-04
**Priority:** LOW
**Type:** Enhancement (UI stability)
**Status:** QA PASS (round 2) 2026-12-04. Committed to `allen-branch`, waiting for the next PR. Follow-up: 554.
**Source:** QA report for 549 (`_docs/task/549-dashboard-route-skeleton.md`, QA section).

## Fixes
1. **Skeleton bones at 360 px:** in `src/app/(hub)/dashboard/(overview)/loading.tsx`, the `w-28`/`w-32` bones spill past their 63 px tiles (no page overflow). Add `max-w-full` to the bone class.
2. **"120-Day Programme" card layout shift (pre-existing):** on /dashboard, a 0.48 layout shift happens when the card's client data arrives. It pushes the Clients and Developer queue grids down, both on a direct load and via the sidebar. Reserve the card's loaded height while it loads (a placeholder or min-height), so nothing below it moves.

## Pass criteria
- At 360 px, no bone extends past its tile.
- /dashboard CLS from that card goes from ~0.48 to ≈0. Measure with a PerformanceObserver (`layout-shift`, excluding input) before and after, 3 runs, on a local `next start`.
- No visual change once loaded. `npx tsc --noEmit` and `pnpm build` (webpack) pass. Look-only; no production writes.

## QA round 1 (2026-12-04): FAIL on the CLS target
- **PASS:** row height (placeholder 55.5 = real 55.5; empty 253.5 vs 253); route skeleton at 360 (0 of 30 bones overflow); code (localStorage only in `useSyncExternalStore`; the count isn't written on 500 or network failure); 0 errors.
- **FAIL:** repeat-visit CLS 0.435 (before: 0.903; target ≈0). The card's data shift is fixed (0.48 → 0.013), but in the first frame after hydration:
  - (a) the client-mounted greeting heading grows the header 36 → 55 px, a 0.4218 shift that is pre-existing;
  - (b) the placeholder paints the server snapshot (6 rows), then the stored count.
  - The cap of 12 is too low: there are 39 in-progress clients.
- **Accepted:** at 360 the card placeholder's chip bones are clipped by the card, matching the loaded rows' existing layout.
- **Back to developer-2:**
  - reserve the greeting's height in the server render;
  - store the count in a cookie that the server page reads via `cookies()` and passes down, so the first paint has the right height;
  - raise the cap.
- **Out of scope:** at 360 the subtitle and Running-late names grow when data arrives.

## Round 2 (developer-2, 2026-12-04)
- **New `src/lib/dashboard/layout-hints.ts`** (server-importable) holds two cookies, used only for placeholder heights:
  - `hub-dashboard-programme-count`: integer only, default 6, cap 100; written only after a successful tracker fetch.
  - `hub-dashboard-greeting-hidden`: a session cookie mirroring `use-greeting`'s sessionStorage fade.
- **`dashboard/(overview)/page.tsx`** reads both with `cookies()` and passes `initialProgrammeCount` and `greetingHidden` to PMDashboard.
- **PMDashboard** renders an invisible same-class h1/p until the greeting text mounts, so the header has its final 55 px from the server render.
- The localStorage path (`programme-count.ts`) is removed.

## QA round 2 (2026-12-04): PASS
- **Repeat-visit CLS:** 0.013 at 1440×900 and 0.0107 at 1440×2400, by reload and by sidebar (was 0.903; round 1 0.435). The remainder is the stat-tile row growing from 100 to 139 px when data arrives.
- **Reserved height:** the placeholder card is 2217 px for 39 rows, the same as loaded. Junk cookie values fall back safely. 0 errors. The 360 route skeleton is still OK.
- **First-ever visit:** 0.48, expected (no cookie yet).
- **Greeting already faded, steady state:** 0.0135.

**Known gaps → task 554:**
- The first load after the greeting fades still collapses (0.42 at 900). The cookie is written only by the dashboard's own effect or timer, e.g. after 5 minutes spent on Tasks.
- The live 3-minute fade while on the page shifts content (pre-existing).
- The stat-tile row grows when data arrives (0.013).
- The Marketing and Developer dashboards share the greeting hook and have the same shifts.
