# 507: New-message indicator uses brand orange

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** UI
**Status:** QA PASS 2026-12-02 (look-only on production). Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
The new-message (unread) indicator is the brand orange instead of its current colour.

## Notes
Find every unread/new-message dot or badge (sidebar, thread lists, desk inbox, comments). Use the brand orange already used elsewhere in the app; do not invent a hex. Static class lookups and `isDark` + `cn()` pairs per `CLAUDE.md`. Colour must not be the only indicator.

## Pass criteria
- Every unread indicator is brand orange in light and dark, at all widths.
- Contrast is readable and the indicator is distinguishable without colour.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-2 in `/Volumes/SSD_256/projects/worktrees/hub-dev2-unread-orange` (branch `dev2/unread-orange`, 3 files, +8/-8, class names only, nothing committed). Untracked `.next-dev-3250.log` in that worktree must not be committed.
- Brand orange is `#FB914E` (as the notification bell and dashboard dot already use), written `bg-[#FB914E]`, no new token. Changed: `_components/v2-hub-sidebar.tsx` (Desk Inbox count badge `bg-[#FB914E] text-[#471F02]`, folded-group dot), `desk/inbox/_inbox-table.tsx` (unread dot; "N new" pill `bg-[#FFEFE3] text-[#A94A0E]`), `desk/inbox/_inbox-index.tsx` (idle chip `bg-[#FFEFE3] text-[#A94A0E]` with orange dot; active chip `bg-[#FB914E] text-[#471F02]` with dark dot; orange hover and focus ring). Bell and dashboard dot unchanged. All aria-labels, sr-only text and counts kept.
- QA PASS: no blue unread indicators left in the sidebar or Desk inbox; active chip verified live at 360/393/430/768/1440 with no overflow. Contrast: badge 6.32, active hover 4.69. The first pill/idle-chip text `#B85512` measured 4.30, below AA, so it was darkened to `#A94A0E` (5.09 on `#FFEFE3`, 4.64 on hover `#FFE2CF`); I read the final diff myself, QA did not re-measure it live.
- **Not seen live:** the idle chip, row dot, "N new" pill, sidebar badge and folded-group dot, because the admin account has 0 unread threads and a seeded thread would be a production write. Checked by code reading and simulated class strings only.
- Follow-up: `#B85512` still appears in 28 other places in the codebase; other blue elements in the inbox are generic UI (filters, focus rings, avatars), not unread indicators.
