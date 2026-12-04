# 522: Offline fallback page is behind login

**Created:** 2026-12-04
**Priority:** HIGH (ship with 521: once the service worker is regenerated, signed-out installs cache the login page as the offline fallback)
**Type:** Bug fix (proxy)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` in dd7ef00 (2026-12-04), pushed; PR not opened yet. Deploy together with 521.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-offline-public`, created from `allen-branch` (bd7f64a, has 521) before touching any file. `.env.local` is symlinked, never copied.

---

## Problem (QA, task 521)
`src/proxy.ts:65-66` treats every path outside `nonHubPrefixes` (`/auth/`, `/api/`, `/callback`, `/onboarding`, `/.well-known/`) as a hub route. So `/offline` (`src/app/offline/page.tsx`, outside `(hub)`, no auth guard of its own) redirects with 307 to `/auth/login` when signed out. The PWA precaches `/offline` at install time. Most users get the service worker on `/auth/login`, so their precached "offline" page is the login page HTML. When they're offline they see the login form, not "You're offline".

## Fix
- Let `/offline` through the proxy without a session. Use an exact match (`pathname === "/offline"`), not a prefix, so nothing like `/offline-x` opens up. Add a short comment in the style of the 488 note.
- Confirm `offline/page.tsx` reads no user data and needs no session (it should be static).
- No other proxy behaviour changes.

## Pass criteria
- Signed out: `/offline` returns 200 and renders "You're offline". `/dashboard`, `/projects` and another hub page still redirect to `/auth/login?returnTo=…`. `/auth/login` still loads.
- With a fresh signed-out context on `/auth/login` (a `pnpm build` + `next start` build): the precached `/offline` entry holds the offline page, not the login page. In DevTools offline mode, a navigation to a page that isn't cached shows the offline page.
- Signed in: `/offline` still renders, and hub pages work.
- `npx tsc --noEmit` and `pnpm build` (now `--webpack`) pass. No console errors.

## Process
1. Create the worktree. Report the plan (file:line). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify. Build and run `next start` on 3250-3299, PID to the manager. Leave the regenerated `public/` files alone; the manager excludes them from the commit.
4. Read-only against production data.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Implementation (2026-12-04, developer-2, plan approved)
- `src/proxy.ts:66-70` (+4/-1): `isHubRoute` adds `&& pathname !== "/offline"` (exact match), with a comment. Because `isHubRoute` also gates the change_password_required and mfa_pending redirects, /offline skips those too. That's accepted: it's a static page with no data. `offline/page.tsx` and the root layout read no session.
## QA (2026-12-04): PASS
- Fresh signed-out install on /auth/login: the precached `/offline` entry is the offline page ("You're offline"), not login. Offline navigation to uncached hub URLs (/customers, /projects/legacy, /orders, /dashboard) shows the offline page. Note: Playwright `setOffline` doesn't cut the service worker's fetches; QA aborted every request to simulate offline.
- Signed out: /offline 200; /offline-x, /dashboard, /projects and /desk/inbox 307 to login with returnTo; /auth/login 200. Signed in: /offline, /dashboard and /projects/legacy load, and /auth/login redirects to /dashboard.
- All 585/585 precache URLs return 200 (521 had one 307). No console errors.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

One condition and a comment in `src/proxy.ts`. Deviation (minor): /offline also skips the change-password and MFA redirects (accepted).

- tsc and `pnpm build` (webpack) pass. Signed-out curl: /offline 200 ("You're offline"); /offline-x, /dashboard and /projects 307 to login; /auth/login 200.
