# 533: "On hold" needs a reason (Desk Inbox), and only "Waiting on client" pauses the SLA

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 0, in production before 2026-12-23: SLA pause data from Jan 1)
**Type:** feature + migration
**Recommended Tier:** balanced
**Status:** Planned (planning only; D12 signed 2026-12-03, spec 1796287135-003b; no migration until the user approves implementation)

Owners: Senior Backend Dev (column, trigger, route: Backend sections) · UI/UX Expert (prompt: UI section) · reviewed by Orchestrator. This is the single 533 doc; UI/UX's draft `533-on-hold-reason-prompt.md` is folded in here.

---

## Overview

D12: putting an inbox ticket "On hold" needs a reason, `waiting_on_client` | `third_party` | `internal_blocker`, and only `waiting_on_client` pauses the SLA clock. Today `inbox.status = 'on_hold'` carries no reason. Statuses are set by the Hub status route, the Desk poll (Zoho's On Hold) and StackShift (open/closed only).

Smallest complete change: `inbox.hold_reason` / `hold_note` / `hold_since` columns set by the Hub status route (422 without a reason), carried onto the 511 `status_events` row. No database constraint: the Desk poll writes `on_hold` with no reason, and such holds simply don't pause the clock.

## Requirements

- [ ] Migration: `inbox.hold_reason text null check (hold_reason in ('waiting_on_client','third_party','internal_blocker'))`, `inbox.hold_note text null`, `inbox.hold_since timestamptz null` (when the current reason started; for the "SLA paused since" line without a history query).
- [ ] `PATCH /api/desk/tickets/[ticketId]/status` accepts (contract agreed with UI/UX):
  ```jsonc
  { "status": "on_hold",
    "hold": { "reason": "waiting_on_client" | "third_party" | "internal_blocker", "note": "…" } }
  ```
  - `status = 'on_hold'` without a valid `hold.reason` → `422 { error: "hold_reason_required" }`.
  - `waiting_on_client` with a note shorter than 10 characters (trimmed) → `422 { error: "hold_note_required" }`. Other reasons: note optional. The server checks this too, not only the dialog.
  - Sets `hold_reason`, `hold_note`, and `hold_since = now()` (when the reason changes) in the same update as `status`.
  - Any other status clears all three in the same update.
  - `on_hold` while already on hold = reason change (UI requirement 6); `hold_since` resets only if the reason changes.
- [ ] History: 511's trigger already writes `reason = hold_reason` on the status change. A reason change while staying on hold doesn't change `status`, so this task adds `AFTER UPDATE OF hold_reason ON inbox WHEN (new.status = 'on_hold' and old.hold_reason is distinct from new.hold_reason and old.status = 'on_hold')`, which inserts a `status_events` row `on_hold → on_hold` with the new reason and note. Same `security definer` insert as 511.
- [ ] 42703 fallback in the route: if the columns are missing, retry the update with the status alone, log a warning and return `{ ok: true, hold_saved: false }` (the UI shows "Status saved; reason not recorded yet"). The hold won't pause the SLA. Applying the migration before the code deploy avoids it.
- [ ] StackShift outbox event (`enqueueStatusChanged`) unchanged; reason and note stay internal (never sent to clients or StackShift).
- [ ] Read side: `src/app/(hub)/desk/inbox/page.tsx` and `[inboxId]/page.tsx` select the three columns, degrading on `42703` like their existing fallbacks (UI section lists the display).

## Out of Scope / Must-Not-Change

- The prompt UI is in the UI section below (UI/UX).
- Desk poll / Zoho mapping: Zoho Desk is deactivated (D13 rewrite), so in practice every hold comes through the Hub. Kept as a guard: any other writer that sets `on_hold` (a poll, script or future path) leaves `hold_reason = null`, which never pauses the SLA, and there is no DB constraint to break it.
- `tickets` table statuses (D11: SLA is inbox only).
- SLA arithmetic (519 pauses only on intervals that start with an `on_hold` event whose reason is `waiting_on_client`).

## UI

Owner: UI/UX Expert. Uses the API contract above: `{ status: "on_hold", hold: { reason, note } }`, 422 `hold_reason_required` / `hold_note_required`, `{ ok: true, hold_saved: false }` when the migration isn't applied. The dialog shell is the shared `src/components/reason-dialog/reason-dialog.tsx` built in 514, so this UI lands after 514's component or in the same PR.

### UI requirements

1. **When the prompt opens:** a Hub user changes an Inbox ticket's status to On hold, from either caller:
   - `src/app/(hub)/desk/inbox/_inbox-index.tsx` `updateTicketStatus` (inline select in `_inbox-table.tsx`),
   - `src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx` `handleStatusChange`.
   Nothing is saved, and nothing optimistic is shown, until the prompt is confirmed. Cancel or Escape keeps the old status.
2. **Reasons, in this order, none pre-selected:**
   - **Waiting on client.** "We need something from the client: information, access, content or approval. **The SLA clock pauses** from now until the ticket leaves On hold."
   - **Waiting on a third party.** "A host, vendor or other outside party. **The SLA clock keeps running.**"
   - **Internal blocker.** "Blocked on our side. **The SLA clock keeps running.**"
   Each line says what happens to the clock in words, not only by colour or icon.
3. **Note:** required for Waiting on client (what we're waiting for, e.g. "Hosting login for the staging server, asked by email 10:12"); optional for the other two. Minimum 10 characters (trimmed) when required; the route enforces the same rule (422 `hold_note_required`), and the dialog shows that error inline if it ever comes back.
4. **No backdating:** the dialog states "The pause starts now. It can't be backdated." (The SLA rule only excuses waiting recorded when it happens.)
5. **Shown while on hold:** the status chip reads "On hold · Waiting on client" (or "· Third party", "· Internal") in the Inbox table and on the detail page, and the detail page shows "SLA paused since 10:12" for Waiting on client, read from `inbox.hold_since` (which resets only when the reason changes). The note shows on the detail page under the status.
6. **Changing the reason while on hold:** on the detail page, a "Change reason" link next to the chip opens the same prompt (current reason pre-selected here only). Switching to or from Waiting on client starts or ends the pause at that moment (the route writes an `on_hold → on_hold` row with the new reason).
7. **Leaving On hold** (any other status) needs no prompt and ends any pause.
8. **Errors:** a failed save keeps the prompt open with the error inline and what the user typed. In the table, the row's status stays unchanged until the save succeeds.
9. **Permissions:** unchanged. The route's admin / super_admin / pm allowlist decides who can change status; the prompt adds no new key.
10. **Accessibility and layout:** the same dialog as 514 (`role="dialog"`, labelled, `fieldset`/`legend` radio group, focus to the first radio, focus back to the status control on close, bottom sheet under 560px, 44px targets, confirm button blue with a spinner while saving).
11. **Clients and StackShift never see the reason.** `enqueueStatusChanged` keeps sending only from/to status.
12. **Migration not applied:** on `hold_saved: false`, show the toast "Status saved; reason not recorded yet" (sonner, transient) and keep the chip as plain "On hold".
13. **SLA timing copy (R1):** the SLA window is 7:00–19:00 Manila, weekdays (flexible clock-ins). Copy says "SLA paused since <time>" and "the SLA clock pauses / keeps running" only. No copy mentions office hours or 9–6, and no copy computes remaining SLA time; that comes from 513's policy.
14. **December clean-up (R3):** the "On hold, no reason" filter lists tickets already on hold without a reason; opening one shows "Add a reason" in place of the reason chip, which opens the same prompt. The pause starts when the reason is added.

### Dialog

```
┌ Why is this ticket on hold? ──────────────────────── ✕ ┐
│ TKT-398 · Hosting migration for Bayview Law            │
│                                                        │
│ ○ Waiting on client                                    │
│   We need something from the client. The SLA clock     │
│   pauses until the ticket leaves On hold.              │
│ ○ Waiting on a third party                             │
│   A host, vendor or other outside party.               │
│   The SLA clock keeps running.                         │
│ ○ Internal blocker                                     │
│   Blocked on our side. The SLA clock keeps running.    │
│                                                        │
│ What are we waiting for? (required for client)         │
│ [ Hosting login, asked by email 10:12               ]  │
│                                                        │
│ The pause starts now. It can't be backdated.           │
│                              [Cancel]  [Put on hold]   │
└────────────────────────────────────────────────────────┘
```

### UI file changes

| File | Change |
|---|---|
| `src/components/reason-dialog/reason-dialog.tsx` | Shared dialog built in 514; 533 adds the On hold config (reasons, note rule, footer line). |
| `src/app/(hub)/desk/inbox/_inbox-index.tsx` | `updateTicketStatus`: for `on_hold`, open the prompt first; send `hold`; no optimistic change until confirmed. |
| `src/app/(hub)/desk/inbox/_inbox-table.tsx` | Chip label with the reason; keep the select on the old value while the prompt is open. |
| `src/app/(hub)/desk/inbox/[inboxId]/_ticket-detail.tsx` | `handleStatusChange` gate; reason chip, note, "SLA paused since", "Change reason". |
| `src/app/(hub)/desk/inbox/page.tsx`, `[inboxId]/page.tsx` | Select `hold_reason`, `hold_note`, `hold_since` (degrade on `42703`). |
| `src/app/(hub)/desk/_detail-ui.tsx` | Status label with reason. |
| `src/app/(hub)/desk/inbox/_status-filter.ts`, `page.tsx` | R3: new computed filter option "On hold, no reason" (`on_hold_no_reason`), like "Overdue": the query adds `and(status.eq.on_hold,hold_reason.is.null)`. Hidden until the hold-reason migration is applied, like "Deleted". Used for the December clean-up of tickets already on hold. |

Before implementing, re-check every UI writer of Inbox status: `grep -rn "desk/tickets/.*status" src --include='*.tsx'` (two today).

### UI acceptance criteria

- [ ] U1 Choosing On hold from the Inbox table or the ticket detail opens the prompt; no request is sent and the row doesn't change until confirm.
- [ ] U2 Cancel / Escape / ✕ leaves the status as it was in both places.
- [ ] U3 Reasons appear in the order Waiting on client, Waiting on a third party, Internal blocker; none pre-selected; each states whether the SLA clock pauses.
- [ ] U4 Confirm is disabled until a reason is chosen and, for Waiting on client, a note of 10+ characters is entered.
- [ ] U5 After confirm, the chip reads "On hold · <reason>"; for Waiting on client the detail page shows "SLA paused since <time>".
- [ ] U6 Changing the reason on the detail page writes one new `status_events` row with the new reason (QA checks).
- [ ] U7 Leaving On hold needs no prompt.
- [ ] U8 Keyboard only works end to end; at 390px the prompt is a bottom sheet; screen readers hear the "clock pauses / keeps running" text with each option.
- [ ] U9 With the migration not applied, setting On hold still works and shows "Status saved; reason not recorded yet".
- [ ] U10 The StackShift outbox event carries no reason or note.
- [ ] U11 The "On hold, no reason" filter lists only on-hold tickets with no reason; "Add a reason" sets one and the ticket drops out of the filter.
- [ ] U12 No SLA copy mentions office hours or 9–6.

UI verification: `npx tsc --noEmit`; browser walk-through of U1–U12 at 1440 and 390; QA (517) confirms the `status_events` rows carry the reason and note.

## Proposed File Changes (Backend)

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_inbox_hold_reason.sql` | Create | Column + reason-change trigger. After 511's migration. |
| `src/app/api/desk/tickets/[ticketId]/status/route.ts` | Modify | `hold_reason` validation, 422, clear on leave, 42703 retry. |
| `src/types/database.ts` | Modify | Columns. |
| `_docs/task/533-hold-reason.sql-check.mjs` | Create | PGlite check (with 511's trigger loaded). |

## Code Context

- Status route: `src/app/api/desk/tickets/[ticketId]/status/route.ts:11` `VALID_STATUSES`, `:43-46` the update (adminClient after an admin/pm role check), `:57-66` outbox enqueue.
- Other `inbox.status` writers, none of which set `on_hold` with a reason: `src/app/api/cron/desk-ticket-poll/route.ts:339` (Zoho), `src/app/api/cron/email-poll/route.ts:270` (open), `src/lib/stackshift-support/comment-status.ts:62,78` (open/closed via `statusPatch`).

## Acceptance Criteria

- [ ] A1 (pre-merge, PGlite) `open → on_hold` with `waiting_on_client` writes one `status_events` row with `reason = 'waiting_on_client'`; a reason change while on hold writes one `on_hold → on_hold` row; `on_hold → open` writes a row with `reason` null and the column is cleared.
- [ ] A2 (post-deploy) `PATCH …/status {status:"on_hold"}` → 422 `hold_reason_required`; `{hold:{reason:"waiting_on_client",note:"x"}}` → 422 `hold_note_required`; `{hold:{reason:"third_party"}}` → 200 with `hold_since` set; then `{status:"open"}` → all three columns null.
- [ ] A3 (pre-merge, PGlite) a service-role `update inbox set status = 'on_hold'` with no `hold_reason` succeeds (no constraint), and its `status_events` row has `reason` null (= no pause). Replaces the Zoho Desk walk-through, which can't run with Desk deactivated.
- [ ] A4 no-regression (post-deploy) `open`/`escalated`/`closed` changes behave as before, and the StackShift status event still enqueues for a direct ticket.
- [ ] A5 (pre-merge) `npx tsc --noEmit` clean.

## Coordination

- **511**: provides `status_events.reason`; land after 511.
- **513 / 519**: the SLA pause rule reads these events.
- **458 (Planned)** edits the desk reply route, not the status route: no overlap.

## Open Decisions

- **O1 RESOLVED (UI Q1)** — moot since Zoho Desk is deactivated; kept as a guard: a hold with no reason, from any writer other than the Hub status route, never pauses. A PM can add a reason via "Change reason"; the pause starts then, never back-dated.
- **O2 RESOLVED (R3)** — December clean-up: PMs set reasons on tickets already on hold, helped by an "On hold, no reason" Inbox filter (`status = 'on_hold' and hold_reason is null`). The filter is in the UI file list; no extra backend beyond the columns. Reasons set during the clean-up pause the clock only from when they are set.

## Operator Steps

1. Apply the migration (after 511's) **before** deploying the route change.
