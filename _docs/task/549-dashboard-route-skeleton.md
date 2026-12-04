# 549: Dashboard route skeleton (sidebar → Dashboard waits ~1 s with no feedback)

**Created:** 2026-12-04
**Priority:** MEDIUM
**Type:** Enhancement (perceived performance), follow-up to 484
**Status:** Planned. Waiting for Allen's go-ahead to assign.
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
