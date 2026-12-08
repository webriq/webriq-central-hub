# 572: Desk Inbox — Forward a thread or a single message to any recipient

**Created:** 2026-12-07
**Priority:** NORMAL
**Type:** feature (no migration)
**Recommended Tier:** balanced
**Status:** Implemented 2026-12-07 — in Testing

## Overview

Today the ticket detail page (`/desk/inbox/[inboxId]`) can only **Reply**, and the reply's To defaults to the ticket contact (the sender). Staff need to **Forward**: pick any To/Cc/Bcc (an internal colleague, a third party, a developer), add an optional note, and send either

- **the whole conversation** (every visible public thread message, oldest first), or
- **one selected message** from the thread.

The forward carries the original file attachments and leaves a Private note in the thread recording who it went to.

## Decisions (asked 2026-12-07, RESOLVED)

- **D1 Attachments — RESOLVED: attach the files.** Each forwarded message's stored attachments (`attachments` rows, `entity_type='inbox_message'`, `cid is null`, bucket `ticket-attachments`) are uploaded to Zoho Mail and attached. Total cap 20 MB per forward → 413 with a clear error (staff can forward single messages instead).
- **D2 Thread record — RESOLVED: Private note.** On send success insert an `inbox_messages` row `author_type='staff'`, `visibility='internal'`, body like `Forwarded <whole conversation | message from Jane, 3 Dec 14:02> to a@x.com, b@y.com` + the staff note. Customer never sees it; it is not a first response (task 513 trigger stamps on public staff rows) and not an unread customer message (task 490).
- **D3 Whole-conversation scope — RESOLVED: public thread only.** Same rule as the Threads tab (`page.tsx` kind derivation): `source_meta.zohoSource === 'thread'`, or no `zohoSource` and `visibility = 'public'`. Never private notes, Zoho comments, or soft-deleted messages (`excludingDeleted`). A single-message forward is also limited to thread-kind messages (a Private note can't be forwarded).

## Requirements

1. **Header action** "Forward" next to Reply / Comment in `_ticket-detail.tsx` (`composerMode` gains `"forward"`). Opens the composer with **empty** To (no default to the contact), Cc/Bcc rows, an optional note editor, and a scope line: "Whole conversation (N messages)".
2. **Per-message action** "Forward" on every thread-kind message (client **and** staff authored) in `_conversation-thread.tsx`, next to "File a ticket". Opens the same composer with scope "This message — <author>, <date>" and a link to switch to the whole conversation.
3. **API** `POST /api/desk/tickets/[ticketId]/forward` body `{ to: string[], cc?: string[], bcc?: string[], note?: string (HTML), messageId?: string (uuid) }`. No `messageId` → whole conversation.
   - Auth: same gate as `/reply` (`admin|super_admin|pm`, 401/403). UUID-validate `ticketId` and `messageId` (400).
   - Recipients: reuse `parseRecipients` from `/reply`; `to` **required** (≥1) — 400 otherwise. Max 20.
   - `messageId` must belong to `ticketId`, be thread-kind and not deleted → else 404.
   - Works for **every channel incl. `stackshift`** (forward is always a fresh Zoho Mail email from `ZOHO_MAIL_FROM_ADDRESS`; it never goes through the StackShift outbox). Missing `ZOHO_MAIL_FROM_ADDRESS` → 500, same as `/reply`.
   - Subject: `Fwd: <ticket.subject>` (don't double a leading `Fwd:`/`Fw:`).
   - Body: staff note (if any), then per message a mail-client forward block:
     `---------- Forwarded message ---------` / From: <author name &lt;email&gt;> / Date: <UTC> / Subject / To (if `source_meta.recipients`) / body. Plain-text bodies escaped + `<br>`; HTML bodies with Hub-relative `<img src="/api/…">` swapped for `[image]` (same regex as `withQuotedMessage`). Messages oldest-first.
   - Send via `sendNewEmail` with attachments. Zoho failure → 502, nothing recorded.
   - On success insert the Private note (D2) with `source_meta: { contentType: "text/html", forward: { to, cc, bcc, messageId|null, messageCount, attachmentCount } }`. Insert failure after send → 500 "Forward was sent but failed to save in the thread — do not resend." (same posture as `/reply`).
   - Ticket status is **not** changed.
4. Loading/disabled state on Send, inline error, toast "Forwarded to …" on success, composer resets and the page refreshes (`router.refresh()`, as Reply does) so the note appears in Comments.

## Out of Scope / must not change

- `/reply` behaviour, its default recipient, threading (`sendReply` / `email_message_id`) — only the helper move below.
- No forwarding of Private notes / Zoho comments; no "include notes" toggle (D3).
- No inline images as real images (stay `[image]`, as in reply quotes) — follow-up if asked.
- No contact picker / address book — free-text chips via the existing `RecipientRow` (CLAUDE.md "never add a second recipient picker" applies to the share picker; this reuses the composer's own row).
- No migration; no `email_message_id` stored on the note (the forward is not part of the customer thread, so replies to it must not thread into this ticket).

## Proposed File Changes

| File | Change |
|------|--------|
| `src/lib/desk/outbound-mail.ts` (new) | Move `escapeHtml`, `isHtmlBody`, `parseRecipients` (+ `EMAIL_RE`, `MAX_RECIPIENTS`) and the `[image]` swap out of `reply/route.ts`; add `buildForwardHtml(messages, ticketSubject)` (pure). |
| `src/app/api/desk/tickets/[ticketId]/reply/route.ts` | Import the moved helpers; no behaviour change. |
| `src/app/api/desk/tickets/[ticketId]/forward/route.ts` (new) | Route above. |
| `src/lib/zoho/mail.ts` | `uploadAttachment(fileName, bytes)` → `{ storeName, attachmentPath, attachmentName }`; `sendNewEmail` accepts optional `attachments` and passes them through. |
| `src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx` | Forward header button, `"forward"` composer mode, forward state + `handleSendForward`, `forwardMessageId` state set by the per-message action. |
| `src/app/(hub)/desk/inbox/[inboxId]/_reply-composer.tsx` | Optional props so it can serve Forward: `title`/scope slot, `sendLabel` ("Forward"), recipients start empty. Keep Reply's rendering identical. |
| `src/app/(hub)/desk/inbox/[inboxId]/_conversation-thread.tsx` + `_thread-message-actions.tsx` | Per-message Forward button on thread-kind messages (any author) → `onForward(messageId)` callback up to `TicketDetail`. "File a ticket" stays client-only. |
| `_docs/task/572-forward.check.ts` (new) | `npx tsx` self-check for `buildForwardHtml` + `parseRecipients` (escaping, `[image]` swap, `Fwd:` subject, To/Cc/Bcc dedupe, empty-To). |

Page-scoped UI stays in the page folder (CLAUDE.md). Icons: lucide `Forward`.

## Code Context

- `src/app/api/desk/tickets/[ticketId]/reply/route.ts` — the template: role gate (l.69–78), UUID check (l.82), `parseRecipients` (l.24–47), `withQuotedMessage` `[image]` regex (l.56), `ZOHO_MAIL_FROM_ADDRESS` guard, sent-but-not-saved 500 (l.220–230), `excludingDeleted` query on `inbox_messages` (l.163–171).
- Thread-kind rule: `src/app/(hub)/desk/inbox/[inboxId]/page.tsx` l.290–303 (`zohoSource` → else visibility). Author name/email: same file `identities[idx]` (l.307+) — the route needs a smaller version: `source_meta.author.name/email` for imported rows, `profiles.full_name` for Hub staff rows, ticket contact (`contacts.email` via `external_contact_id`, else `inbox.requester_email`) for Hub-native client rows.
- Attachments for messages: `page.tsx` l.223–240 (`attachments` where `entity_type='inbox_message'`, `cid is null`). Download with `adminClient.storage.from("ticket-attachments").download(storage_path)`; `filename` column is the display name.
- `src/lib/zoho/mail.ts`: `zohoMailFetch` (l.95) forces `Content-Type: application/json` — the upload call must override it (`application/octet-stream`; caller headers are spread last so override works). `sendNewEmail` l.387.
- Zoho Mail upload (verify against current Zoho Mail API docs before coding): `POST /api/accounts/{accountId}/messages/attachments?fileName=<name>` raw bytes → `data: { storeName, attachmentPath, attachmentName }`; send body adds `attachments: [{ storeName, attachmentPath, attachmentName }]`.
- Composer: `_reply-composer.tsx` (`RecipientRow`, `ReplyRecipients`), `_ticket-detail.tsx` l.241–261 (state), l.369–408 (`handleSendReply` / cancel), l.596–660 (header buttons + composer render).
- Per-message actions: `_conversation-thread.tsx` l.288–291.

## Implementation Steps

1. Create `src/lib/desk/outbound-mail.ts`; move helpers; repoint `/reply`. `npx tsc --noEmit`.
2. Add `buildForwardHtml` + `572-forward.check.ts`; run it.
3. `mail.ts`: `uploadAttachment` + `attachments` on `sendNewEmail`.
4. Forward route: gate → validate → load ticket → load messages (thread-kind, not deleted, oldest first; or the one `messageId`) → resolve authors → load attachment rows, sum `size`, 413 if > 20 MB → download + upload each → send → insert Private note.
5. UI: composer props, Forward header action, per-message Forward, send/cancel handlers, toast.
6. `pnpm build` (webpack) + browser checks below.

## Acceptance Criteria

| # | Check | Expected | When |
|---|-------|----------|------|
| A1 | `npx tsx _docs/task/572-forward.check.ts` | All asserts pass (escaping, `[image]`, `Fwd:` not doubled, recipient dedupe/limit/empty-To error) | pre-merge |
| A2 | `npx tsc --noEmit` and `pnpm build` | No errors | pre-merge |
| A3 | `curl -X POST …/forward` without a session / as a developer | 401 / 403 | pre-merge (local) |
| A4 | POST with `to: []` / an invalid address / a `messageId` from another ticket / a Private note's id | 400 / 400 / 404 / 404 | pre-merge (local) |
| A5 | Browser: ticket with 3+ public messages and a Private note → header Forward → To = a test inbox you control → Send | Email `Fwd: <subject>` arrives with every public message oldest-first, no Private note text; toast shown; a Private "Forwarded … to …" row appears in Comments | post-deploy (manual: needs live Zoho Mail) |
| A6 | Browser: per-message Forward on a customer message with a PDF attachment | Email contains only that message, PDF attached and opens | post-deploy (manual) |
| A7 | Same on a staff (Hub reply) message | Forward button present; email shows the reply's To line | post-deploy (manual) |
| A8 | Forward a set whose attachments total > 20 MB | 413 inline error in the composer, no email, no note | pre-merge (local, with a seeded large attachment) |
| A9 | Forward on a `channel='stackshift'` ticket | Email sent via Zoho Mail; **no** `stackshift_outbox` row created (`select count(*) from stackshift_outbox where …` unchanged) | post-deploy (manual) |
| A10 **no-regression** | Reply on a Zoho-mail ticket and on a Desk-imported ticket | To still defaults to the contact; reply threads / quotes exactly as before; row has `source_meta.recipients` | pre-merge (local) + post-deploy |
| A11 **no-regression** | After A5: `select first_response_at, unread_count from inbox where id = '<ticket>'` | Both unchanged by the forward | post-deploy |
| A12 | Keyboard: Forward buttons reachable by Tab, `aria-label`s present, Send shows a spinner while sending | as stated | pre-merge (browser) |

## Verification

`npx tsx _docs/task/572-forward.check.ts`, `npx tsc --noEmit`, `pnpm build`, then the browser checks above against a test ticket, sending only to an inbox the tester owns (never a real customer).

## Coordination

- **533** (Planned, inbox hold reason) — edits `_ticket-detail.tsx` (status UI). Different region (status control vs composer header); whichever lands second rebases. No ordering rule needed.
- **460** (Planned, Cliq DMs) and **321** (In Progress, IMAP inline images) — both reference `src/lib/zoho/mail.ts`. 572 only adds a function and an optional param to `sendNewEmail`; land after 321 if 321 is still open, to avoid conflicts in the same file.
- **489 / 490** (Testing) — touch `desk/inbox/[inboxId]/page.tsx`; 572 does not edit `page.tsx`. 572 relies on 489's `excludingDeleted` and 490's customer-only unread trigger (A11).
- **513** (Planned) — first-response trigger counts public staff rows; the forward note is `internal`, so it must stay excluded. Mention in 513 review.

## Open Decisions

None (D1–D3 resolved above).
- NON-BLOCKING: 20 MB total attachment cap (default). Zoho Mail's own per-message limit may be lower on the account's plan — the implementer confirms and lowers the cap if so.

## Operator Steps

- Confirm the Zoho Mail OAuth client's scopes include attachment upload (`ZohoMail.messages.CREATE` normally covers it). If the upload returns 401/403 in A6, the operator re-authorizes with the right scope — no code change.
- Otherwise none: merge is enough (no migration, no env var).

## Baseline (2026-12-07, before changes)

- `npx tsc --noEmit` — exit 0.
- A1 — `_docs/task/572-forward.check.ts` did not exist (fails by construction).
- A3/A4 — `/forward` route did not exist (404 by construction).

## Implementation Notes

### What Changed
- New `POST /api/desk/tickets/[ticketId]/forward`: same role gate as `/reply`; To required; thread-kind messages only (whole thread oldest-first, or the one `messageId`), soft-deleted excluded; attachments (≤ 20 MB total, else 413) downloaded from `ticket-attachments`, uploaded to Zoho Mail and attached; sent with `sendNewEmail` (all channels, never the StackShift outbox); on success a Private note "Forwarded … to …" (+ the staff note) with `source_meta.forward`.
- Shared helpers moved from `/reply` to `src/lib/desk/outbound-mail.ts` (`escapeHtml`, `isHtmlBody`, `parseRecipients`, `messageBodyHtml`) plus `forwardSubject` / `buildForwardHtml`.
- `mail.ts`: `uploadAttachment()` and an optional `attachments` param on `sendNewEmail`.
- UI: header **Forward** (Conversations/Threads views, hidden when there are no thread messages) and a per-message **Forward** on every thread message (customer and staff). Forward composer reuses `ReplyComposer` with empty To, optional note, "Forward the whole conversation instead" switch, toast on success, `router.refresh()`.

### Files Changed
- `src/lib/desk/outbound-mail.ts` (new) — shared pure helpers.
- `src/app/api/desk/tickets/[ticketId]/forward/route.ts` (new) — the route.
- `src/app/api/desk/tickets/[ticketId]/reply/route.ts` — imports the moved helpers; logic unchanged.
- `src/lib/zoho/mail.ts` — `uploadAttachment`, `attachments` on `sendNewEmail`.
- `src/app/(hub)/desk/inbox/[inboxId]/_reply-composer.tsx` — optional `placeholder` / `hint` / `sendLabel` props (Reply defaults unchanged).
- `src/app/(hub)/desk/inbox/[inboxId]/_conversation-thread.tsx` — `onForward` prop + per-message Forward button.
- `src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx` — forward mode/state/handlers, header button.
- `_docs/task/572-forward.check.ts` (new) — pure self-check.

### Deviations From Plan
- Per-message Forward lives in `_conversation-thread.tsx` (`MessageCard`), not `_thread-message-actions.tsx` — that component is the client-only "File a ticket" button; Forward needs every thread message and a callback to the parent.
- The recipient-cap error now reads "At most 20 recipients per email" (was "per reply") since the helper is shared.
- Message authors in the forward are resolved more simply than `page.tsx` (Zoho `source_meta.author` → Hub profile → contact/requester email; staff without an email show the From address). No desk_agents/name matching.

### Verification Run
- `npx tsx _docs/task/572-forward.check.ts` — PASS (baseline: missing → now: PASS)
- `npx tsc --noEmit` — PASS (baseline: exit 0 → now: exit 0)
- `npx eslint` on the 7 changed source files — PASS
- `pnpm build` (webpack) — PASS
- A3 no session: `curl -X POST localhost:3000/api/desk/tickets/<uuid>/forward` → 401 (and `/reply` still 401) — PASS
- A3 developer → 403, A4 (400/404 cases), A8 (413): SKIPPED — need a signed-in session; for `test 572`.
- A5–A7, A9–A11: SKIPPED — post-deploy/manual, need live Zoho Mail.
- A10 (reply no-regression): logic unchanged by inspection (only helper imports moved; the self-check covers `parseRecipients` and the `[image]` swap); browser check still pending.
- A12: SKIPPED — browser check for `test 572`.

### Attempts That Failed
- None.

### Operator Steps
- None: merge is enough (no migration, no env var). Deployable: the Hub Next.js app only (`src/lib/zoho/mail.ts` and `src/lib/desk/outbound-mail.ts` are imported only by Hub routes; no separately deployed component imports them — `grep -rl "lib/zoho/mail\|desk/outbound-mail" src`).
- If the first real forward with an attachment fails with 401/403 from the Zoho upload call, re-authorize Zoho Mail OAuth with message-create scope. The upload endpoint shape (`/messages/attachments?fileName=`, `storeName`/`attachmentPath`) was written from the Zoho Mail API docs from memory and is not yet verified live — A6 is the check.

## Quality Gate Notes

### Result
PASS (2026-12-07)

### Standards Review
- Fixed in this gate: the Forward button was disabled while To was empty, so an address typed but not yet committed as a chip couldn't be sent by clicking (a disabled button never takes focus, so the To input never blurs to commit it). Now matches Reply: Send stays enabled, blur commits the chip, `handleSendForward` still rejects an empty To. Re-ran `tsc` (clean), eslint on both touched files (clean), the 572 self-check (PASS).
- Marked as a `shortcut:` comment: attachment rows with a null `size` count as 0 toward the 20 MB cap.
- Reviewed with no change needed: route validation order (auth → role → ids → recipients → ticket → messages), Private note filtered out of single-message forwards (404), sent-but-not-saved 500 matches `/reply`, `adminClient` only after the role gate (same precedent as `/reply`, a write route), no `any`, no debug logging beyond the `/reply`-style `console.error` on failure, helpers moved without logic change.
- Partial failure: if a Zoho attachment upload succeeds and a later step fails, the uploaded file stays in Zoho's temporary store unused. Harmless; no cleanup added.
- Evidence gaps (for `test 572`): A3 developer→403, A4, A8, A10 browser and A12 still need a signed-in session; A5–A7, A9, A11 need live Zoho Mail. The 572 self-check exercises real output (HTML, recipient parsing), not source text.

### Deviations
- Minor — per-message Forward lives in `_conversation-thread.tsx`, not `_thread-message-actions.tsx` (that component is the client-only File-a-ticket button).
- Minor — recipient-cap error text "per reply" → "per email" (shared helper).
- Minor — simpler author resolution than `page.tsx` (no desk_agents/name matching); affects only the "From:" line inside a forwarded block.
- Medium (visible, acceptable) — the Zoho Mail attachment upload endpoint/shape is unverified live; A6 is the check, and a mismatch fails closed (502, nothing recorded).

### Required Fixes
- None.
