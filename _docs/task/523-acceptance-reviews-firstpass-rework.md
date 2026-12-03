# 523: Client acceptance outcomes (`acceptance_reviews`) + first-pass and rework loaders

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; outcomes must be recorded from Jan 1)
**Type:** feature + migration
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Spec Measures: First-pass acceptance, Rework; D4, D5.

---

## Overview

Each time work leaves `for_client_approval`, the client's outcome is recorded once:

| Outcome | Return reason | Counts as |
|---------|---------------|-----------|
| `accepted` | — | first-pass ✓ |
| `accepted_minor` | — | first-pass ✓ |
| `major_correction` | `not_as_instructed` | first-pass ✗ and rework ✓ (D4) |
| `major_correction` | `client_changed` | first-pass ✗, not rework |
| `major_correction` | `new_scope` | first-pass ✗, not rework (the new work becomes a new task) |
| `new_request` | — | excluded from both |

- **First-pass rate** = (accepted + accepted_minor) ÷ (all outcomes except `new_request`), first submission only.
- **Rework rate** = reworked (`not_as_instructed`) ÷ submissions (all outcomes except `new_request`).

A PM records the outcome on the status change itself. When a developer moves the work instead, the status still saves, and the missing outcome waits on the overview for the project PM (526 item 18). Every exit from `for_client_approval` is a `status_events` row (511), so a missing outcome can always be found.

## Requirements

- [ ] Migration: `acceptance_reviews` with these columns:
  - `id uuid`
  - `entity_type` (`'task'|'ticket'`)
  - `entity_id uuid`
  - `exit_event_id bigint unique references status_events(id)`: the exit this outcome belongs to
  - `submission_no int`: the ordinal of that exit for the entity (1 = first submission)
  - `outcome` (check, see Overview)
  - `return_reason` (check; required if and only if `outcome = 'major_correction'`)
  - `note text`
  - `recorded_by uuid`
  - `recorded_at timestamptz default now()`
  - Index on `(entity_type, entity_id)`.
  - RLS: staff read via `get_my_role()`. Inserts go only through the RPC below.
- [ ] RPC `set_status_with_acceptance(p_entity_type, p_entity_id, p_status, p_outcome, p_return_reason, p_note)`, `security invoker`: in one transaction it updates the status. 511's trigger writes the exit event, and the RPC inserts the review linked to that event when an outcome is given.
  - It raises `acceptance_required` when the caller is pm/admin, the current status is `for_client_approval`, the new status differs, and no outcome was given.
  - Other callers (developer assignees) save without an outcome.
  - Same atomic pattern as 512's `set_due_date()`.
- [ ] `POST /api/performance/outcomes` `{ exit_event_id, outcome, return_reason?, note? }` records a missing outcome later. It is allowed for the project owner PM or an admin (D5); 409 if that exit already has one.
  - `outcomes_missing` on the overview (519) = exits from `for_client_approval` in the period that have no review.
- [ ] `GET /api/performance/outcomes?status=missing` (UI/UX 526, "Client outcomes to record" on `/performance/exceptions#outcomes`) → `[{ exit_event_id, type: 'task'|'ticket', id, display_id, title, project, moved_by, moved_at, to_status, can_record, href }]`.
  - Rows are exits from `for_client_approval` (`status_events`) with no review, newest first, paginated, test data excluded.
  - `can_record` = the caller is the project owner PM or an admin, the same rule as the POST.
  - Returns `{ items, hidden_count }` (R19: only rows from projects the caller can open, via 519's `viewerProjectFilter()`; plus `hidden_count`; nothing from hidden projects in the response). `outcomes_missing` on the overview stays team-wide.
  - Guard: `nav.team_performance`.
- [ ] Outcome values are exact, used in both the RPC and the POST: `accepted | accepted_minor | major_correction | new_request`. Return reasons: `not_as_instructed | client_changed | new_scope`.
- [ ] Routes that change status call the RPC when leaving `for_client_approval`, and map the error to 422 `{ error: "acceptance_required" }`:
  - `src/app/api/v2/tasks/[taskId]/route.ts`
  - `src/app/api/v2/tickets/[ticketId]/route.ts` (filed tickets use the same status set)
  - MCP `src/lib/mcp/tools/update-task.ts`: new `acceptance_outcome` / `acceptance_return_reason` args, error `acceptance_required`; update `_docs/mcp-tools.md` in the same change.
  - Verify at implement time that the task move route (`v2/tasks/[taskId]/move`) never changes status (it reorders/moves only today).
- [ ] D5: the project PM records outcomes, inline when they make the move, otherwise afterwards through the endpoint above. A developer is never blocked (UI/UX 526 item 18).
- [ ] Loaders `src/lib/scorecard/measures/firstpass.ts` and `rework.ts` → `{ good, total, items }` for a quarter, by `recorded_at` (Manila).
  - First-pass: rows with `submission_no = 1`, excluding `new_request`.
  - Rework: all rows excluding `new_request`; good = `not_as_instructed`.
  - Test entities excluded. Paginated. `42P01` → `{ unavailable: true }`.
- [ ] Pure `firstPassCounts(reviews)` / `reworkCounts(reviews)` with a `.check.ts` covering D4 (a rework drops both) and `new_request` exclusion.

## Out of Scope / Must-Not-Change

- Outcome prompt UI (526, UI/UX). Instruction-baseline snapshot (spec answer b) is not needed for scoring and is not built.
- On-time's use of `for_client_approval` (519, R5) reads `status_events`, not this table.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_acceptance_reviews.sql` | Create | Table, RLS, RPC. |
| `src/app/api/performance/outcomes/route.ts` | Create | GET missing outcomes; POST to record one. |
| `src/app/api/v2/tasks/[taskId]/route.ts`, `src/app/api/v2/tickets/[ticketId]/route.ts` | Modify | Leaving `for_client_approval` → RPC, 422/403. |
| `src/lib/mcp/tools/update-task.ts`, `_docs/mcp-tools.md` | Modify | Acceptance args. |
| `src/lib/scorecard/measures/firstpass.ts`, `rework.ts`, `src/lib/scorecard/acceptance.ts` + `.check.ts` | Create | Loaders + pure counts. |
| `src/types/database.ts` | Modify | Types. |

## Acceptance Criteria

- [ ] A1 (pre-merge, PGlite) moving a task from `for_client_approval` to `in_progress` without an outcome raises; with `major_correction`/`not_as_instructed` it writes one review with `submission_no = 1`; the next exit writes `submission_no = 2`; `major_correction` without a reason raises.
- [ ] A2 (pre-merge) `npx tsx src/lib/scorecard/acceptance.check.ts` passes (D4, new_request, first submission only).
- [ ] A3 (post-deploy) on a test task:
  - As pm, PATCH out of `for_client_approval` with no `acceptance` → 422.
  - As pm with `accepted` → 200 and one row.
  - As a developer assignee → 200 with no row; the overview's `outcomes_missing` goes up by 1; the project PM records it via `POST /api/performance/outcomes` → 200, and the count goes back down.
- [ ] A4 (post-deploy) MCP `update_task` leaving `for_client_approval` without the outcome → `acceptance_required`.
- [ ] A5 no-regression: other status changes (e.g. `open → in_progress`) need nothing new; `npx tsc --noEmit` clean.

## Coordination

- Same PATCH routes as 512 (`set_due_date`): land after 512, keep both RPC calls (due date first, then status, then other fields).
- 460 (Planned) touches task status changes: rebase on conflict.
- 519 composes these loaders. 526 builds the prompt.

## Open Decisions

- **O1 RESOLVED (UI/UX 526 Q1 proposal, adopted by Backend):** pm/admin record inline; developers aren't blocked, and the outcome is recorded afterwards by the project PM.
- **O2 NON-BLOCKING: entities.** Default: tasks and filed tickets (both use `for_client_approval`). Programme deliverables have no approval status and are not included.
- **O3 NON-BLOCKING: outcomes still missing at the quarter freeze.** Default: excluded from first-pass and rework counts, and listed on the overview until recorded. The alternative, counting them as failures, would penalise the team for a PM's missing click. Confirm.

## Operator Steps

1. Apply the migration before deploying the route change (route degrades on `42883` to a plain status update with a warning).
