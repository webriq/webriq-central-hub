# 512: Phone-width layout fixes (sidebar, Description card, customer page, New Project button)

**Created:** 2026-12-03
**Priority:** MEDIUM (found by QA during 506-511; all pre-existing, none caused by those tasks)
**Type:** UI / layout bug fix
**Status:** QA PASS 2026-12-03 (round 3). Committed to `allen-branch` in abee6d0 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
The hub's detail pages are usable at 360/393/430/768 widths with the sidebar in its default state. Today several pages collapse their content area to almost nothing on a phone.

## Problems found (QA, 2026-12-02/03, production read-only)
1. **Task and ticket detail pages: the Description card collapses.** The content area is a `flex gap-6` row with a fixed-width Details column. With the sidebar expanded (264px): the card is 0px wide at 360/393/430 and 120px at 768 (792px at 1440). The Tiptap editor ends up ~24px wide and tens of thousands of pixels tall; the Translate / Copy toolbar and Show original sit outside the card, off-screen (x=621 at 393). Both the `[classification]` and the `legacy` detail pages have this. Example pages: `/projects/stackshift-i/82159826-PROJ-01/tasks/8215982601-T0002`, `/projects/legacy/F250DE4B-PROJ-01/tasks/F250DE4B01-T0057`, and the ticket equivalents.
2. **Sidebar re-expands on every navigation** and squeezes the main area, so every page above is worse than it needs to be. The collapsed/expanded state should survive navigation (at least on phone widths it should default to collapsed or an overlay).
3. **Customer page (`/customers/[customerId]`)**: the main container is ~164px wide at 360.
4. **v2 "New Project" button** is cut off at 430.

## Notes
- Preferred fix for 1: stack the Description card and the Details column below `lg` (single column), full width. Details can sit under or above the description. Keep the two-column layout at `lg` and up.
- Preferred fix for 2: on phone widths the sidebar must not take layout width (overlay or off-canvas drawer); persist the user's collapsed choice across navigation on desktop. Check `v2-hub-shell.tsx` / `v2-hub-sidebar.tsx`. Task 508 (presence dots) and 507 (orange unread) also touch those files, and both are already merged into `allen-branch`, so start from that branch.
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:` variants. Scale values over arbitrary `[..px]`.
- Tap targets: buttons that appear at phone widths keep `min-h-11` below `md`.
- Do not change behaviour, data or copy. Layout classes only, unless a small state change is needed for item 2 (report it first).

## Pass criteria
- At 360, 393, 430 and 768, with the sidebar in its default state, on a task page and a ticket page in both `[classification]` and `legacy`: the Description card is full width (>= viewport minus gutters), the editor reads normally, the Translate / Copy toolbar and Show original are fully inside the viewport and tappable (>= 44px tall below `md`), and there is no horizontal page scroll.
- Customer page at 360: the main container uses the available width; no content cut off.
- v2 "New Project" button fully visible and tappable at 360/393/430.
- Navigating between two pages does not re-expand a sidebar the user collapsed (desktop), and the sidebar never covers or squeezes content at phone widths.
- 1440 is visually unchanged (QA compares before/after screenshots).
- No new console errors. `npx tsc --noEmit` and `pnpm build` (keeps `--webpack`) pass.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: `npx tsc --noEmit`, `pnpm build`, browser check at 360/393/430/768/1440. Read-only against production: don't focus or type in the description editor (it autosaves on blur), no uploads, no edits.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## QA round 1 (2026-12-03)
- First server (Turbopack dev) returned 500 on every page (next/font/google). Restarted as `next dev --webpack` on 3202. Always start dev servers with `--webpack`.
- PASS: detail cards 320/353/390 at 360/393/430, Description above Details, toolbar 44px; closed drawer is zero-width, inert and not tabbable; Esc/backdrop/close control return focus; nav link closes it; 507 Desk dot and 508 Online dot render in the drawer; desktop collapse persists across reloads (~430ms expanded frame in dev); 768 stacks; customer page 349 at 360; projects listing buttons wrap and are 44px tall.
- FAIL, sent back: (1) focus doesn't enter the drawer on open; (2) header input pill 98px at 360 and header overflow at 640-768 (768 pre-existing). Decided: hide the pill below sm (Ops Chat button opens the same chat), `flex-1 min-w-0 max-w-85` from sm up, breadcrumb truncates. Tidy: customer page inner `p-6` doubles the padding at 360.
- Follow-ups, not in 512: projects listing rows (`_project-row.tsx`) overflow main at 360 (369 vs 349) and 768 (849 vs 493); header icon buttons are 30px (below 44) on phones.

## Rounds 2-3 and result (2026-12-03)
- Round 2: focus fixed (no visibility transition on open, focus in rAF). Header overflow fixed, but the pill's text field was 56/15/112px at 640/768/1024. Customer page inner `p-0 sm:p-6`.
- Round 3: pill `hidden lg:block shrink-0 lg:w-60 xl:w-85`, ⌘K hint `hidden xl:inline`, breadcrumb truncates; right controls `max-sm:ml-auto`; drawer transitions `translate` (Tailwind v4 `-translate-x-full` sets the CSS `translate` property, not `transform`); Ops Chat (`ops-chat.tsx`) is a full-screen overlay below sm with 44px Close/Send, 400px at sm+ as before.
- QA PASS round 3: no header overflow 360-1440; text field 163 at 1024-1279 and 226 at 1280+; drawer slides both ways (~150ms); Ops Chat full width at 360/393; detail card 320 at 360, 792 at 1440 unchanged; customer cards 327 at 360; no console or hydration errors.
- Accepted edge case: with the drawer open, ⌘K opens Ops Chat on top of it (keyboard only; Esc closes both).
- Behaviour changes to know: on phones the header search pill is gone (use the Ops Chat button), the breadcrumb is hidden below sm, and the pill shows only from lg. The sidebar's collapsed state is stored in localStorage `hub:sidebar-collapsed`.
- Not verified: client role, Test User.
- Follow-ups (not tasked): `_project-row.tsx` overflow at 360/768; header icon buttons 30-38px below md.
