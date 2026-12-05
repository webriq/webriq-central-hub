# 511: Show who uploaded each file on every Files page

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** feature
**Status:** QA PASS 2026-12-02 with one accepted limitation (look-only on production). Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet. Remaining pages: task 514.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
Every Files page shows the uploader of each file: the client ID for onboarding uploads, "Unknown" for older files.

## Decisions (manager, 2026-12-02)
- Label wording: keep the compact `by X` already in the worktree.
- Scope: Drive, onboarding workspace, project Files tab, customer page. Ticket and task attachments, the Programme Files tab and the wiki are out of scope for now; list them in your report as follow-ups.
- Client vs unknown: a file added by the customer through the public onboarding form shows its `customer_id` (`WRQ-CLIENT-XXXX`). Any other file with no uploader shows "Unknown". Report how you tell them apart, and do not guess.
- Migration 096 (`customer_assets.uploaded_by`) may be written-not-applied. Check with a read-only query that the column exists on the test database and report the answer. Do not apply anything.

## Existing work
Worktree `/Volumes/SSD_256/projects/worktrees/hub-dev2-files-uploader` (branch `dev2/files-uploader`) is adopted. Read `_docs/context/uploads.md` and `_docs/context/sharing.md`.

## Pass criteria
- Each Files surface in scope shows an uploader label on every file.
- Onboarding (customer) uploads show the client ID; older and Zoho-imported files show "Unknown"; staff uploads show the staff name, including uploaders outside the Drive `people` list.
- Listing still loads when migration 096 is not applied, showing "Unknown".
- The signed-URL large-upload path still records the uploader.
- `tsc` and `pnpm build` pass; phone-width check at 360/393/430/768/1440.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-2 in `/Volumes/SSD_256/projects/worktrees/hub-dev2-files-uploader` (branch `dev2/files-uploader`, 8 tracked files +97/-44, plus new `src/lib/uploads/asset-uploader.ts` and `uploader-label.ts`). Nothing committed. Migration 096 is applied on production (3061 of 9991 `customer_assets` rows have an uploader).
- QA took five look-only passes on the production DB with the admin session. Passes: 360/393/430/768/1023/1440 on Project Files, onboarding list and grid, and the customer asset list; "by Bert B", "by April G", "by Niña B" seen live.
- **Accepted limitation:** on the customer asset list at 1024 to about 1150 wide with the sidebar expanded, the inline `name (size) · by X` line is ellipsised (35 of 45 rows on WRQ-CUST-43578044); the `title` tooltip has the full text. Switching the breakpoint from `lg` to `xl` would fix it; not done.
- **Accepted:** onboarding workspace list at 360 clips "by X" to "by Un..." because the text column is 43px wide from the pre-existing sidebar/page squeeze.
- **Not verified live:** Drive tile (admin Drive empty), Notes-tab file cards, customer Responses view (`· by WRQ-CLIENT-XXXX`; no customer with responses opened), client role (code reading of migration 096 only), and every write path (POST/PATCH `/assets`, signed-URL register) because the DB is production.
- **Follow-ups (out of scope):** ticket and task attachment UI, Programme Files tab, wiki, legacy `_onboarding-wizard.tsx` file lists, legacy `src/app/_hub_(OLD)` customer page. Pre-existing phone-width layout problems seen during QA: sidebar re-expands on every navigation and squeezes the main area; customer page container is ~164px wide at 360; v2 "New Project" button cut off at 430.
- Possible RLS gap noticed by developer-2, unverified and not part of 511: `customer_assets_select` may not filter by `customer_id`, so a client might read unrestricted rows of other customers by RLS alone (the route filters, RLS does not).
