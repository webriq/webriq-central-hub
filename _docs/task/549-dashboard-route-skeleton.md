# 549: Dashboard route skeleton (sidebar → Dashboard waits ~1 s with no feedback)

**Created:** 2026-12-04
**Priority:** MEDIUM
**Type:** Enhancement (perceived performance), follow-up to 484
**Status:** QA PASS 2026-12-04. Committed to `allen-branch`, waiting for the next PR.
**Source:** QA backlog run 2026-12-04, 484 check 6. Sidebar → Dashboard took 924 / 999 / 976 ms (median 976) on the local allen-branch build. The target is < 100 ms; Legacy takes 88 ms. The same delay showed from the StackShift I listing (972 ms). It is not a cold start.

---

## Cause
`src/app/(hub)/dashboard/` has no `loading.tsx`, and neither does the `(hub)` group. So the URL change and the content both wait for the server render: `getClaims`, the profile read, `getSettingsViewer`, then `DashboardView`.
- The developer branch already has a `Suspense` fallback (`_dev/_skeleton`), but only after the server's first awaits.
- Pages that do have a `loading.tsx` (e.g. `orders/loading.tsx`, `projects/legacy/loading.tsx`) paint in under 100 ms.

## Change
1. Add a route-level skeleton that covers **only `/dashboard`**. Do not cover its child routes (`/dashboard/tasks`, `timelogs`, `users`, `settings`, `chat`, `pipeline`). A plain `dashboard/loading.tsx` would also wrap those children and show a dashboard-shaped skeleton on, say, Tasks.
   - Preferred: move the page into a route group, e.g. `dashboard/(overview)/page.tsx` + `dashboard/(overview)/loading.tsx`. The URL is unchanged.
   - If you choose a different approach, say why in the plan.
2. The skeleton is content-only. It matches the dashboard's header and card layout (hand-rolled `Bone`-style blocks, same max width and padding), with no sidebar/header duplication, and it is static under `prefers-reduced-motion`.
   - It can reuse `_dev/_skeleton` where the shapes line up, but it must not imply a role.
3. Check that each child route still shows its own loading state (or none, as today), and that `/dashboard` still redirects signed-out users.

## Pass criteria
- Sidebar → Dashboard: the URL change and skeleton appear in < 300 ms, aiming for ~100 ms, on a local `next start` build. Measure 3 runs.
- `/dashboard/tasks`, `/dashboard/timelogs`, `/dashboard/users` and `/dashboard/settings` show no dashboard skeleton.
- No layout shift when the real content replaces the skeleton, and no hydration errors.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass.
- Read-only checks only. No production writes.

## Process
1. Create a worktree from `allen-branch` under `/Volumes/SSD_256/projects/worktrees/`, with `.env.local` symlinked.
2. Report the plan to the manager: the file moves, the skeleton shape, and how you'll measure. Wait for go-ahead.
3. Implement, then report the diff and the measurements. QA rechecks 484 check 6 after it lands.

## Implementation (developer-2, 2026-12-04)
- `src/app/(hub)/dashboard/page.tsx` moved to `dashboard/(overview)/page.tsx`. Only 3 import paths changed (`./` → `../`).
- New `dashboard/(overview)/loading.tsx`: a neutral, content-only skeleton that copies PMDashboard's wrapper, 4 stat tiles and 3 cards (`animate-pulse motion-reduce:animate-none`).
- The route group keeps it off `/dashboard/*` child routes.
- Developers see the neutral skeleton first, then the developer `_dev/_skeleton`, then the content.
- tsc and the webpack build pass. Signed out, /dashboard → 307 to login.

## QA (2026-12-04): PASS 5/5
Local `next start` (:3270), Danessa session, production data, look-only.
1. **Timing:** sidebar → Dashboard shows the URL change and skeleton in 55–68 ms (6 runs, from /dashboard/tasks and from Legacy). Before 549 the median was 976 ms with nothing painted.
2. **Stability:** the skeleton box matches the page, and the swap adds no layout shift. 0 console or hydration errors.
3. **Child routes:** /dashboard/tasks, /timelogs, /users and /settings show no dashboard skeleton.
4. **Signed out:** 307 to `/auth/login?returnTo=%2Fdashboard`.
5. **Code read:** the moved page is identical apart from the imports.

**Follow-ups (not 549):**
- **(a) Cosmetic, at 360 px:** the `w-28`/`w-32` bones spill past their 63 px tiles (no page overflow). Add `max-w-full` to the bones.
- **(b) Pre-existing layout shift:** the "120-Day Programme" card causes a 0.48 shift when its client data arrives. It already happens without 549. Give the card a placeholder height.
