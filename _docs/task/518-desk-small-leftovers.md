# 518: Desk small leftovers (Cc/Bcc gap, tickets filters on phones, Account title)

**Created:** 2026-12-03
**Priority:** LOW (cosmetic and tap-size leftovers from 516/517 QA; Allen asked for them)
**Type:** UI polish
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in 411dd64 (2026-12-03), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-desk-leftovers`, created from `allen-branch` (it has 515-517) before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
Close the last Desk phone-width leftovers.

## Items
1. **Reply box: empty space above Cc/Bcc at 360-430.** With a long recipient (e.g. "sarah.molegraaf@keelerbrassco.com") the chip fills the To row, the empty To input wraps onto its own line, and Cc/Bcc sit in a separate block below it: ~56px from the chip bottom to the Cc text (QA 517). A class-only fix wasn't enough. **A small JSX restructure is allowed** (`[inboxId]/_reply-composer.tsx`, `RecipientRow` and the Cc/Bcc container around :163-190), e.g. render the Cc/Bcc toggles inside the To row next to the input below `md`, or on the input's line. Same state, handlers and recipients; md+ unchanged. Keep 517's chip "×" hit area and the 12px row gap (no overlap with a neighbouring chip or the input).
2. **Tickets page filters under 44px at 360** (`/desk/tickets`): Due date 139x32, Assignee 123x32, Project 111x32 (Status was fixed in 517). Find where each trigger lives (`desk/tickets/_filed-issues-index.tsx`; Assignee may come from `projects/_shared/_assignee-multi-select.tsx`, which other pages share). Add `max-md:min-h-11` to each trigger. If a trigger is shared with other pages, report which pages before changing it; the change is still fine if it is `max-md:` only and those pages are checked.
3. **Inbox list Account cell has no tooltip** (`desk/inbox/_inbox-table.tsx` ~:118, `{t.accountName ?? …}`). Add `title` with the account name (none when empty / "—").

## Notes
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:` variants. No behaviour, data or copy changes.

## Pass criteria
- Reply box at 360/393/430 (opened with Reply, closed with Cancel; never focused or typed in) on `/desk/inbox/ef75d61f-390d-44cd-90c8-a530c2c82edd` (long recipient): the gap from the chip bottom to Cc/Bcc is clearly smaller than 56px; Cc/Bcc still 44px; chip "×" hit box still clears neighbours; no overflow. 768/1440 composer unchanged.
- `/desk/tickets` at 360/393/430: Status, Due date, Assignee and Project triggers ≥44px tall; md+ unchanged; any other page using a changed shared trigger is unchanged at md+ and fine at 360.
- Inbox list: Account has `title` at 360 and 1440.
- 515-517 results still hold; no console or hydration errors. `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass.

## Process
1. Create the worktree first. Report file:line and the plan for each item (for item 1, the restructure you propose). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3250-3299 with `next dev --webpack`, PID to the manager.
4. Read-only against production: don't focus or type in the composer, don't click a chip "×", don't open or change any Status select or filter that writes, don't send, link, retire, assign or upload. Opening filter dropdowns that only filter the view is fine.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and plan (2026-12-03, approved by manager)
1. `_reply-composer.tsx`: RecipientRow gets an optional `trailing` node, the last child of its chip/input flex-wrap row. The Cc/Bcc buttons move into a `CcBccToggles` component (same state and setters), rendered as the To row's `trailing` with `md:hidden`. The existing block (:172-191) becomes `max-md:hidden`, so md+ is unchanged. 517's `max-md:gap-y-3` and the chip "×" hit area are kept. Expected gap ~27px (was ~56).
2. Due date, Assignee and Project come from the shared `src/components/list-filters/` (`due-date-filter.tsx`, `searchable-multi-filter.tsx`, `list-filter-bar.tsx`), used only by `/desk/tickets` and `/dashboard/tasks`. `max-md:min-h-11` on the triggers, the applied Due date main button and its prev/next/clear icon buttons (`max-md:min-w-11` too), and the Clear filters pill. Popover rows unchanged. QA checks both pages.
3. `_inbox-table.tsx:118`: `title={t.accountName ?? undefined}`.

## QA round 1 (2026-12-03): FAIL, sent back
- PASS: Cc/Bcc gap 27px at 360-430 (was 56), toggles 44x44 on the input's line; chip "×" hit box clears the toggle line by 2px; Cc/Bcc reveal leaves nothing behind (`empty:hidden`); md+ composer unchanged. All filter triggers 44px below md on /desk/tickets and /dashboard/tasks, 32px at md+. Account title correct (none on "-"). 515-517 still hold; no console or hydration errors.
- FAIL: the applied Due date pill grew to 322px (three 44px icons) and overflows its bar at 360 on /desk/tickets (285px bar, page scrolls ~5px) and /dashboard/tasks (295px bar, +27px); 393 overflows the bar by 4px.
- Added to round 2 (pre-existing, same phone pass): /dashboard/tasks at 360 scrolls sideways 14px in the empty state because of its pagination row.

## Round 2 and result (2026-12-03): PASS
- Fix: Due date wrapper and pill `max-md:max-w-full min-w-0`; main button `max-md:min-w-0 flex-1` with a truncating label and `title`; icons `max-md:min-h-11 min-w-9` (36x44). `/dashboard/tasks` pagination row `max-md:max-w-full max-md:flex-wrap` (`_all-tasks-index.tsx:161`).
- QA PASS: the applied pill fits its bar exactly at 360 on /desk/tickets (285px) and /dashboard/tasks (295px), the label ellipsises with a title; 393/430 show the full label; Overdue and No due date fit; no page scroll in any state. /dashboard/tasks empty state at 360 no longer scrolls (main 359/359, pagination on 2 lines). 768/1440 unchanged. Round 1 passes hold; no console or hydration errors.
- Not in scope: /dashboard/tasks pager arrows are 28px.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

6 files. One small JSX restructure (`CcBccToggles` + RecipientRow `trailing`, same state and handlers, md+ markup unchanged); everything else is classes and `title` attributes. Shared `src/components/list-filters/` changes are `max-md:` only (checked on both pages that use it). Deviation (minor): the `/dashboard/tasks` pagination fix was added in round 2.
