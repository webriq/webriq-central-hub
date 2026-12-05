# 545: "Install the Hub" hint in the sidebar footer (phones)

**Created:** 2026-12-04
**Priority:** MEDIUM
**Type:** Enhancement (PWA)
**Status:** QA PASS 2026-12-04. Committed to `allen-branch` (2026-12-04), pushed. **Merged to `main` in PR #3 (bbba2f3), 2026-12-04.**
**Plan:** `_docs/plan/pwa-mobile-install-2026-12-04.md` (Task B, decision 5.3: sidebar footer).
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-pwa-install-hint`, created from `allen-branch` before touching any file. `.env.local` is symlinked, never copied.

---

## Problem
Nothing in the Hub tells people they can install it. iPhone has no install prompt at all (only Share → Add to Home Screen); Android Chrome fires `beforeinstallprompt`, which we never use.

## Fix
- A small, dismissible "Install the Hub" item in the **sidebar footer** (`src/components/hub/hub-sidebar.tsx`, near Minimize — check how the sidebar renders on phones (drawer?) and put it where phone users will see it).
- Show it only when **all** are true: signed in (it's in `(hub)`), on a phone/tablet-sized or touch device, not already installed (`matchMedia('(display-mode: standalone)')` false and `navigator.standalone` not true), not dismissed on this device.
- Behaviour:
  - Android/Chrome: listen for `beforeinstallprompt`, `preventDefault()`, keep the event; the item becomes an "Install app" button that calls `prompt()`. Hide it after `appinstalled` or once the user answers.
  - iOS Safari: no event exists — show one line "Tap Share, then Add to Home Screen" (lucide `Share` icon, no emoji).
  - Other browsers with no event: don't show it.
- Dismiss (×, `aria-label="Dismiss install hint"`) remembered per device in `localStorage`, wrapped in try/catch.
- Collapsed sidebar: icon only with a tooltip/aria-label, or hidden — report which.
- A small hook (e.g. `src/lib/pwa/use-install-prompt.ts`) for the event + standalone detection; UI stays in the sidebar file unless shared. `window`/`navigator` only inside effects (no hydration mismatch — render nothing until mounted).
- v2 styling: `isDark` + `cn()`, explicit light/dark pairs, no `dark:`, visible focus ring, hover state, `<button>`.

## Pass criteria
- Desktop 1440: nothing shows. Phone 360/393 (Chrome emulation): item shows in the sidebar footer, inside the sidebar, no overflow; dismiss hides it and it stays hidden after reload; Android path calls the prompt (can be checked with a dispatched fake `beforeinstallprompt` in DevTools); iOS UA shows the Share instruction; standalone mode hides it.
- No console or hydration errors. `npx tsc --noEmit` and `pnpm build` pass.
- Look-only against production data.

## Plan (developer-2, approved 2026-12-04)
- Brief correction: the live sidebar is `src/app/(hub)/_components/v2-hub-sidebar.tsx` (mounted by `v2-hub-shell.tsx:101`); `src/components/hub/hub-sidebar.tsx` has no importers and is left alone. The footer is the user card (avatar, name/role, Sign out); the collapse chevron is in the header.
- Phones: below md the sidebar is an off-canvas drawer (hamburger), never collapsed on phones.
- New `src/lib/pwa/use-install-prompt.ts` → `{ mode: "none"|"android"|"ios", install, dismiss }`; "none" until mounted; hidden when standalone, dismissed (`hub-install-hint-dismissed`), or not touch/small-screen (also gates the Android path, so desktop Chrome shows nothing).
- `InstallHint` strip between `</nav>` and the user card; Android "Install app" button, iOS Share instruction, × dismiss; sidebar's fixed-dark palette; ≥44px targets on phones. Hidden in the collapsed desktop rail.
- Report includes a DevTools snippet to fake `beforeinstallprompt` for QA.

## Review round (manager, 2026-12-04)
- Found: the listener attached in the sidebar's `useEffect`, so a real `beforeinstallprompt` fired before hydration would be missed and the Android hint would never show. The QA fake dispatch after mount would not catch this.
- Fixed: the event is captured at module level (`pending` + subscribers) and the hook reads it through `useSyncExternalStore`, whose server snapshot is "none". This also satisfies `react-hooks/set-state-in-effect`. eslint, tsc and build are clean. The server is now PID 34693 on 3263.
- Only a real Android device can prove the early-fire timing.

## QA (2026-12-04): PASS, 7/7 (localhost:3263, Danessa session, look-only)
1. Android (fake `beforeinstallprompt`, 360/393): the "Install app" strip appears, the click calls `prompt()` once and hides it, and `appinstalled` hides it.
2. iOS Safari UA shows the Share line. The CriOS UA shows nothing.
3. Dismiss: × sets `hub-install-hint-dismissed=1` and the hint stays hidden after reload. Removing the key brings it back.
4. Standalone: simulated with an init script, because Chrome 158 ignores the CDP display-mode override. Both `display-mode: standalone` and `navigator.standalone` hide it.
5. Desktop at 1440 with a mouse shows nothing, even after the fake event. The collapsed rail shows nothing.
6. Fit: the strip is 0..264 inside the drawer. The × is 44×44 and the button 192×44. Focus rings are visible (2px #3B82F6).
7. No hydration or app console errors.
- Open: the early-fire timing can only be proven on a real Android device. `innerWidth < 1024` is read per snapshot, with no resize subscription, which is fine for phones.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

2 files: a new hook, `src/lib/pwa/use-install-prompt.ts`, which captures the event at module level and is read through `useSyncExternalStore`, plus the strip in `v2-hub-sidebar.tsx`. Deviation (minor): the brief named `src/components/hub/hub-sidebar.tsx`, which has no importers, so the live `v2-hub-sidebar.tsx` was used. The manager fixed one stale header comment ("runs inside effects") at commit.

## Process
1. Create the worktree. Report the plan (where in the sidebar, how phones see the sidebar, the hook API, collapsed behaviour). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, `next start` (production build, so the SW and install events behave) on 3250-3299, PID to the manager.
4. Report: worktree, branch, `git diff --stat`, what was checked. Exclude regenerated `public/sw.js`/workbox files. No commit, push or PR.
