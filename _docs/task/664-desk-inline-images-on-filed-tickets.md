# 664: Tickets filed from a Desk email show broken images to Developers

**Created:** 2026-12-17
**Priority:** HIGH
**Type:** bugfix
**Recommended Tier:** balanced
**Status:** Completed

> **Task ID check:** main was fetched on 2026-12-17 (HTTPS). The highest task ID there is 663 and the highest migration is 256. This task needs no migration. Check main again before committing.

---

## Overview

A Developer who opens a ticket filed from a Desk email sees broken images in the description. Admins and PMs see them fine. Example: `/projects/legacy/E145AF3E-PROJ-01/tickets/E145AF3E01-TKT0182` (Attachments 0, two broken images).

**Cause**

1. "File a Ticket from message" (`_thread-to-project-modal.tsx:113`) seeds the new ticket's description with the email HTML as it is.
2. Inline images in that HTML point at the Desk serving route, `/api/desk/tickets/<inboxId>/messages/<messageId>/inline-images/<attachmentId>` (written by `applyInlineImages()`, `src/lib/email/inline-images.ts:94`).
3. That route reads `inbox`, `inbox_messages` and `attachments` with the viewer's session. RLS on `inbox`/`inbox_messages` requires `my_permission('desk.view_inbox') <> 'none'` (migration 211). The catalog default is PM only; Developers have `none` (`src/lib/permissions/catalog.ts:131`).
4. For a Developer the inbox lookup returns nothing, the route answers 404, and the `<img>` breaks. `DescriptionField` renders the same way for every role and is not involved.

**Fix (approved approach, 2026-12-17):** when a ticket is saved with Desk inline-image URLs in its description or notes, copy each image into the ticket's own description-image storage (`task-content`, the same bucket a pasted image uses) and point the `src` at the copy. Repair existing rows with a backfill. Developers keep no Desk access.

## Requirements

- [ ] R1 — New shared helper `localizeDeskInlineImages()` finds every Desk inline-image URL in an HTML string, copies each image into `task-content` under the project's UUID, and returns the HTML with those `src` values replaced by the copy's public URL.
- [ ] R2 — The helper reads the source with the **caller's session client**, so RLS decides whether the caller may see that Desk image. If the caller can't read it, or any step for that image fails, the `src` is left unchanged and the save still succeeds (log a warning; never fail the request).
- [ ] R3 — Idempotent: the destination path is fixed per attachment (`<projectUuid>/desk-inline/<attachmentId>_<safeFilename>`, `upsert: true`), so saving twice doesn't make duplicates. HTML with no Desk URLs is returned unchanged without any storage calls.
- [ ] R4 — `POST /api/v2/projects/[projectId]/tickets` runs the helper on `description` and `notes` before the insert. This covers "File a Ticket from message" and someone pasting Desk images into the New Ticket modal.
- [ ] R5 — `PATCH /api/v2/tickets/[ticketId]` runs the helper when `description` or `notes` is in the body. This covers someone copying a Desk image into an existing ticket.
- [ ] R6 — Backfill: an admin-only route `POST /api/admin/desk/backfill-ticket-inline-images` finds `tickets` rows (`description` or `notes`) and `tasks` rows (`description`) that still contain Desk inline-image URLs, and repairs them with the same helper (using `adminClient`, because the run must reach every row). `?dryRun=1` is the default and reports affected rows and image counts without writing; `?apply=1` writes; `?limit=N` (default 25); `?ticketId=<uuid>` limits the run to one ticket. The response lists rows fixed, images copied, and images it could not resolve (with reasons).
- [ ] R7 — The backfill pages its scan with `.range(from, from + 999)` (PostgREST 1000-row cap).

## Out of Scope / Must-Not-Change

- **Developers' Desk access.** Don't change `desk.view_inbox` defaults or ceilings, RLS on `inbox`/`inbox_messages`/`attachments`, or the `ticket-attachments` bucket policies.
- **The Desk serving route** (`api/desk/tickets/.../inline-images/[attachmentId]/route.ts`) stays as it is. Desk threads still use it.
- **Desk message bodies** (`inbox_messages.body`) are not rewritten. Only ticket/task copies are.
- **`applyInlineImages()`** (`src/lib/email/inline-images.ts`) and the email-poll cron are unchanged.
- **Task create/PATCH routes.** Tasks are no longer filed from Desk (task 364). The backfill still scans `tasks.description` and reports or fixes any matches. If it finds any, live task paths become a follow-up task.
- **Comments.** Ticket/task comments aren't seeded from Desk. If the dry run finds Desk URLs in comment bodies, note them for a follow-up rather than widening this task.
- **The description-images upload routes' role gate** (admin/pm only) is a separate, already-noted limitation. Leave it alone.
- No migration.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/desk/localize-inline-images.ts` | Create | `findDeskInlineImageRefs()` (pure) and `localizeDeskInlineImages()` (storage copy and `src` rewrite) |
| `_docs/task/664-localize-inline-images.check.ts` | Create | `npx tsx` check for the pure URL finder and rewrite (no network) |
| `src/app/api/v2/projects/[projectId]/tickets/route.ts` | Modify | Run the helper on `description`/`notes` before insert (R4) |
| `src/app/api/v2/tickets/[ticketId]/route.ts` | Modify | Run the helper when `description`/`notes` are patched (R5) |
| `src/app/api/admin/desk/backfill-ticket-inline-images/route.ts` | Create | Admin backfill, dry run by default (R6, R7) |
| `_docs/context/email-ingest.md` | Modify | One paragraph: tickets carry their own copies of Desk inline images; how to run the backfill |

## Code Context

### Source URL shape — `src/lib/email/inline-images.ts:94`

```ts
`/api/desk/tickets/${params.ticketId}/messages/${params.messageRowId}/inline-images/${attachmentRow.id}`
// ticketId = inbox.id (UUID, task 382); attachments row: entity_type 'inbox_message', entity_id = message id, cid not null
// bytes live in bucket INLINE_IMAGE_BUCKET = "ticket-attachments" at attachments.storage_path
```

Suggested matcher (relative or absolute, e.g. `https://hub.webriqs.com/api/desk/...`, since a pasted image may carry the full origin):

```ts
const DESK_INLINE_IMAGE_RE =
  /(?:https?:\/\/[^"'\s]+)?\/api\/desk\/tickets\/([0-9a-f-]{36})\/messages\/([0-9a-f-]{36})\/inline-images\/([0-9a-f-]{36})/gi;
```

Replace by exact string (every occurrence of the matched URL), not by building a regex from data.

### Lookup the helper must do (mirrors the serving route's chain)

```ts
// with the client passed in (session in R4/R5, adminClient in R6):
inbox_messages: select id where id = messageId and inbox_id = inboxId
attachments:    select storage_path, filename where id = attachmentId and entity_type = 'inbox_message'
                and entity_id = messageId and cid is not null
storage.from("ticket-attachments").download(storage_path)
storage.from("task-content").upload(`${projectUuid}/desk-inline/${attachmentId}_${safe}`, blob,
                                    { upsert: true, contentType: blob.type || undefined })
storage.from("task-content").getPublicUrl(path).data.publicUrl
```

Signature suggestion: `localizeDeskInlineImages(client: SupabaseClient, html: string | null, projectUuid: string): Promise<{ html: string | null; copied: number; failed: { url: string; reason: string }[] }>`.

### Storage access (verified)

- `ticket-attachments` read: admin, super_admin, pm, developer (migration 117, `ticket_attachments_staff_read`).
- `task-content` insert: admin, super_admin, pm, developer (migration 092, `task_content_staff_write`). The bucket is **public** (migration 091). Pasted description images already use public URLs (`tickets/description-images/route.ts`), so the copies follow the same rule.
- With the session client the copy works for anyone who can see the Desk message. A caller who can't see it gets the URL left unchanged (R2).

### Existing copy pattern to follow — `tickets/[ticketId]/attachments/copy-from-inbox/route.ts`

Download from `ticket-attachments`, upload to another bucket, one failure per file, never fatal. Reuse its `safeName` sanitising (`/[^a-zA-Z0-9._-]/g → "_"`).

### Ticket create — `api/v2/projects/[projectId]/tickets/route.ts` (~line 66)

```ts
const { data, error } = await supabase.from("tickets").insert({
  project_id: project.id,
  description: body.description?.trim() || null,
  notes: body.notes?.trim() || null,
  source_inbox_id: body.source_inbox_id || null, ...
```

Localize `body.description` / `body.notes` with `project.id` just before this insert.

### Ticket PATCH — `api/v2/tickets/[ticketId]/route.ts:77-79`

```ts
if ("description" in body) patch.description = body.description?.trim?.() || null;
if ("notes" in body) patch.notes = body.notes?.trim?.() || null;
```

`existingTicket.project_id` (UUID) is already loaded at line 42. Localize after the permission check. **Client note:** the detail page keeps its local `description` state as the HTML it sent, so the open tab still shows the Desk URL until reload. That's fine for the editor (an Admin or PM can see it). Don't add a refetch.

### Backfill pattern — `api/admin/desk/backfill-inline-images/route.ts`

Admin or super_admin only (profile via `adminClient`), `dryRun`/`limit` query params, bounded scan, JSON report. Filter candidates with `.like("description", "%/inline-images/%")` (and the same on `notes`), then check each with `findDeskInlineImageRefs()`.

### Test data (CLAUDE.md, task 476)

The backfill touches rows by id only and sends no notifications. No `loadTestScope()` needed. `adminClient` bypasses the test-data RLS, so test rows get fixed too, which is fine.

## Implementation Steps

1. Write `src/lib/desk/localize-inline-images.ts`: the pure `findDeskInlineImageRefs(html)` (unique refs, with `{ url, inboxId, messageId, attachmentId }`) and `localizeDeskInlineImages()` per the Code Context above. Return early when there are no refs.
2. Write `_docs/task/664-localize-inline-images.check.ts`: relative URL, absolute URL, two images, the same image twice, no images, a non-Desk `/api/...` URL left alone, rewrite replaces every occurrence. Run it with `npx tsx`.
3. Ticket POST: localize `description` and `notes` (in parallel) before the insert.
4. Ticket PATCH: localize whichever of `description`/`notes` is present, after the permission check.
5. Backfill route: dry run by default; for each candidate row, look up the project UUID (`tickets.project_id` / `tasks.project_id`), run the helper with `adminClient`, and `update` only when the HTML changed and `apply=1`.
6. Update `_docs/context/email-ingest.md`.
7. `npx tsc --noEmit`.

## Acceptance Criteria

- [ ] A ticket filed from a Desk email with inline images shows those images to a Developer who is assigned to it.
- [ ] The saved description's `<img src>` values point at `.../storage/v1/object/public/task-content/<projectUuid>/desk-inline/...`, not `/api/desk/...`.
- [ ] Filing a ticket from an email without images works as before (no storage calls).
- [ ] If one image can't be copied, the ticket is still created; the other images are copied and that one keeps its old URL.
- [ ] Saving the same description twice (PATCH) doesn't create a second copy.
- [ ] A dry run of the backfill lists TKT0182 (E145AF3E01-TKT0182) and writes nothing; after `apply=1`, a Developer sees its images.
- [ ] A Developer still can't open Desk, and `/api/desk/...inline-images/...` still returns 404 for them.
- [ ] `npx tsc --noEmit` passes; the `.check.ts` passes.

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/664-localize-inline-images.check.ts
```

In the browser:
1. As a PM: Desk → a thread with an inline screenshot → File a Ticket → pick a project → create. Inspect the description's image `src` (`task-content`).
2. As a Developer assigned to that ticket: open it; the images load.
3. As an Admin: `POST /api/admin/desk/backfill-ticket-inline-images?ticketId=<TKT0182 uuid>` (dry run), check the report, then repeat with `&apply=1`. **A production apply needs the user's OK.**
4. As a Developer: reopen TKT0182; the images load.

## Compatibility Touchpoints

- No migration, no new env vars, no permission catalog change.
- `_docs/mcp-tools.md` is unaffected (no MCP tool change).
- Copies are public URLs in `task-content`, same as every pasted description image. The Desk originals stay private.

## Implementation Notes

### What Changed
- New helper `localizeDeskInlineImages(client, html, projectUuid)` finds Desk inline-image URLs (relative or absolute), copies each image from `ticket-attachments` to `task-content/<projectUuid>/desk-inline/<attachmentId>_<name>` (`upsert: true`) using the client it's given, and rewrites every occurrence of the URL. Failures are collected per image and logged; the URL stays as it was.
- Ticket create localizes `description` and `notes` (in parallel) with the session client before the insert; ticket PATCH does the same for whichever of the two is sent, after the existing permission checks.
- Admin backfill route: dry run by default (counts only, no storage calls), `?apply=1` copies and updates, `?limit`, `?ticketId`. Scans `tickets` (description, notes) then `tasks` (description), 1000-row pages.

### Files Changed
- `src/lib/desk/localize-inline-images.ts` - new helper (`findDeskInlineImageRefs`, `replaceUrls`, `deskInlineCopyPath`, `localizeDeskInlineImages`)
- `src/app/api/v2/projects/[projectId]/tickets/route.ts` - localize on create (R4)
- `src/app/api/v2/tickets/[ticketId]/route.ts` - localize on PATCH (R5)
- `src/app/api/admin/desk/backfill-ticket-inline-images/route.ts` - backfill (R6, R7)
- `_docs/task/664-localize-inline-images.check.ts` - pure checks
- `_docs/context/email-ingest.md` - one paragraph on the behaviour and the backfill

### Deviations From Plan
- The helper declares the `ticket-attachments` bucket name locally instead of importing `INLINE_IMAGE_BUCKET` from `src/lib/email/inline-images.ts`, because that module loads `adminClient` and the `.check.ts` script must import the helper without Supabase env vars. The comment next to the constant says so.
- Images in one field are copied in parallel (`Promise.all`), not one by one. Results are the same; a ticket with several screenshots saves faster.

### Verification Run
- `npx tsc --noEmit` - PASS
- `npx tsx _docs/task/664-localize-inline-images.check.ts` - PASS (7 checks)
- Browser acceptance (file a ticket from Desk as a PM, open as a Developer; backfill dry run and apply on TKT0182) - SKIPPED (needs the test stage; a production backfill apply needs the user's OK)

## Quality Gate Notes

### Result
PASS

### Standards Review
- No blocking issues. No `any`, no dead code, no debug logging beyond one `console.warn` for images left unchanged (same posture as `applyInlineImages()`).
- Errors are handled on purpose: per image, collected and reported, never failing a ticket save.
- The session client is used in the ticket routes (RLS decides access); `adminClient` only in the admin-gated backfill, a write needing service access.
- The backfill pages with `.range(from, from + 999)` (R7). The pure helpers are covered by the `.check.ts`.
- Fixed during the gate: the earlier Python edits had turned the 4 modified existing files from CRLF into LF in the working copy (git normalizes, so no diff noise, but the files no longer matched the rest of the checkout). CRLF restored.
- Accepted risk: on ticket create the images are copied before the insert; if the insert then fails, the copies stay in `task-content`. Paths are fixed per attachment (`upsert`), so retries don't pile up duplicates.
- Accepted cost: a ticket PATCH whose description still has Desk URLs the caller can't read (a Developer editing a ticket not yet repaired) runs one `inbox_messages` lookup per image on each save and logs a warning. Cheap, and it ends once the backfill runs.

### Deviations
- Minor: the bucket name is declared locally instead of imported (already in Implementation Notes).
- Minor: images are copied in parallel (already in Implementation Notes).
- Minor: the backfill also scans `tasks.notes`. The plan only listed `tasks.description`, but `tasks` has a `notes` column too (`src/types/database.ts`). Same repair, same route. `_docs/context/email-ingest.md` updated to match.

### Required Fixes
- None.

## Production Verification (2026-12-17)

Deployed to production by the user, then run as an admin from the browser console:

| Step | Call | Result |
|------|------|--------|
| Dry run | `?limit=200` | 67 rows (all tickets, no tasks), 165 images; nothing written |
| One ticket | `?ticketId=75334942-…&apply=1` (E145AF3E01-TKT0182) | 1 row updated, 2 images copied, 0 failed |
| All remaining | `?limit=200&apply=1` | Run by the user |
| Confirm | `?limit=200` (dry run) | 0 rows, 0 images left |

- No tasks contained Desk image links, so the task create/PATCH routes need no follow-up (see Out of Scope).
- Not yet confirmed here: the live "File a Ticket" flow on a new ticket (acceptance check 1), which only runs on new tickets.

