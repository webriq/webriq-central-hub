# 542: Desk inbox hydration error #418 (dates formatted without a time zone)

**Created:** 2026-12-04
**Priority:** MEDIUM (every production `/desk/inbox` page throws it; Allen approved the fix)
**Type:** Bug fix
**Status:** QA PASS 2026-12-04 (round 2). Committed to `allen-branch` in 01bb468 (2026-12-04), pushed; PR not opened yet (lands in PR #2).
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-inbox-hydration`, created from `allen-branch` (75889f4) before touching any file. `.env.local` is symlinked, never copied.

---

## Problem (QA, PR #1 production check round 2)
Every production `/desk/inbox` page (list and conversation) logs React hydration error #418 (text content mismatch). The cause: dates are formatted with `Intl.DateTimeFormat` and **no `timeZone`**, so the server render (UTC on Vercel) and the browser render (the viewer's local time) differ.
- `src/app/(hub)/desk/inbox/_inbox-table.tsx:38` `formatFullDateTime`
- `src/app/(hub)/desk/inbox/[inboxId]/_conversation-thread.tsx:70` `formatDateTime`
- Probably more in the same area (ticket detail side panel: Created, Resolved, SLA Due, First Response; `/desk/tickets`). Find them all within `/desk/*`.

The pages still work; React re-renders on the client. But the error hides real problems and costs a re-render.

## Fix
- Decide the displayed time zone and report it before coding. Options:
  - (a) Keep the **viewer's local time** (today's intent): render the formatted date only on the client (a small shared `<LocalDateTime iso=… format=… />` that renders a stable placeholder or the ISO on the server and the formatted value after mount, or `suppressHydrationWarning` on the text element only).
  - (b) A fixed zone (e.g. `Asia/Manila`) on both server and client.

  The manager's default is (a), so times keep matching each viewer's clock. Report if the codebase already has a helper for this (grep for `timeZone`, `suppressHydrationWarning`, `toLocale`) and reuse it.
- Apply it to every date in `/desk/inbox` and `/desk/tickets` that's rendered on the server. No layout change: the placeholder must not shift layout (same width class / `tabular-nums`).
- If other hub pages have the same bug, list them in the report but don't fix them in this task.

## Pass criteria
- `/desk/inbox` (list), a conversation, and `/desk/tickets`: no hydration error #418 or any other console error. Checked with a browser time zone that differs from UTC (e.g. Asia/Manila), at 360 and 1440.
- Dates show the same text as before for the viewer (same format, local time). Layout is unchanged (515-517 results hold).
- `npx tsc --noEmit` and `pnpm build` pass.

## Implementation (developer-1, plan approved: option a)
- New `src/components/local-date-time.tsx` ("use client"): `LocalDateTime` plus the presets `DATE_TIME_FULL` and `DATE_TIME_SHORT` (the exact former options). The server snapshot and hydration format in UTC; after mount it formats in the viewer's local time (`useSyncExternalStore`).
- Used in `_inbox-table.tsx` (title kept), `_conversation-thread.tsx`, `_ticket-detail.tsx` (6 dates) and `_filed-issues-table.tsx` (Responded/Created, existing titles kept). `formatDue` is untouched (it builds the date from local parts, so it's the same in every time zone).
- **Same pattern, not fixed (candidates for a later task):**
  - `desk/stackshift-outbox/_outbox-index.tsx:43`, `desk/stackshift-parity/_parity-view.tsx:34`, `desk/stackshift-stepdown/_stepdown-view.tsx:31` (`toLocaleString(undefined, …)`).
  - About 38 files outside desk: customers `client.tsx`, status-report cells, project calendar/detail views, wiki panels, `pm-dashboard`, `users/_user-row`, orchestration, projects-old, `home-tab`, `save-indicator`. Mostly client components; not verified as rendered on the server.

## QA round 1 (2026-12-04): #418 fixed; FAIL on one styling regression
- Browser time zones (local server in Asia/Manila): #418 count, baseline → fix, was 6 → 0 in UTC, 6 → 0 in America/New_York, and 0 → 0 in the Asia/Manila control. No other console errors. No page scroll at 360.
- Text after mount matches the baseline exactly: inbox 15/15 cells (text, title, font), conversation 9/9, tickets every date cell. No new titles.
- FAIL: on /desk/tickets the null Responded "—" lost its span (`LocalDateTime` dropped `className` for the fallback), so it shows 16px Inter instead of the 11px mono grey. Sent back: wrap the fallback in the span when `className` is set.

## Round 2 and result (2026-12-04): PASS
- Fix: `local-date-time.tsx` wraps the null fallback in `<span className>` (no title) when `className` is set; otherwise it stays bare text.
- QA PASS:
  - /desk/tickets: all 20 unanswered Responded "—" cells are the baseline span (11px JetBrains Mono, rgb(95,106,136), no title) at 1440 and 360, in UTC and New York.
  - `_ticket-detail` "-" values are still bare text.
  - #418 is 0 in both time zones, with no other console errors.
  - The round-1 text matches still hold.
- The merged allen-branch (542 on top of f451207) passes `npx tsc --noEmit` and `pnpm build` (webpack, PWA step present).

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-04

5 files: one shared client component, with the 4 local formatters replaced by it. Same output text, no layout change. Deviation (minor): the existing `title`s on /desk/tickets are kept through `withTitle`. The same-pattern pages are listed above as candidates and aren't fixed here.

## Process
1. Create the worktree. Report every affected file:line, the chosen option and any helper you'll reuse or add. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 (`next dev --webpack`), PID to the manager.
4. Look-only against production data: opening threads that are already read is fine. Don't focus the composer, send, change a status or mark anything read or unread.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.
