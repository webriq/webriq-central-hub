# 515: Desk inbox conversation page on phones, and attachment tile width at md

**Created:** 2026-12-03
**Priority:** MEDIUM (found by QA during 514; both pre-existing, not caused by 514)
**Type:** UI / layout bug fix
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in f90ae94 (2026-12-03), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-inbox-layout`, created from `allen-branch` (it has 512/513's shell and 514's attachment label) before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
The Desk inbox conversation page is readable at phone and tablet widths, and attachment tiles leave room for the file name at md widths.

## Problems found (QA, 2026-12-03, production read-only)
1. **Desk inbox conversation page (`/desk/inbox/[inboxId]`) collapses its thread column to ~30px at 360-768.** The side-by-side layout keeps the side panel at full width and squeezes the message thread. Same pattern 512 fixed on task/ticket detail pages. Example page: `/desk/inbox/ef75d61f…` (the one QA used in 514 round 1; take the full id from the inbox list). Layout lives in `src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx` / `page.tsx` (confirm).
2. **Attachment tiles ~90px wide at 768.** `grid grid-cols-2 sm:grid-cols-4 gap-3` (task/ticket `_task-attachments.tsx` / `_ticket-attachments.tsx` in both `[classification]` and `legacy`, and the inbox `_attachments-tab.tsx`) gives 4 columns from sm, so at 768 with the sidebar in flow the file name shows 2 characters + "…". The "by X" label (514) fits but the name doesn't.

## Notes
- Preferred fix for 1: stack the thread and the side panel below `lg` (single column, thread first, full width), keep the two-column layout at `lg`+, as 512 did (see `_docs/task/512-phone-width-layout-fixes.md`).
- Preferred fix for 2: fewer columns until there is room (e.g. `grid-cols-2 lg:grid-cols-4`, or `md:grid-cols-3`), applied the same way everywhere the tile grid is used, including comment attachment grids if they use the same classes. Pick one rule and report it.
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:` variants. Scale values over arbitrary `[..px]`. Tap targets `min-h-11` below `md`.
- Layout classes only. No behaviour, data or copy changes.

## Pass criteria
- Inbox conversation page at 360/393/430/768: thread column uses the available width (>= viewport minus gutters), messages and the reply composer readable, side panel stacked under/over it, no horizontal page scroll. 1024/1440 visually unchanged.
- Attachment tiles at 768: file name shows a meaningful part of the name (not 2 characters), label "by X" still visible; 360/393/430 2 columns as now; 1440 unchanged or close (report any change).
- No console or hydration errors. `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass.

## Process
1. Create the worktree first. Investigate and report to the manager: file:line of the layout for each item, and the plan. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 with `next dev --webpack`, PID to the manager. Read-only against production: do not type in or focus the reply composer, do not send, assign, change status or upload.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and plan (2026-12-03, approved by manager)
- Inbox page: `_ticket-detail.tsx:430` `grid grid-cols-[280px_1fr]` leaves the thread ~30px. Plan: `grid-cols-1 lg:grid-cols-[280px_1fr]`, thread first below lg (order classes), container `:422` `px-4 sm:px-8`; check message bodies and composer for overflow at 360.
- Tiles: 11 grid lines in 7 files use `grid grid-cols-2 sm:grid-cols-4 gap-3` (inbox tab, task/ticket attachments in both route trees); comment grids render through `_shared/_attachment-grid-tile.tsx:214`. Rule: `grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3` (lg detail cards are ~330px, so 4 columns waits for xl). 1440 unchanged; 768-1279 goes from 4 to 3 columns.
- Out of scope: `projects-old/*`, the onboarding wizard, drive and `_hub_(OLD)` grids.

## QA round 1 (2026-12-03): FAIL, sent back
- PASS: one column below lg (322/355/392 at 360/393/430), thread first, Properties below; 1024/1440 unchanged (280px panel left); a 600px table in an HTML body scrolls inside the body; composer 320px at 360 with no overflow; no page scroll; no console or hydration errors.
- FAIL: message header rows (`_conversation-thread.tsx:268-290`) overflow. Author name and date are `shrink-0`, no wrap. At 360 a customer row has 459px of content in a 130px row: the date is hidden and the delete control and "File a ticket" paint over the name. Also at 393-1024 (1024 is pre-existing). Fix: truncate the name with a title, wrap the date, keep the actions in flow.
- Tiles measured: 768 3 cols 124px (~8 characters, was 2); 1024 3 cols 105px (narrowest); 1280 4 cols 140; 1440 unchanged 180. Manager decision: `md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-4` so 1024 gets 2 wider tiles.
- Follow-ups (not 515): composer tap targets below 44px at 360 (Cc 14x17, Bcc 20x17, Send 53x30); the inbox list `/desk/inbox` at 360 clips Account/Received/Status/Linked ticket inside an `overflow-hidden` card (850px content in 293px), unreachable.

## Round 2 and result (2026-12-03): PASS
- Fix: MessageRow row and toggle flex-wrap; author name `min-w-0 truncate` with title; date `ml-auto shrink-0`; delete and "File a ticket" wrap in flow, 44px below md (`_thread-message-actions.tsx`). Tiles `grid-cols-2 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-4`.
- QA PASS: header row content == row width at 360/393/430/768/1024/1440 in default, expanded and collapsed states; full date visible in every row; chips visible; delete 44x44 and "File a ticket" 106x44 below md, 28px from md; 1440 rows unchanged.
- Tiles: 1024 2 cols 164px (full name; was 105px / 7 characters); 768 3 cols 124px; 1280 4 cols 140px; 1440 unchanged 180px; 360-430 2 cols. "by" label visible everywhere.
- Round 1 passes still hold; no console or hydration errors from the change.
- Not seen live: the name "…" (the longest sender wraps to its own line and fits). Nit: at 360 the staff rows wrap delete onto a third line (~97px tall).
- Open follow-ups: inbox list `/desk/inbox` clipping at 360; composer tap targets below 44px.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

Layout classes only in 9 files (no logic, data or copy changes). No `style={{}}`, `dark:` or arbitrary values added beyond existing ones. Deviation (minor): `_thread-message-actions.tsx` was touched for the 44px tap target, and the tile rule gained `lg:grid-cols-2` (manager decision after round 1).
