# 508: Show users' online/offline status in real time

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** feature
**Status:** QA PASS 2026-12-02 with limits (single-session live check on production). Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
Show whether each user is online or offline, updating in real time, wherever users are listed or shown.

## Notes
Investigate first and report options. Supabase Realtime Presence on a shared channel is the likely route and needs no table. If a table or column is needed, the migration goes in `supabase/migrations/` written-not-applied and the code must degrade gracefully. Agree with the manager where it shows (member lists, assignee pickers, profile cards) before building. Test Users must not leak into everyone's presence (`src/lib/test-data.ts`). Clean up the channel on unmount and sign-out.

## Pass criteria
- Two sessions: sign in on one, the other sees online within seconds; close it, the other sees offline.
- No errors when Realtime is unavailable. Test-user rules respected.
- Works at phone widths; status is not colour-only.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-2 in `/Volumes/SSD_256/projects/worktrees/hub-dev2-online-status` (branch `dev2/online-status`; 10 tracked files, about +99/-50, plus new `src/components/presence/` with `presence-store.ts`, `use-online-status.ts`, `presence-provider.tsx`, `presence-dot.tsx`). No table, no migration. Nothing committed. Untracked `.next-dev-3251.log` must not be committed.
- Design: one `PresenceProvider` in `V2HubShell` (shell now takes `userId` from `(hub)/layout.tsx`), one Supabase Realtime Presence channel `hub-presence`, payload `{ userId }` only, per-tab key `userId:random`. Test Users use channel `hub-presence-test`, so real users and Test Users never see each other. Cleanup on unmount, `SIGNED_OUT` and `pagehide`. When Realtime is unavailable the status is "unknown" and no dot is drawn (never "offline"). Online is a filled green dot, offline a hollow grey ring, each `role="img"` with `aria-label` and `title`.
- Surfaces with a dot: share picker rows, assignee picker member rows, HR people table (only; opt-in via `presenceId`, which must be `hr_employees.profile_id`, NOT `hr_employees.id`), project members tab, sidebar user block (own status; the old hard-coded "Online" is gone), wiki avatars. Leave requests, calendar and who's-out show no dot.
- QA history: first pass FAIL because the HR table passed `hr_employees.id` instead of the profile id, so every dot read Offline. Fixed and re-tested PASS: exactly one Online row (the signed-in account), 31 Offline. A single session could not have caught this.
- QA PASS (look-only, production, Super Admin): surfaces above, wiki overlap/ring intact, offline mode (dots vanished after about 40 s, no "Offline" shown, back within 5 s), 360/393/430/768/1440, 0 console errors with the network up.
- **Not live-tested:** one user going online/offline for another (needs a second account; skipped by Allen), Test User channel isolation (code only), share picker rows and Drive share dialog (code-traced: ids are `profiles.id`), wiki presence bar, wiki info panel with 3+ contributors, client role, and a profile-less HR row (code path returns no dot).
- **Follow-ups:** the channel is PUBLIC, so anyone holding the publishable key could read the user IDs of online staff and could track a fake ID; a private channel needs `realtime.messages` RLS (migration written-not-applied). "Last seen" would need `profiles.last_seen_at`. Not covered: status-report assignee cell, Drive share dialog, header avatar, `_owner-collaborators-row.tsx`, access tab, list and board assignee stacks, picker trigger avatars, ticket and task detail avatars, dashboard. Backgrounded tabs may show offline after 30 to 60 s.
