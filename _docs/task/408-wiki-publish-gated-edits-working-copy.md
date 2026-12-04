# 408: Wiki — Edits to Published Pages Stay Private Until Published (Working Copy)

**Created:** 2026-09-30
**Priority:** MEDIUM
**Type:** feature
**Recommended Tier:** deep
**Status:** QA PASS 2026-12-04 (fallback + independent SQL check of 197). Committed to `allen-branch`, waiting for the next PR. **Migration 197 written, not applied** (Allen applies). The full browser flow is to be tested after 197 is applied.

---

## Overview

Task 407 hides *Draft pages* from other users. It does not change how a **published** page is edited: today every Save writes straight into `wiki_pages.content_html`, so a colleague's saved edit is instantly live for everyone; Publish only flips `status` and bumps `version`. The requirement: changes to a page are visible only to the editor until they Publish.

## Requirements

- [ ] Separate live content from the editor's working copy: a published page keeps serving its last-published `content_html`/`title`/`tags` to readers while Saves go to a per-editor (or per-page) working copy. Options to evaluate: (a) new `wiki_page_working_copies` table (one row per page+user, owner-only RLS, like `wiki_page_drafts` but *explicitly saved*, with history), (b) treat the latest `save`-kind row in `wiki_page_versions` as the working copy and keep `wiki_pages.content_html` = last published. Pick in the design step.
- [ ] Save writes the working copy (still conflict-checked); Publish promotes it to the live columns, bumps `version`, appends a `publish` snapshot.
- [ ] Editor UI: clear "Unpublished changes" indicator + Publish / Discard changes actions; readers/exports/search/diff/History resolve the right content.
- [ ] Decide multi-editor semantics (one shared working copy per page vs one per user) and how it interacts with task 402's `revision` optimistic-concurrency token and the presence/`page-saved` broadcasts.
- [ ] Restore (task 402) targets the working copy, not the live page.

## Out of Scope / Must-Not-Change

- Draft-page visibility (task 407); real-time co-editing (Yjs) stays deferred.

## Compatibility Touchpoints

- Touches `wiki_save_page`, `wiki_restore_revision`, `PATCH /api/wiki/pages/[pageId]`, every reader of `content_html` (doc panel, exports, diff, import), and `_use-wiki-editor.tsx`/`_use-wiki-draft.ts`. Needs its own migration (written, not applied).

## Acceptance Criteria

- [ ] Editor A saves changes to a published page; user B still sees the previously published content; A sees their changes with an "Unpublished changes" marker.
- [ ] A publishes → B sees the new content, `v{n}` bumps once.
- [ ] Discard drops the working copy; History reflects saves and publishes distinctly.

---

## Design (developer-1, 2026-12-04, design round; no code yet)
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-408-wiki-working-copy`, branch `dev1/408-wiki-working-copy`, from `allen-branch` b28e1dd.

### Data model
- **The working copy is the existing per-user draft row**, `wiki_page_drafts` (owner-only RLS, `base_revision`, holders RPC). About 70% of this is already built by 402/407.
  - A new nullable column `saved_at` marks an explicit Save. Null means autosave scratch.
  - A new table `wiki_page_working_saves` keeps private per-user save history (owner-only RLS, capped at 20 per user and page).
- **Rejected:** using `wiki_page_versions` rows. They are readable by all staff, so private edits would leak, and they would clutter the public History.
- **Scope:** only `status = 'published'` (and archived) pages. Draft pages keep writing live; they are already private to the creator under 407.

### Migration `197_wiki_working_copy.sql` (written, not applied; Allen applies)
- `wiki_page_drafts.saved_at`, plus the `wiki_page_working_saves` table and its index.
- `wiki_save_working_copy(...)` (security invoker): upserts the draft and adds a save row. It never touches `wiki_pages`.
- `wiki_publish_page(page_id, base_revision)` (security invoker):
  - promotes the caller's draft with a conditional `update … where revision = base`;
  - bumps `revision`, and bumps `version` only on a draft → published change;
  - inserts a `publish` snapshot, then deletes the draft;
  - raises `P0409` → 409 on a stale base.
- `wiki_restore_revision` on a published page writes a working copy (`kind = 'restore'`) instead of going live.
- `wiki_page_draft_holders()` also returns `saved_at`.

### Who sees which version
- **Everyone sees the live page:** page GET `contentHtml`, the doc panel, the TOC, and the public revisions.
- **The editor additionally gets `workingCopy` on GET** (own draft with `saved_at`). The doc panel, TOC, editor and the new side of the diff use it when the editor views their copy.
- **Exports:** whatever is displayed (D4).
- **Unaffected:** import (it creates draft pages), and MCP/AI/search, which don't read `wiki_pages` (verified by grep).

### Flows
- **Save on a published page:** PATCH → `wiki_save_working_copy` (no revision bump, no conflict). **Save on a draft page:** as today.
- **Publish:** new `POST /api/wiki/pages/[pageId]/publish { baseRevision }`. A 409 opens the existing conflict modal.
- **Discard:** the existing `DELETE …/draft`, which also deletes the working saves.
- **Editor UI:** an "Unpublished changes" badge with Publish, Discard, and a "View published / View my changes" toggle.
  - History merges in the editor's private saves, tagged "Saved (private)".
  - Others only see "has saved changes" in the holders list.
- **Realtime:** `page-saved` fires only on live writes (publish, draft-page saves, live restores). Presence is unchanged.

### Degradation while 197 is unapplied
- Routes catch `42883`/`42703`/`42P01` and fall back to today's live save. GET omits `workingCopy`, and the new controls are hidden.

### Decisions for Allen: all recommended options accepted by Allen, 2026-12-04
| # | Question | Recommended |
|---|---|---|
| D1 | One working copy per user, or one shared per page? | Per user |
| D2 | Rename Save to "Save changes" on published pages; show Publish only when a working copy exists? | Yes |
| D3 | Someone else published first: conflict modal or auto-merge? | Conflict modal |
| D4 | Exports while a working copy exists | What's displayed, with a toggle |
| D5 | Private saves retention | Cap 20 per user/page; prune on publish |
| D6 | Who may publish a published page | Any current writer (admin, super_admin, pm, developer), as today |
| D7 | Behaviour while 197 is unapplied | Fall back to today's live save |
| D8 | Admins can see others' working copies? | No (owner-only) |
| D9 | Migration number | 197 |
| D10 | `v{n}` bumps on every publish? | No: draft → published only, as today (399 rule) |

## Implementation (developer-1, 2026-12-04)
**Worktree:** `hub-dev1-408-wiki-working-copy`. 9 files changed (+369/−29), plus `supabase/migrations/197_wiki_working_copy.sql`, `api/wiki/pages/[pageId]/publish/route.ts` and `src/lib/wiki/working-copy.ts`. tsc and the webpack build pass.

**Built as designed:**
- PATCH sends content-only saves on published pages to `wiki_save_working_copy`. Moves and status changes stay live.
- New `POST …/publish`: 409 on a stale base or nothing to publish, 503 when 197 is missing.
- GET returns `workingCopy` and `workingCopySupported`.
- Draft DELETE also clears the private saves.
- The banner offers View published / View my changes, Discard and Publish.
- Export, TOC and the doc panel show whichever version is displayed.
- `page-saved` broadcasts only on live writes.
- A publish conflict reuses the compare modal.

**Verified by developer:**
- 197 applied twice to a local Postgres 17, with RLS, publish, conflict, cap, restore and draft-page cases.
- The fallback error codes were confirmed read-only against production (197 not applied there): `42703`, `PGRST205`, `PGRST202`.

**Deviations, accepted as follow-ups by the manager:**
- `wiki_page_draft_holders()` doesn't return `saved_at`, so presence doesn't say "has saved changes".
- History has no list of private saves (the table is filled, capped and pruned).
- Autosave and the working copy share one draft row. Edits after a Save autosave into the working copy, so Publish publishes what "View my changes" shows.

**Not yet testable:** the full browser flow needs 197 applied, which Allen does. Until then production runs today's live-save fallback.
**Docs to update after QA:** `_docs/context/wiki.md` (a 197 section).

## QA (2026-12-04): PASS 4/4
1. **Fallback on production data** (local :3208, Danessa, look-only; Save never clicked): a published page GET returns `workingCopySupported:false`, `workingCopy:null`. No banner, the button reads "Save", 0 console or hydration errors.
2. **Signed out:** `POST …/publish` → 401.
3. **Independent SQL check of 197** on QA's own local Postgres 17:
   - Applied twice, plus a third time over data: no errors.
   - QA's own cases: live row byte-identical after a working-copy save; RLS isolation (read, update, delete, forged insert); autosave can't publish; stale publish is atomic; two users (A's publish keeps B's copy, B's rebase works); restore into the working copy; a hidden draft page gives P0404; client and hr get 42501; the 20 cap across transactions; archived → published bumps version.
4. **Security code read:** all three RPCs are `security invoker` and use `get_my_role()`; GET exposes only the caller's own working copy.

**Fixed after QA:** a NULL role skipped the RPC role check, so both RPCs now use `coalesce(get_my_role(), '')`. developer-1 re-ran the tests; a null role gets 42501.

**Known contract:** as with `wiki_save_page`, the stale check trusts the client's `baseRevision`, by design for "Overwrite with mine".

**After Allen applies 197:** test the full flow (Save changes → banner → View my changes → Publish / Discard / conflict) on an ABC or test wiki page, with Allen's OK for those writes.
