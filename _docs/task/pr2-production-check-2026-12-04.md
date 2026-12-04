# PR #2 production check (2026-12-04): PASS

**PR:** https://github.com/webriq/webriq-central-hub/pull/2, merged by Allen as 9e96329. The Vercel deploy succeeded.
**Scope:** 518, 520, 521, 522, 523, 540, 541, 542 and the migration renumber b7e8c70.
**Mode:** look-only on production. QA aborted every non-GET request, so nothing was written. Allen logged himself in each time; QA typed no credentials.

## A. Signed out (fresh context): PASS (521 + 522)
- `/sw.js` 200 and fresh: etag `W/"95115626…"` (was `"d8c86e52…"`), buildId `build-TfctsWXpff2fKS` (was `g2FJQqfkG87eL6o1obnR2`).
- Precache has 586 entries, up from 585 now that `/offline` is included. Every entry returns 200.
- `/offline` returns 200 with no redirect and shows "You're offline".
- `/dashboard`, `/projects/legacy` and `/desk/inbox` return 307 to the login page. `/` returns 200.
- The SW activates with scope `/`. Offline navigation to uncached pages shows the offline page. No console errors.
- Note: on the first visit the login page loaded several times. This is likely the SW taking control (`skipWaiting`/`clientsClaim` + `reloadOnOnline`). The retry was clean.

## B. Danessa (Super Admin), Asia/Manila: PASS
- **518:** /desk/tickets filters are 44px on phones and 32px on desktop. The Due pill stays inside the bar at 360-768. /dashboard/tasks fits. On phones the composer's Cc/Bcc are 44×44 and the chip × tap area is 27×43. No sideways scroll anywhere.
- **520:** /projects/legacy and /projects/stackshift-i, grid and list views at 360-1440: no sideways scroll and 0/15 cards overflow.
- **521:** the /hr/my-leave Request leave form renders at 360-1440 (not submitted). The page is controlled by the new SW build.
- **542:** #418 count is 0 on every desk page and width. Dates show in Manila local time. The Responded "—" cells are 11px mono spans.
- Skipped: the /dashboard/users Invite-modal probe, because it changes a select, which is outside look-only.

## C. Allen (Developer) on T1366: PASS
- **541:** GET time-logs returns `canAdd=true` and the Add Time Log button shows.
- **523:** the Start & End / Duration toggle works both ways in the inline form and the dashboard modal. Cancel closes them.
- **540:** the inline form and the dashboard modal fit at 360/393/430 (date full width, Start/End under it) and are one row at 768/1440. No sideways scroll and no console errors.
- Probe slip, no impact: the modal's project select was set to the placeholder option once. Only the client-side validation message appeared and no request was sent.

Screenshots are in `.playwright-mcp/qapr2/`, which is git-ignored.
