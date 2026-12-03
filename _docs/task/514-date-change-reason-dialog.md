# 514: Reason-for-date-change dialog (task, ticket, phase)

**Created:** 2026-12-03
**Priority:** HIGH (must ship before 2027-01-01: Sprint 0, gate G1)
**Type:** feature (UI only; data + API are task 512)
**Owner:** UI/UX Expert · reviewed by Orchestrator
**Depends on:** 512 (baseline_due_date, deadline_changes, record API). Decisions D1, D5 (spec artifact `544f4de4…`).
**Status:** DRAFT v3: D1–D15 signed 2026-12-03 (spec version 1796287135-003b); all open questions answered (R12, R13, 2026-12-03). No code until G0.

---

## Overview

From 2027-01-01 the on-time measure (30 points) only excuses a moved date when the reason is **client delay** or **scope change** and it is **logged before the original deadline** (deck slide 13). Today every due-date field saves silently on change, so nothing records why a date moved. This task puts one small dialog in front of every edit of an existing due date on tasks, tickets and phases. It asks for a reason and a note, says clearly when the change is too late to be excused, and sends the date and the reason together to the 512 API.

**Sprint plan 1796290146-5ad9 (Sprint 0, Dec 4–11):** 514 also ships the On-hold reason prompt and the "On hold, no reason" Inbox filter. Their spec stays in the UI section of `_docs/task/533-inbox-hold-reason.md` (single source); both use the shared `src/components/reason-dialog/` built here.

## Requirements

1. **When the dialog opens:** an existing due date (one with a baseline) is changed to a *later* date, or cleared (R12: clearing a committed date opens the same prompt, with the subject line "Feb 3 → no due date"). It does not open:
   - when the first due date is set (that sets the baseline; 512 sets it once),
   - on create forms (`tasks-tab.tsx` new task, `_milestone-row-form.tsx` in create mode),
   - for subtasks that follow their parent (`isSubtask`),
   - when the date moves *earlier* (R12): no prompt, but 512 still logs the move.
2. **Reasons, in this order:** Client delay · Scope change · Our side (internal). The first two are listed first and described as "can be excused"; internal is described as "tracked, not excused". Nothing is pre-selected.
3. **Note:** required for client delay and scope change (the evidence an approver reads, e.g. "Brand assets arrived 6 days late, email Jan 22"); optional for internal. Scope change also offers an optional "Linked task" field (ID of the new task created for the extra work).
4. **Late-logging warning:** if today (Asia/Manila) is after the current committed date (baseline + approved excused extensions, as returned by 512), the dialog shows, above the reasons, a non-dismissable line: *"The deadline (Feb 5) has passed. This change is recorded, but it can't excuse the delay: on-time is still judged against Feb 5."* Client delay / scope change stay selectable (the record is still useful); the confirm button reads "Record change" instead of "Submit for approval".
5. **What happens next, stated in the dialog footer (D5):** excusable + on time → "A PM who doesn't own this project, or an admin, will review it on the Exceptions page." If the person editing owns the project, add: "You can't approve changes on your own project." Internal or late → "No review needed. It's logged as not excused." (The Exceptions page, task 526, hides Approve for the owner and shows the same sentence.)
6. **Commit model:** the date takes effect immediately on confirm (it's the working date); the excuse is pending until approved (526). Cancel or Escape reverts the field to the previous value and makes no request.
7. **One request:** the date and the reason go in the same call (see API contract), so a date can never change without its log row. On error the field reverts and the dialog shows the error inline, keeping what the user typed.
8. **Date inputs commit on blur / Enter, not on every `onChange`.** Native `type="date"` fires `onChange` while the user types the year digit by digit; today each fires a PATCH. With a gate in front it would open the dialog per keystroke.
9. **Timeline deliverable schedule editor** (revised D1, spec 1796289220-fb52: on-time is per task and per programme deliverable). `_onboarding-detail.tsx` `handleScheduleChange` (l. ~543) calls `PATCH /api/projects/[projectId]/programme/deliverables/[deliverableKey]/schedule` on drag-resize or move. When a drag moves a deliverable's due day (`day_end`) later on a programme whose kickoff is confirmed, open the dialog on drop. The subject line names the deliverable and its phase ("Phase 2 · Brand kit: Feb 3 → Feb 6"). Cancel snaps the bar back. Moving earlier or changing only `day_start` opens nothing. The phase's own date follows its deliverables, so there's no second prompt for the phase. Before implementing, check whether the 14 Phase 1 checklist items (`tasks.kind='checklist'`, due on Phase 1's date) have any date editor of their own: `grep -rn "kind.*checklist" src --include='*.tsx'`. If one exists, gate it too; if not, they move only through kickoff or Phase 1.
10. **Baseline correction (Q5, resolved by Orchestrator 2026-12-03):** an admin or PM can correct the baseline itself when the first date was entered wrong. This is a separate action, not a fourth reason in the dialog: a "Correct original date" link under the due-date field (shown only to those roles, and only while a baseline exists) opens the same dialog in correction mode, with no reason list, a required note, and copy saying *"This changes the date on-time is judged against. Use it only for a date entered by mistake."* It is logged in `deadline_changes` with `reason = baseline_correction`. API shape to agree with 512.
11. **Permissions:** no new key. Whoever can edit the date today (`perm.canEditDetails`, programme `WRITE_ROLES` / deliverables RLS) sees the dialog. Approval is task 526.
12. **Programme kickoff (D14, contract in task 532):** in `_programme-notes-bar.tsx`, once the kickoff is confirmed (`projects.kickoff_confirmed_at` set), saving a *later* kickoff date opens the dialog in kickoff mode: same three reasons and note rules, one reason for the whole change, and a summary of what moves, counting phases and deliverables ("Moves 3 phases and 9 deliverables by +3 days", then up to 5 lines like "Phase 2 · Brand kit due Feb 3 → Feb 6" and "and N more"). Sent as `{ kickoff_date, date_change }`; 532 stamps the reason on every phase it moves. The first confirmation and an earlier kickoff open no dialog. The late warning uses the earliest committed date among the phases that move.
13. **Accessibility:** `role="dialog"`, `aria-modal`, labelled by its title; reasons are a `fieldset`/`legend` radio group; focus moves to the first radio on open and returns to the date field on close; the late warning is in the dialog's description (`aria-describedby`) so it's read on open; error text is linked to its field; no colour-only meaning (warning has an icon + text).

## UI

```
┌ Why is the due date moving? ─────────────────────── ✕ ┐
│ TSK-1150 · Booking widget                             │
│ Feb 3  →  Feb 8   (+5 days)                           │
│                                                       │
│ ⚠ (only when late) The deadline (Feb 3) has passed…   │
│                                                       │
│ Can be excused if logged before the deadline          │
│ ○ Client delay   Waiting on the client: content,      │
│                  access, approval or feedback          │
│ ○ Scope change   The client asked for something that   │
│                  wasn't in the agreed scope            │
│ Tracked, not excused                                  │
│ ○ Our side       We under-estimated, were blocked     │
│                  internally, or re-planned             │
│                                                       │
│ What happened? (required)                             │
│ [ Brand assets arrived 6 days late (email Jan 22) ]   │
│ Linked task (scope change only, optional) [TSK-____]  │
│                                                       │
│ A PM who doesn't own this project will review it.     │
│                        [Cancel]  [Submit for approval]│
└───────────────────────────────────────────────────────┘
```

- Hub v2 styling: white panel, `line` border + `sh-sm`, Space Grotesk title only, Inter everywhere else, dates in JetBrains Mono. Confirm button is **blue** (submits), never orange (the page's one CTA stays the page's).
- Warning line: `warnb` background, `warn` text, lucide `AlertTriangle`. Not red: nothing failed.
- 390 px: full-width sheet pinned to the bottom, buttons stacked full width, 44 px targets.
- Confirm is disabled until a reason is chosen and a required note has at least 10 characters; the button shows a spinner while saving (loading state on every async action).

## API contract (to confirm with 512)

Proposal: the existing PATCH routes accept the reason next to the date, and 512 writes `deadline_changes` in the same request.

```jsonc
// PATCH /api/v2/tasks/[taskId], /api/v2/tickets/[ticketId], phase schedule route
{ "due_date": "2027-02-08",
  "date_change": { "reason": "client_delay" | "scope_change" | "internal" | "baseline_correction",
                   "note": "…", "linked_task_id": "uuid" | null } }
// 422 { "error": "date_change_required" }  when a baselined date moves later/clears without it
// 200 includes { "date_change": { id, excusable, logged_late, committed_date } }
```

The dialog needs the committed date before it opens (for the late warning). Either the record payload already carries `committed_date`, or 512 adds it to the task/ticket/phase GET. Until 512's migration is applied, routes return no baseline: the dialog then doesn't open and edits behave as today (graceful degrade on `42703`).

## Out of Scope

- Approve / reject UI (526, Exceptions page). Waiting-on-client pauses for SLA (status, not dates).
- Server-side writes (Zoho / Desk import, StackShift, kickoff seeding): 512 decides how those are logged.
- Start dates, due *time* fields.

## Proposed File Changes

| File | Change |
|---|---|
| `src/components/reason-dialog/reason-dialog.tsx` | **New, shared**: a generic reason dialog (title, subject line, reason options with help text, per-reason note rule, optional warning and summary slots, footer line, bottom sheet under 560px). Used by 514 (date change, kickoff) and 533 (On hold). |
| `src/components/reason-dialog/use-date-change-gate.ts` | **New**: `useDateChangeGate()` returning `request(oldDate, newDate, ctx) → Promise<DateChange | null>` and the rendered dialog. Focus handling copied from `hr/_components/modal.tsx` (`ConfirmDialog` takes a string body only, so it can't hold the form). |
| `src/app/(hub)/projects/[classification]/[projectId]/tasks/[taskId]/_task-detail.tsx` | Due date: commit on blur/Enter, gate, send `date_change` (l. ~365). |
| `src/app/(hub)/projects/[classification]/[projectId]/tickets/[ticketId]/_ticket-detail.tsx` | Same (l. ~294). |
| `src/app/(hub)/projects/_shared/_task-drawer.tsx` | Same (l. ~160). |
| `src/app/(hub)/projects/[classification]/[projectId]/_programme-notes-bar.tsx` | Kickoff Save (l. ~54): gate when confirmed and later; send `date_change`; needs `kickoffConfirmedAt` passed in. |
| `src/app/(hub)/projects/[classification]/[projectId]/_onboarding-detail.tsx` | Timeline deliverable schedule editor: gate `handleScheduleChange` when a deliverable's `day_end` moves later (confirmed kickoff only); send `date_change` to the deliverables `…/schedule` route; snap back on cancel. |
| `src/app/(hub)/projects/legacy/[projectId]/tasks/[taskId]/_task-detail.tsx`, `…/tickets/[ticketId]/_ticket-detail.tsx`, `…/milestones/[milestoneId]/_milestone-detail.tsx` | Gate (R13: legacy pages included). |
| `milestones/[milestoneId]/_milestone-detail.tsx`, `_milestone-row-form.tsx` (edit mode), `_milestone-bar.tsx` (inline date, l. ~92, also saves on every `onChange`) | Gate: `milestones` is a compat view over `project_phases` (migration 160), so these write the same rows. |

## Open Questions (all resolved 2026-12-03)

- ~~Q1 Moving a date earlier~~ **R12:** no prompt; still logged by 512.
- ~~Q2 Legacy project pages~~ **R13:** gated too.
- ~~Q3~~ **D1:** every `project_phases` row is scored; every phase edit is gated.
- ~~Q4 Clearing a committed date~~ **R12:** same reason prompt as moving it later.
- ~~Q5 Typo window~~ **Orchestrator:** no window; admin/PM baseline correction (requirement 10).
- ~~Q6 Project tickets~~ **R13:** gated everywhere, filed project tickets included.

## Acceptance Criteria

1. Changing a baselined due date later on task detail, ticket detail (v2 and legacy pages, R13), milestone detail/bar, task drawer and phase schedule always opens the dialog; no PATCH is sent until confirm.
2. Cancel / Escape / ✕ restores the previous date everywhere, including the dragged phase bar; no request sent.
3. Typing a date digit by digit opens the dialog once, on blur or Enter, in every gated field, including the two that save on every `onChange` today: `_task-drawer.tsx:160` and `_milestone-bar.tsx:92`.
4. Reasons appear in the order client delay, scope change, our side; none pre-selected; confirm disabled until valid.
5. When today is after the committed date, the late warning is shown and read by a screen reader on open, and the footer says it won't be excused.
6. A 4xx/5xx from the route keeps the dialog open with the error inline and the old date restored on cancel.
7. Moving a date earlier saves without the prompt; clearing a committed date opens it.
8. Setting the first due date, creating a task, and subtasks following the parent never open the dialog.
9. Keyboard only: open, choose, type, confirm, and focus returns to the date field. Works at 390 px (bottom sheet) in light and dark.
10. An admin/PM "Correct original date" writes one `deadline_changes` row with `reason = baseline_correction` and moves the baseline; the link is hidden for other roles.
11. As the project owner, the footer shows "You can't approve changes on your own project."
12. Kickoff: once confirmed, saving a later kickoff opens the dialog once and shows the count of phases and deliverables that move; cancel keeps the old kickoff; an earlier kickoff saves without the dialog.
13. Timeline: dragging a deliverable's due day later opens the dialog on drop and sends `date_change` to the schedule route; cancel snaps the bar back; dragging it earlier or moving only its start opens nothing.
14. With 512's migration not applied, editing a date behaves exactly as today (no dialog, no error).

## Verification

`npx tsc --noEmit`; browser walk-through of criteria 1–14 at 1440 and 390, light and dark, with a staging project whose dates straddle today; QA (517) confirms each confirm writes exactly one `deadline_changes` row with the chosen reason and `recorded_at`.
