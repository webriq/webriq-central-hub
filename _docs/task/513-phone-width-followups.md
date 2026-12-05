# 513: Phone-width follow-ups from 512 (projects rows, header tap targets, chat over drawer)

**Created:** 2026-12-03
**Priority:** MEDIUM (open items from 512 QA, all pre-existing or edge cases; Allen asked for them to be assigned)
**Type:** UI / layout bug fix
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in abee6d0 (2026-12-03), pushed; PR not opened yet.
**Worktree:** builds on 512's uncommitted changes, so it stays in `/Volumes/SSD_256/projects/worktrees/hub-dev1-phone-layout`. `.env.local` is symlinked, never copied.

---

## Goal
Finish the phone-width pass: no sideways overflow on the projects listing, 44px header controls on phones, and the Ops Chat / drawer overlap removed.

## Items
1. **Projects listing rows overflow** (`_project-row.tsx`). At 360 main scrollWidth is 369 vs 349: the "Day 140 · ended Nov 13" span (`text-[11px] font-mono shrink-0 md:w-36`). At 768 (sidebar in flow, main 493) scrollWidth is 849: the md: fixed columns (`md:w-72` + `md:w-36` + `md:w-36` + `md:w-24`) exceed the space. Fix: let the date span shrink/truncate below md; move the fixed column widths up to lg or xl and wrap/stack below. 1440 unchanged.
2. **Header controls under 44px below md**: Timer 38x30, Notifications 30x30, Help 30x30, Open Ops Chat 32x32. Fix: `size-11 md:size-8` (or min-h/min-w 11 below md) like the hamburger; md+ unchanged.
3. **Ops Chat over the open drawer via ⌘K.** At 360 with the drawer open, ⌘K opens the chat on top while the drawer stays open (aria-expanded true). Fix: opening the chat closes the drawer (`setMobileNavOpen(false)` in the open-chat path / ⌘K handler), without moving focus to the hamburger.

## Not in scope (decided)
- Ops Chat Close/Send at 28/38px on desktop: unchanged desktop styling, left as is.
- The ~430ms expanded-sidebar frame on reload for users who collapsed it: accepted trade-off of the localStorage approach. A cookie/pre-hydration script is not worth it now.

## Pass criteria
- `/projects/stackshift-i` list view: main scrollWidth == clientWidth at 360/393/430/768/1024/1440; date text readable (truncation with ellipsis acceptable below md); 1440 visually unchanged.
- Header Timer, Notifications, Help and Ops Chat buttons ≥44x44 at 360/393/430; unchanged at md+; header still has no overflow at any width.
- At 360: drawer open, ⌘K → drawer closes and chat opens; Esc / Close still work.
- No console or hydration errors. `npx tsc --noEmit` and `pnpm build` pass. Dev server with `--webpack`.

## Process
1. Implement directly (the causes are known from 512 QA). Follow `CLAUDE.md`. Layout classes only, apart from item 3's one-line state change.
2. Verify: tsc, build, dev server on 3202 with `--webpack`, PID to manager and QA.
3. Read-only against production: no editor focus, no typing into Ops Chat. No commit, push or PR.

## Result (2026-12-03)
- Round 1 FAIL: the list date truncated at xl ("ended Nov …") with no tooltip. Fixed in round 2 by wrapping from xl and adding `title` on the merged Day span (`_project-card-parts.tsx`).
- Added during 513 (manager decision): Ops Chat focuses its textarea on open, Esc closes it, and Close/Esc return focus to the header Ops Chat button (`ops-chat.tsx`, `v2-hub-shell.tsx`). Opening the chat closes the phone drawer.
- QA PASS round 2: list main scrollWidth == clientWidth at 360/430/768/1280/1440 (1280 sidebar expanded: 1005/1005); date wraps to 2 lines at xl like before; grid view identical (red #C0392B ended/overdue, grey #5F6A88 in progress); header buttons 44px below md; ⌘K from the drawer closes it and focuses the chat; no console or hydration errors.
- Not tested: header input Enter path (would send a message), running-timer header width, client role, Test User.
- QA saw a Fast Refresh rebuild late in the run. Developer-1 confirmed no source file changed after the reported PID (newest mtime 12:26:20, diff --stat unchanged at 15 files +235/-79), so the QA result stands.
