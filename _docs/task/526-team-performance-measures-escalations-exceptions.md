# 526: Measure pages, Escalations, Exceptions approval, risk chips, client-outcome prompt

**Created:** 2026-12-03
**Priority:** HIGH (laid out in Sprint 1, finished in Sprint 2 by Dec 23)
**Type:** feature (UI)
**Owner:** UI/UX Expert · reviewed by Orchestrator
**Depends on:** 512 (deadline_changes + approval rule D5), 519 (measure loaders), 523 (client outcomes), 524 (risk levels), 533 (hold reasons), 521 (shell, routes, nav)
**Status:** DRAFT. **API confirmed by Backend 2026-12-03** (docs 518/519/512/523/524/525/529); differences folded in below. No code until approved.

---

## Overview

The inner pages behind the six channels, plus the two queues PMs act on: escalations and exceptions. Also two small additions to existing project screens: a risk chip on task and ticket rows, and the client-outcome prompt when work leaves `for_client_approval` (D5: the project PM records it).

## Requirements

### Measure pages: `/performance/[measure]` (ontime, sla, firstpass, rework, process, improve)

1. **Header:** name, weight, target, "Q1 2027 to date".
2. **The calculation in one sentence**, e.g. "Target is 90% of 20 = 18. We have 16, so 16 ÷ 18 gives 26.7 of 30 points." For rework: "Allowed: 10% of 40 = 4…". Sentence text comes from the API numbers; the UI does no score maths.
3. **What-if ladder** (deck slides 7–8): 4 steps with the current step highlighted. The API returns the steps.
4. **Two short panels:** "Counts" / "Not held against us" with one example each. Copy comes from the spec measure definitions, kept in a page-local constant.
5. **"Counted this quarter" table, paginated** (50 per page, server-side):
   - Columns: type label (Task / Deliverable / Ticket, D1 revised + D2), ID in mono where one exists, title, project, committed date, delivered/resolved date, outcome pill.
   - Outcome pill text, never colour alone: On time, Late, Excused · client delay logged Jan 24, Met, Missed resolution, Counts, Fails, Not counted, Pass, Fail.
   - Each row links to the item.
   - "Nothing due" empty state (D7).
6. **On-time "excused" rows** link to the exception that excused them.
6a. **Visibility (R19):** totals, sentence and ladder are the same for everyone; the item table lists only items from projects the viewer can open. Under the table, when `hidden_count > 0`: "N more items from projects you can't open are counted but not listed." (plain muted text, no link).

### Escalations: `/performance/escalations`

7. **Filter:** All / Critical / Overdue / High risk / Stale, with a count on each (segmented, `aria-pressed`).
8. **Columns:** level pill, item (type + ID + title), project, assignee, due, last activity, notified channels. The assignee is shown so the item gets routed. Nothing on the page counts, ranks or groups by person (team-only rule).
9. **Ladder note** at the bottom, with the D10/R10 numbers: Stale after 2 business days, High risk at 2 days left, Critical at 1 day left, Overdue daily digest, all-hands after 2 real hours for Critical tickets.
9a. **Visibility (R19, confirmed in 524):** the list shows only items from projects the viewer can open; the filter counts come from the API's `counts` (visible items only), and a line under the table reads "N more escalated items from projects you can't open." The overview's attention list follows the same rule.
10. **Test projects:** escalations are visible to Test Users only (R15). The API filters them.

### Exceptions: `/performance/exceptions`

11. **Table:** ID, what moved (type + ID + title, project, note), reason, from → to (or "→ no due date"), logged (date and "before/after deadline"), status pill, actions. Waiting-on-client holds (533) are listed as claims, with the hold note and the paused interval.
12. **Actions per D5 (Backend computes the rule):** each row carries `can_decide` and `blocked_reason` (`own_project` | `own_change` | null).
    - Excusable rows (scope change or client delay, logged on or before the deadline): Approve / Reject.
    - All other rows: Acknowledge / Reject, with the note "Tracked, not excused" or "Logged too late to excuse".
    - `can_decide: false`: no buttons; the row says "You can't approve changes on your own project" (`own_project`) or "You can't approve a change you recorded" (`own_change`).
    - The UI doesn't re-derive the rule. A 403 or 422 from the decision route shows inline.
13. **Optimistic disable while saving**, an inline error on failure, and the row updates in place. Approvals show "Approved by <name>, <time>" (a record of the decision, not a score).
14. **D15 window:** an exception approved after its quarter is final shows "Counted in no quarter: Q1 was final on Apr 7".
14a. **Visibility (R19, confirmed in 512/523):** the deadline-change list and the "Client outcomes to record" list each show only items from projects the viewer can open. When `hidden_count > 0` a muted line under each list reads "N more from projects you can't open." Hidden rows carry no title, ID or project. Only developers can get a non-zero count, so in practice PMs and admins never see the line.
15. **Filter:** Pending (default) / All; holds without a reason are listed under Pending as "Add a reason" links to the ticket (R3).

### Risk chips in existing lists

16. Show a `risk_level` pill (High risk, Critical, Overdue, Stale) next to the status on:
    - task rows: `_task-row.tsx`, `_board-view.tsx` cards;
    - ticket rows: `_ticket-list-view.tsx`, `_ticket-board-view.tsx`;
    - the Desk Inbox table.
    It's separate from the person-set priority (spec CTO d). Hidden when null, and hidden on checklist rows. Degrades if the column is missing (`42703`).

### Client-outcome prompt (523)

17. **Outcome prompt on leaving `for_client_approval`:** shown to PMs and admins; the route requires the outcome from them (422 `acceptance_required`). Choices: Accepted · Accepted with minor tweaks · Major correction · New request.
    - Major correction also asks for a return reason: Not as instructed (rework) · Client changed or forgot (not counted) · New scope (becomes a new task).
    - Same dialog shell as 514 (`src/components/reason-dialog/`). Copy says what each choice does to first-pass and rework (D4).
    - If a 422 `acceptance_required` arrives anyway (e.g. a role the UI didn't expect), open the prompt then and resend.
    - Status writers to gate:
      - task detail (v2 + legacy)
      - `_task-drawer.tsx`
      - board drag in `_board-view.tsx` (drop opens the prompt; cancel snaps the card back)
      - ticket detail (v2 + legacy)
      - `_ticket-list-view.tsx` and `_ticket-board-view.tsx`
    - Before implementing: `grep -rn "for_client_approval" src --include='*.tsx'`.
18. **A developer moving work out of client approval:** no prompt; the status saves (Backend accepts it without an outcome). The exit shows up in "Client outcomes to record" for the project PM.
19. **"Client outcomes to record"**: a second section on the Exceptions page, below the deadline changes, opened by the overview's "Client outcomes not recorded" link (`/performance/exceptions#outcomes`).
    - One row per exit: item (type + ID + title), project, who moved it and when, the status it moved to, then "Record outcome". Newest first, paginated like the measure tables.
    - "Record outcome" opens the same outcome prompt and posts to `POST /api/performance/outcomes { exit_event_id, outcome, return_reason?, note? }`.
    - Shown only when `can_record` is true (the project owner PM or an admin). For everyone else the row reads "The project PM records this".
    - Empty state: icon + "Every client outcome is recorded."

## API (proposal for Backend)

```jsonc
// GET /api/performance/measures/[key]?quarter=2027-Q1&page=1
{ "key": "ontime", "weight": 30, "points": 26.7, "numerator": 16, "denominator": 20, "target": 0.9,
  "nothing_due": false, "ladder": [ { "count": 18, "points": 30, "current": false } ],
  "items": [ { "type": "task" | "deliverable" | "ticket", "id": "uuid", "display_id": "TSK-1150" | null,
               "title": "…", "project": "…", "committed": "2027-02-08", "done": "2027-02-07" | null,
               "outcome": "on_time" | "late" | "excused" | "met" | "missed_response" | "missed_resolution" | "counts" | "fails" | "not_counted" | "pass" | "fail",
               "outcome_note": "client delay logged Jan 24" | null, "exception_id": "uuid" | null, "href": "/…" } ],
  "page": 1, "pages": 3, "hidden_count": 2 }   // R19 (confirmed in 519): counted items the viewer can't open
// GET /api/performance/escalations?level=critical   → { items: [...], counts: { critical, overdue, high_risk, stale }, hidden_count }  (R19, confirmed in 524)
// GET /api/performance/exceptions?status=pending|all   → { items: [...], hidden_count }  (R19, 512)
// POST /api/performance/exceptions/[id]/decision { "decision": "approve" | "acknowledge" | "reject", "note"? }
//   rows carry "can_decide": bool, "blocked_reason": "own_project" | "own_change" | null
//   403 own_project | own_change · 422 when "approve" is sent on a non-excusable row or "acknowledge" on an excusable one
// GET /api/performance/outcomes?status=missing   (confirmed in 523: newest first, paginated, test data excluded, guard nav.team_performance)
//   { items: [ { "exit_event_id", "type": "task" | "ticket", "id", "display_id", "title", "project", "moved_by", "moved_at", "to_status", "can_record": bool, "href" } ], hidden_count }
// POST /api/performance/outcomes { "exit_event_id", "outcome": "accepted" | "accepted_minor" | "major_correction" | "new_request",
//   "return_reason": "not_as_instructed" | "client_changed" | "new_scope" (required only for major_correction), "note"? }
```

## Reuse

- `SectionCard` and `Chip` from `dashboard-shared.tsx`.
- `src/components/reason-dialog/` (from 514) for the outcome prompt.
- Hand-rolled pills.
- The `.stack` card pattern under 560px from the prototype: tables become label/value cards with full-width actions.

## Out of Scope

Spot-checks (527), improvements and quarter history (530), notification delivery (524), any payout text.

## Open Questions (resolved by Orchestrator 2026-12-03)

- ~~Q1~~ A developer leaving `for_client_approval` isn't blocked; the PM sees "Client outcome not recorded" (requirement 18).
- ~~Q2~~ No quarter switcher until Q2 2027 exists.
- Schedule: if 523 or 524 slips, the risk chips (requirement 16) are cut first.

## Acceptance Criteria

1. Each of the six measure pages shows the sentence, ladder (where it applies), panels and a paginated item table. Tasks, deliverables and tickets are labelled by type. Each "Excused" row links to its exception.
2. A measure with nothing to count shows "Nothing due" and full points.
3. The Escalations filter works and counts match the list. No per-person totals anywhere.
4. Exceptions:
   - The owner and the recorder see the reason they can't approve, and no buttons.
   - Another PM or an admin can approve, acknowledge or reject; the row updates; a forced 403 shows inline.
5. Risk chips appear on task and ticket rows and in the Inbox, hidden when null and on checklist rows. The pages still load if the column is missing.
6. As a PM or admin, leaving client approval from every listed writer opens the outcome prompt for the project PM. Cancel restores the status (board card snaps back). Major correction requires a return reason.
7. At 390px every table becomes stacked cards with reachable actions; nothing overflows.
8. `grep -riE "payout|pool|₱|peso" src/app/(hub)/performance` → nothing.
9. Keyboard only works end to end; pills always carry text.
10. As a developer, leaving client approval saves with no prompt, and the exit is listed under "Client outcomes to record"; the project PM can record it there, other PMs see "The project PM records this".
11. Approve appears only on excusable rows and Acknowledge on the rest; a forced wrong decision returns 422, shown inline.
12. A PM who can't open a counted project sees the same totals as an admin, fewer table rows, and the "N more items … counted but not listed" line; the line is absent when nothing is hidden.

## Verification

`npx tsc --noEmit`; browser at 1440 and 390 with a PM who owns a test project and one who doesn't; QA 528 permissions/test-data matrix.
