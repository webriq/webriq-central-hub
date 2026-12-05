# 516: Desk inbox list and reply composer on phones

**Created:** 2026-12-03
**Priority:** MEDIUM (found by QA during 515; both pre-existing)
**Type:** UI / layout bug fix
**Status:** QA PASS 2026-12-03 (round 1). Committed to `allen-branch` in c0e99a6 (2026-12-03), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-inbox-list`, created from `allen-branch` (it has 515's inbox detail layout) before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
On a phone, staff can read every column of the Desk inbox list and tap every reply composer control.

## Problems found (QA, 2026-12-03, production read-only)
1. **Inbox list `/desk/inbox` clips columns at 360.** `_inbox-table.tsx:44` `GRID_COLS = "grid-cols-[170px_1fr_150px_150px_120px_130px_40px]"` inside a card that is `overflow-hidden` (`:58`): 850px of content in 293px. Account, Received, Status and Linked ticket are cut off and can't be reached (no scroll, no swipe). Only Contact and part of Subject show. The page itself does not scroll sideways. QA screenshot: `.playwright-mcp/qa515/inbox-list-360.png`.
2. **Reply composer tap targets below 44px at 360** (`[inboxId]/_reply-composer.tsx`): Cc 14x17, Bcc 20x17, toolbar buttons 28px, Cancel 66x32, Send 53x30.

## Notes
- Preferred fix for 1: below `md`, render each row as a stacked card (Contact + Received on top, Subject, then Account / Status / Linked ticket as small chips or a second line), keeping the whole row as the same link/click target it is now. Keep the grid table from `md` (or `lg` if `md` still clips; measure and report). An `overflow-x-auto` table is the fallback only if a stacked row is not practical; report the choice before implementing.
- Check `_inbox-index.tsx` (filters, header, pagination) at 360 too, and report anything else that clips.
- Fix for 2: `max-md:min-h-11` / `max-md:min-w-11` (or `max-md:size-11` for icon buttons) on Cc, Bcc, toolbar buttons, Cancel and Send. md+ unchanged.
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:` variants. Layout classes only; no behaviour, data or copy changes. If the stacked row needs JSX restructuring, keep the same data and handlers.

## Pass criteria
- `/desk/inbox` at 360/393/430: every column's value (Contact, Subject, Account, Received, Status, Linked ticket, row action) is visible or reachable; no horizontal page scroll; rows still open the conversation. 768/1024/1440: table as before (report any change at 768).
- Composer at 360/393/430 (opened with Reply, closed with Cancel; never focused or typed in): Cc, Bcc, toolbar buttons, Cancel and Send are >= 44px tall; no overflow. md+ unchanged.
- No console or hydration errors. `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass.

## Process
1. Create the worktree first. Investigate and report to the manager: file:line for each item and the plan (stacked row or scroll, breakpoint). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3250-3299 with `next dev --webpack`, PID to the manager. Read-only against production: don't focus or type in the composer, don't send, change status, assign, link or upload. Opening a conversation from the list is fine.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and plan (2026-12-03, approved by manager)
- List: `_inbox-table.tsx:44` GRID_COLS is ~850px minimum; card `:58` `overflow-hidden`. The row is a grid of separate links plus a Status `<select>` (writes on change) and a mail button, with no row click handler. Plan: one map, cells re-flow into a stacked card (Contact + Received / Subject + pills / Account, Status, Linked ticket, mail) below the breakpoint where the full grid fits with the sidebar expanded (expected `xl`; measured before final). Small muted field labels on the stacked layout only (approved). `_inbox-index.tsx` containers `px-4 md:px-8`; pagination wraps with 44px buttons below md.
- Composer: Cc/Bcc, toolbar (`_rich-text-editor.tsx:86-100`, wraps below md), Cancel and Send get 44px below md; the footer stacks below md. Recipient-chip remove buttons left alone.

## QA round 1 (2026-12-03): PASS
- List at 360/393/430: every value visible (Contact, Received, Subject, Account, Status, Linked ticket, mail); row content == row width; no page scroll; mail button 44x44 right-aligned on the last line; Status select 76x44 (not opened); pagination, search, retired toggle and page size 44px; Subject opens the conversation.
- Breakpoint confirmed: 768 stacked (card 427), 1024 stacked (683), 1280 grid with no clipping (949/949, 1fr = 77px), 1440 same grid as before.
- Composer at 360-430: Cc/Bcc 44x44, 6 toolbar buttons 44x44 (2 rows at 360, 1 row at 393+), Cancel 66x44, Send 53x44; never focused; md+ unchanged.
- No console or hydration errors.
- Nits, not fixed: Contact truncates without a title (also pre-existing in the grid); composer Cc/Bcc row leaves ~40px gap at 360; recipient-chip remove x 15x15 (left alone); Status filter trigger 114x32 at 360 (shared component).

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

Layout classes plus a JSX re-wrap in 4 files: the Status select and Linked ticket each sit in a wrapper div (still one grid cell at xl), and the stacked-only labels use a `STACKED_LABEL` constant. Same data, links and handlers. Deviation (minor): stack breakpoint is `xl`, not `md`, because the grid needs ~870px (measured, approved).
