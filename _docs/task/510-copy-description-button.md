# 510: Copy-description button on the task/ticket details page

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** UI
**Status:** QA PASS 2026-12-02. Bullet blank-line tidy done by developer-1 (throwaway check 4 PASS, tsc and build clean); bullets verified live during 509's live test 2026-12-03. Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
A button on the details page that copies the description to the clipboard.

## Notes
Copy plain text unless the manager says otherwise. Confirm with a `toast.*` (sonner). Use `navigator.clipboard` only inside the click handler, with an error toast if blocked. Lucide icon, aria-label, visible focus ring. Place it next to 509's translate button.

## Pass criteria
- Clicking copies the visible description and shows a confirmation.
- Empty description: button hidden or disabled.
- Works on tasks and tickets at all widths.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-1 in the shared toolbar of `_shared/_translate-description.tsx`, so it appears on all four pages. Copies plain text of what is displayed (translation if shown). Sonner toasts, Copy-to-Check icon for 1.5s, aria-label "Copy description" / "Copy translated description".
- QA clicked Copy once (classification task): 2,794 chars of plain text, no tags, bullets kept. Tap targets 44px below md, 32px at md+.
- Defect found: blank line between bullets. Fixed by developer-1: `</p>` before `</li>` dropped, `ul|ol` removed from block-end newlines; checked on 4 samples with a throwaway script. Not re-read live.
- Not live-tested: Copy click on the other three pages, the error toast, the translated-state copy, Retry size.
