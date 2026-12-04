# 552: Wiki working copy follow-ups (from 408)

**Created:** 2026-12-04
**Priority:** LOW
**Type:** Enhancement
**Status:** QA PASS 2026-12-04. Committed to `allen-branch`, waiting for the next PR. **Migration 198 written, not applied**: apply after 197, each as one transaction.
**Source:** the deviations accepted in 408 (`_docs/task/408-wiki-publish-gated-edits-working-copy.md`, Implementation).

## Scope
1. **Presence:** `wiki_page_draft_holders()` returns `saved_at`, so the presence bar shows "has saved changes" vs "editing (autosave only)".
2. **History:** the editor's own private working saves (`wiki_page_working_saves`) are listed in the History panel, tagged "Saved (private)", with Restore into the working copy. Owner-only, never visible to others.
3. **Proposal only:** should autosave after an explicit Save stop changing the working copy (a separate scratch), so Publish publishes only what was explicitly saved? Cost and recommendation; nothing is built without approval.

## Migration
Migration 197 is committed but not applied. The plan proposes a new 198 or amending 197, with the trade-off; the manager decides. Either way it stays written, not applied (Allen applies), with the missing-schema fallback.

## Pass criteria
- Presence shows the new state only for rows with `saved_at`.
- No user sees another user's private saves. Checked with RLS on a local Postgres, plus a code read.
- `npx tsc --noEmit` and `pnpm build` (webpack) pass. No production writes.

## Plan decision (manager, 2026-12-04)
- **Migration:** a new `198_wiki_draft_holders_saved_at.sql`, not an amend to 197. 197 is already pushed and QA-passed, and the holders RPC lives in 151/152. It drops and recreates `wiki_page_draft_holders()` with `saved_at`, restoring 152's security definer, search_path, visibility check and grant.
- **(a) and (b) approved.** (b) uses new owner-only session routes `GET …/working-saves`, `GET …/working-saves/[saveId]` and `POST …/working-saves/[saveId]/restore`, and a "Your unpublished saves" group in History. No new SQL is needed for (b).
- **(c) deferred:** a separate autosave scratch, about 1–1.5 days. Revisit after 197 and 198 have been applied and used for a while. Nothing for it goes into 198.

## Implementation (developer-1, 2026-12-04)
- **(a) Presence:** `198_wiki_draft_holders_saved_at.sql` drops and recreates `wiki_page_draft_holders()` with 152's body plus `saved_at` (security definer, search_path, role gate, draft-visibility check and grant all kept). The GET route maps `saved_at ?? null`. The presence bar says "has unpublished changes" when it's set, and "has unsaved draft changes" otherwise.
- **(b) History:** new owner-only session routes `GET …/working-saves`, `GET …/working-saves/[saveId]` (content plus the previous save as the diff baseline) and `POST …/working-saves/[saveId]/restore` (`wiki_save_working_copy(…, 'restore')`, no broadcast).
  - The History panel's "Your unpublished saves · only you" group appears only when the list isn't empty. It offers "Compare with published" and "Restore into my changes".
  - With the table missing, the list returns `[]`.
- **(c)** Not built (deferred).

## QA (2026-12-04): PASS 4/4
1. **Fallback, look-only on production data:** the working-saves list returns `[]`, History shows no private group, the page GET is unchanged, 0 errors.
2. **Signed out:** list, detail and restore → 401.
3. **Independent SQL:**
   - 198 applies twice cleanly.
   - `saved_at` is true for an explicit save and false for autosave.
   - The output stays metadata-only, and the non-holder view is byte-identical before and after.
   - Definer, search_path and ACL are kept. A hidden draft page shows 0 holders.
   - Role cases: hr sees holders; client and a missing uid see 0.
   - Working-saves RLS isolation holds.
4. **Security code read:** session client only, `user_id = caller` on every query, 404 for another user's id, no broadcast.

**Fixed after QA:** 198 applied without 197, statement by statement, would drop the holders function and then fail. 198 now runs in `begin; … commit;` with a guard that raises "Apply migration 197 before 198" before the drop. Re-tested: without 197 the guard fires and the function is kept; 197 then 198 (twice) is OK.
