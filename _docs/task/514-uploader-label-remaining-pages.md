# 514: Show the uploader on the remaining files pages

**Created:** 2026-12-03
**Priority:** HIGH (completes the owner's "every files page" item; 511 covered the main pages)
**Type:** UI (+ possibly a migration)
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in 6d5805e (2026-12-03), pushed; PR not opened yet. Comment attachment tiles, the 2-column comment grid, the system inbox row and the onboarding wizard are verified by code reading only (no production data / opening writes).
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev2-uploader-rest`, branched from `allen-branch` (it has 511's `asset-uploader.ts` / `uploader-label.ts`). `.env.local` is symlinked, never copied.

---

## Goal
Every place in the hub that lists files shows who uploaded each one, the same way 511 does: "by Firstname L", the client ID (`WRQ-CLIENT-XXXX`) where a client uploaded it through onboarding, and "by Unknown" when no uploader is recorded.

## Pages still missing the label (from 511's follow-ups)
1. Ticket attachments (ticket detail, `[classification]` and `legacy`).
2. Task attachments (task detail, `[classification]` and `legacy`).
3. Programme Files tab.
4. Wiki file attachments.
5. Legacy `_onboarding-wizard.tsx` file lists, and the legacy `src/app/_hub_(OLD)` customer page. If that old page is dead code (not routed), report it and skip it.

## Notes
- Reuse `uploaderByLabel()` / `shortUploaderName()` from `src/lib/uploads/uploader-label.ts` and the pattern in `asset-uploader.ts`. Read `_docs/context/uploads.md` (uploader-label rule).
- Some of these lists may read tables other than `customer_assets` (ticket/task attachment tables, wiki storage, email-ingest attachments). Find out for each whether an uploader is already recorded. If a table has no uploader column, a migration is needed: write it as the next free number, WRITTEN, NOT APPLIED, and the code must degrade to "by Unknown" (retry on Postgres `42703` / PostgREST `PGRST204`, as 511 does). Email-ingested attachments have no hub user: label them with the sender if it's stored, otherwise "by Unknown". Report the choice.
- Uploader names come through a join or lookup that respects RLS. No `adminClient` for reads.
- Write paths (recording `uploaded_by` on new uploads) are proven by code reading only. Production DB, no uploads.
- Layout: the label must not clip at 360/393/430 (512's layout is in `allen-branch`). Use a `title` tooltip when truncated.

## Pass criteria
- Each of the five places shows "by X" or "by Unknown" on every file row or tile, with the client ID where applicable.
- No page breaks when a needed migration is unapplied (graceful "Unknown").
- 360/393/430/768/1440: label visible or ellipsised with a tooltip, no horizontal scroll.
- `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass. No console errors.

## Process
1. Create the worktree first (from `allen-branch`). Investigate and report to the manager, per page: file:line, the data source, whether an uploader is recorded, whether a migration is needed, and the plan. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3250-3299 with `--webpack`, PID to the manager. Read-only against production.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and scope decision (2026-12-03)
- Ticket and task attachments (both page sets) read `attachments` (migration 025), which already has `uploaded_by` (FK to auth.users, set by every hub upload; null for Zoho imports). No migration. Names come from a separate non-fatal `profiles` lookup (no PostgREST embed, since the FK targets auth.users). IN, including comment attachments that use the same tile.
- Programme Files tab: none exists; the project's single Files tab already uses 511's FileTile. Covered by 511, SKIP.
- Wiki: no file attachment list (only embedded description images and PDF import staging). SKIP.
- `_onboarding-wizard.tsx`: live; reads `/api/customers/[customerId]/assets`, which already returns `uploader_name` (511). Type and render change only. IN.
- `src/app/_hub_(OLD)`: private folder, not routed, excluded in tsconfig. SKIP.
- Desk inbox email attachments (`entity_type='inbox_message'`): no hub uploader; label with the sender from the parent inbox message, else "by Unknown". IN, read-side only. Attachments copied from the inbox into a ticket keep the staff user who copied them.
- No migration needed; 196 stays free.

## QA round 1 (2026-12-03): no FAIL, partly unverified
- PASS live: legacy ticket F250DE4B01-TKT0001 attachment "by Niña B" at 360-1440; desk inbox ef75d61f attachment and thread chip "by sarah.molegraaf@keelerbrassco.com" (ellipsised, title); code reading of `uploaderNamesById()` (session client, empty map on failure); no console errors from 514.
- Not verified live (no data on production): "by Unknown" tile, comment attachment tiles, 2-column comment grid, system inbox row.
- Onboarding wizard not opened on purpose: opening it calls GET /assets/folders (provisions folders, backfills folder_id) and may auto-PATCH the Outcome Target status, which are production writes. Code reading only.
- Pre-existing, not 514: the desk inbox conversation page collapses its thread column to ~30px at 360-768 (same pattern 512 fixed on task/ticket pages). Follow-up candidate.
- Next: Allen runs a read-only SQL to list comment attachments and null-uploader attachments, so QA can check real URLs.

## QA round 2 (2026-12-03): PASS
- Allen's SQL returned 20 task attachments with no uploader across 10 projects. The pasted result had no comment attachment rows.
- 5 legacy task pages (F250DE4B01-T0070, 405AC41301-T0007, 405AC41301-T0024, C30DE6A502-T0009, 902592D001-T0162): every tile shows "by Unknown" (title "by Unknown") at 360/393/430/768/1440; label never clipped (118-162px, inside tile); long filenames ellipsise with a full-name tooltip; scrollWidth == clientWidth on all 25 checks; no console errors (font preload warnings only).
- "by X" next to "by Unknown" on one page not possible with this data; "by X" stands from round 1 (F250DE4B01-TKT0001 "by Niña B").
- All 5 pages had Comments(0): comment tiles and the 2-column comment grid remain code reading only.
- Nits, not 514: the Attachments tab count loads ~4s after the page ("(0)" then "(2)"); at 768 tiles are ~90px so filenames show 2 characters + "…" (tooltip has the full name). Possible follow-up for tile width at md.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

### What was built
Task and ticket attachment tiles (both page sets, including comment attachments) show "by X" / "by Unknown" through `AttachmentGridTile`'s new optional `uploaderName` (undefined = no label, null = "by Unknown"). The attachment and comment GET routes add `uploader_name` via `uploaderNamesById()` (one session-client profiles lookup, empty map on failure). A new tile from realtime triggers a list re-read so it gets its label. Desk inbox attachments use the email sender. The onboarding wizard's three file lists render `uploader_name` from the assets API.

### Deviations from plan
Minor: Programme Files tab, wiki and `_hub_(OLD)` skipped (no such list / not routed), as agreed in the scope decision. No migration.

### Standards check
Pass. No `any`, `console.log`, `style={{}}`, `dark:` or `adminClient` reads. The realtime re-read is repeated in the 4 parallel legacy/[classification] files, which already duplicate each other; left as is.
