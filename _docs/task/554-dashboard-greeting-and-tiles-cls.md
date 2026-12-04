# 554: Dashboard greeting and stat-tile layout shift (551 follow-ups)

**Created:** 2026-12-04
**Priority:** LOW
**Type:** Enhancement (UI stability)
**Status:** QA PASS 2026-12-05. Committed to `allen-branch`, waiting for the next PR. Follow-up: 555.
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

## Implementation (developer-2, 2026-12-04)
- **`src/lib/dashboard/layout-hints.ts`:**
  - `hub-dashboard-greeting-until` is a session cookie holding the epoch-ms fade-at time. `isGreetingFaded()` is true only for a 13-digit value that is already past and within the last year, so a bad value can only reserve space, never hide the greeting.
  - `hub-dashboard-late-note-lines` (0–2) has a strict parse: only "1" or "2" count, anything else is 0.
  - The old `hub-dashboard-greeting-hidden` cookie is removed; the hook deletes it on mount.
- **`use-greeting.ts`:** writes the cookie on mount (`shownAt + 3 min`) and returns `faded`. The live fade is opacity-only (0.6s, `pointer-events-none`, `aria-hidden`). A click and the already-expired-at-mount case still remove the greeting.
- **PM dashboard:** the Running-late note reserve is a static lookup (`NOTE_RESERVE`, `min-h-[1lh]`/`[2lh]`). The line count is measured from the DOM after load.
- **Marketing dashboard:** the same greeting placeholder and fade.
- **Developer dashboard:** unchanged; it already uses a non-breaking space.
- **Checks:** tsc, ESLint and the webpack build pass. `npx tsx _docs/task/554-dashboard-hints.check.ts` passes 7/7.

## QA (2026-12-05): PASS
Local `next start` (:3272), Danessa session, look-only (every non-GET aborted).
- **CLS at 1440×900 (and 1440×2400): 0 in every case.**
  - Repeat visit (was 0.013): 0.
  - First load after the fade, in real time after 3 min 10 s on Tasks (was 0.42/0.28): 0.
  - Live fade: 0.
- **Tile row:** 139 px from the first frame. The 100 → 139 step was the Running-late note wrapping to 2 lines (33 px at a 16.5 px line-height).
- **Cookie robustness:** 13 junk, future and old greeting-until values all reserve space, the greeting shows, and nothing throws. late-note-lines accepts only 1 or 2.
- **Other:** reduced motion is fine. Signed out → 307. 0 console and hydration errors.
- **Marketing and Developer:** code read only (no sessions for those roles).
- **Gaps, moved to 555:**
  1. A new tab opened after the fade shifts 0.42 (the cookie is browser-wide, sessionStorage is per tab).
  2. Narrow widths still shift on a repeat visit (393 px: 0.72 → 0.22; 768 px: 0.60 → 0.16): the greeting wraps the Export button, and the tiles wrap past the 2-line reserve.
