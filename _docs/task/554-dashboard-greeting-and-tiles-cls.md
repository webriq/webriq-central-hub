# 554: Dashboard greeting and stat-tile layout shift (551 follow-ups)

**Created:** 2026-12-04
**Priority:** LOW
**Type:** Enhancement (UI stability)
**Status:** Assigned to developer-2 (2026-12-04, standing auto-assign). Plan first.
**Source:** QA round 2 of 551 (`_docs/task/551-dashboard-polish.md`).

## Problems
1. **First load after the greeting fades collapses (0.42 CLS at 1440×900).** The `hub-dashboard-greeting-hidden` cookie is written only by the dashboard's own effect or timer, so after e.g. 5 minutes on Tasks the server still reserves the greeting and the header shrinks 55 → 36 px after mount.
   - QA's suggestion: when the greeting is first shown, store its fade-at time in a cookie, and let the server compare it with now. No client timer is needed for the server decision.
2. **The live 3-minute fade** while on the page shifts everything up 19 px (pre-existing). Make the fade opacity-only and keep the space, or keep the space until the next navigation.
3. **The stat-tile row grows 100 → 139 px when data arrives** ("of N total" line, running-late names), giving 0.013 CLS. Reserve the loaded height of those lines.
4. **The Marketing and Developer dashboards** use the same `useGreeting` and get the same greeting shift. Apply the same fix where they render it.

## Pass criteria
- CLS at 1440×900 ≈ 0 (< 0.005) for a repeat visit, the first load after the fade, and a live fade, on the PM dashboard. Same check on Marketing and Developer if reachable.
- No hydration mismatch: the greeting text stays client-picked. 0 console errors.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass. Look-only checks; no production writes.
