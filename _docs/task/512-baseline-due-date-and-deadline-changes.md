# 512: Baseline due dates (set once) + `deadline_changes` log + exceptions decision API

**Created:** 2026-12-03
**Priority:** HIGH (must be in production before 2027-01-01; blocker B2)
**Type:** feature + migration
**Recommended Tier:** deep
**Status:** Planned (planning only; D1–D15 signed 2026-12-03, spec 1796287135-003b; no migration until the user approves implementation). Programme phases (`source='programme'`) are handled by task 532.

Part of Team Performance (spec `544f4de4-…`), Sprint 0. UI for the reason dialog is task 514.

---

## Overview

On-time delivery is judged against the *original* committed date plus *excused* extensions logged *before* the original deadline (slide 13). Today `tasks.due_date`, `tickets.due_date`, and `project_phases.due_date` (also written through the `milestones` compat view) hold only the current value, and delay notes (migration 177, written not applied) are one free-text note per phase with no old/new date or approver.

Smallest complete change: a **trigger** freezes `baseline_due_date` on first non-null due date and **auto-logs every due-date change** into `deadline_changes`, so no write path can skip it. The reason travels **in the same transaction** as the date change: Hub edits go through one RPC, `set_due_date()`, which puts the reason in transaction-local settings (`set_config(..., true)`) for the trigger to write into the same log row. One write, no rows left without their reason. Programme phase dates (bulk-recomputed from the kickoff) use the same mechanism in task 532.

## Requirements

- [ ] `baseline_due_date date` on `tasks`, `tickets`, `project_phases` (`milestones` is a view over it, migration 160; no trigger there). BEFORE INSERT/UPDATE trigger: `if new.baseline_due_date is null and new.due_date is not null then new.baseline_due_date := new.due_date`; any attempt to change a non-null baseline is reverted to the old value (set once), **except** when the transaction-local flag `app.baseline_correction = 'on'` is set (only `correct_baseline()` and 532's kickoff RPC set it). **Rows with `source = 'programme'` are skipped by this trigger and by the log trigger**: 532 sets their baseline and logs their moves.
- [ ] Baseline correction (reason `baseline_correction`, replaces fixing a typo'd baseline with `internal`, which would judge on-time against a wrong date): RPC `correct_baseline(p_entity_type, p_entity_id, p_new_date, p_note)` — `security definer`, allowed for `get_my_role() in ('admin','super_admin','pm')`, note required; sets the flag, updates `baseline_due_date`, inserts a `deadline_changes` row `{old_date: old baseline, new_date, reason:'baseline_correction', recorded_by: auth.uid()}`. Exposed as `POST /api/v2/deadline-changes/baseline-correction`. Not approvable, never excused, never counts as an extension; scoring treats it as "the baseline was always this" and the exceptions page (526) lists it for audit.
- [ ] Back-fill in the migration: `baseline_due_date = due_date` where null, except `project_phases.source = 'programme'` (532 back-fills those per D14), so open work on Jan 1 has a baseline equal to its Dec 31 date.
- [ ] `deadline_changes (id uuid pk, entity_type text check in ('task','ticket','project_phase','project_deliverable'), entity_id uuid, old_date date, new_date date, reason text null check in ('scope_change','client_delay','internal','baseline_correction'), note text, linked_task_id uuid null references tasks(id) on delete set null, recorded_at timestamptz default now(), recorded_by uuid null, reason_set_at timestamptz null, decision text null check (decision in ('approve','acknowledge','reject')), approved_by uuid null, approved_at timestamptz null)` (`approved_by` / `approved_at` hold whoever made the decision and when, for any of the three; "approved" in the rules below means `decision = 'approve'`)`, index `(entity_type, entity_id, recorded_at)`.
- [ ] AFTER UPDATE OF due_date trigger (WHEN `old.due_date is not null and old.due_date is distinct from new.due_date`; a first-ever date is the baseline, not a change, so no row) inserts a row with `recorded_by = auth.uid()`, and `reason`, `note`, `linked_task_id` from `nullif(current_setting('app.date_change_reason', true), '')`, `app.date_change_note` and `app.date_change_linked_task_id`; `reason_set_at = now()` when the reason is present. Without those settings (MCP, polls, create routes, subtasks) the row has `reason = null` (= unexplained, not excused). `recorded_at` is the proof of "logged before the original deadline".
- [ ] RPC `set_due_date(p_entity_type, p_entity_id, p_due_date date, p_reason, p_note, p_linked_task_id)`: `security invoker` (the caller's RLS still applies); sets the three settings with `set_config(name, value, true)` (transaction-local), then updates `due_date` on `tasks` / `tickets` / `project_phases`. Raises `P0001 date_change_required` if the row has a baseline, the new date is later than the current one (or null) and `p_reason` is null. Refuses `source = 'programme'` phases (use the kickoff flow, 532). One call = one transaction = date + reason together.
- [ ] Existing PATCH routes accept the reason inline (UI/UX contract for 514): `src/app/api/v2/tasks/[taskId]/route.ts`, `src/app/api/v2/tickets/[ticketId]/route.ts`, `src/app/api/v2/milestones/[milestoneId]/route.ts` (writes `project_phases` via the view; entity_type `project_phase`) take `{ due_date, date_change?: { reason: 'scope_change'|'client_delay'|'internal', note?, linked_task_id? } }`.
  - If the row has a baseline and the new `due_date` is **later** than the current one (or cleared) and `date_change` is missing → `422 { error: "date_change_required", committed_date }`. Earlier dates and first-time dates need no reason.
  - When the body has `due_date`, the route calls `set_due_date()` through the session client (after its existing permission checks) and maps `date_change_required` to 422. Remaining fields go through the existing `.update(patch)` without `due_date`. If that second update fails, the date and its reason are already saved together; the route returns 500 naming the fields that were not saved. No log row is ever left without its reason.
  - Response includes `committed_date` (from `committedDate()`).
  - R13 "gate everywhere": every path that **edits** a scored due date goes through `set_due_date()`: the three PATCH routes above (legacy pages and filed tickets use these same v2 routes; no other route edits task/ticket/phase due dates: `grep -rlnE "due_date" src/app/api src/lib/mcp | xargs grep -lE "\.update\("`) **and** MCP `update_task` (`src/lib/mcp/tools/update-task.ts:37`), which gains optional `date_change_reason` / `date_change_note` args and returns a tool error `date_change_required` instead of a 422. Create routes and first-ever dates need no reason. Programme phases are gated in 532. Only polls/imports (Zoho) remain log-only, with `reason = null`.
- [ ] API (session client; staff only):
  - `PATCH /api/v2/deadline-changes/[id]` `{ reason, note }` — adds a reason afterwards to a row logged without one (import/poll rows); sets `reason_set_at = now()`; only while not yet approved. Not part of the normal edit flow.
  - `POST /api/performance/exceptions/[id]/decision` `{ decision: 'approve' | 'acknowledge' | 'reject', note? }` (526's shape).
    - Who may decide (D5): allowed when `can('performance.approve_exception')` passes **and** the caller is not the project's owner (`project_members.is_owner`, migration 074) **and** not the row's `recorded_by`.
    - Errors: `403 { error: "own_project" | "own_change" }` for those two cases; plain 403 without the permission.
    - A decision is final: deciding an already-decided row → 409.
    - `approve` is offered only for excusable rows (`scope_change` / `client_delay` logged in time). `acknowledge` is for internal or late-logged rows (tracked, never excused). A wrong pairing → 422.
    - Admins pass the catalog check but are still refused on their own recorded change or project.
    - The project is resolved through the entity's `project_id`; entities with no project → admin only.
  - `GET /api/performance/exceptions?status=pending|all` (526): deadline changes (paginated, newest first) with entity type/ID/title, project, reason, from → to, recorded_at, before/after-deadline flag, decision and decider.
    - Also lists inbox tickets on hold with no reason (R3) as "Add a reason" rows.
    - Each row carries `can_decide` and `blocked_reason` (`own_project` | `own_change` | null) so the UI hides the buttons.
    - Returns `{ items, hidden_count }` (R19: only rows from projects the caller can open, via 519's `viewerProjectFilter()`; plus `hidden_count`; nothing from hidden projects in the response). The decision POST is already gated by permission and project ownership.
  - `GET /api/v2/deadline-changes?entity_type=&entity_id=` — `{ baseline_due_date, committed_date, items }` for an entity (514 dialog + 526 exceptions page). Paginate if a project-wide variant is added.
  - `POST /api/v2/deadline-changes/baseline-correction` `{ entity_type, entity_id, new_date, note }` → calls `correct_baseline()`.
- [ ] Excused = `reason in ('scope_change','client_delay') and approved and (reason_set_at at time zone 'Asia/Manila')::date <= baseline_due_date` (R6: logged on the deadline date itself still counts as before). Implemented as a pure helper `isExcused()` in `src/lib/scorecard/deadline.ts` with a `.check.ts` (cases: day before, same day 23:59 Manila → excused; next day 00:01 Manila → not); scoring (519) uses it.
- [ ] R12: moving a date **earlier** needs no reason but is still logged; **clearing** a committed date needs a reason (422 / `date_change_required`), like moving it later.
- [ ] RLS: staff read via `get_my_role()`; no client access; writes only through the trigger (insert) and the API via session client with an `update` policy limited to `get_my_role() in ('admin','super_admin','pm')` until D5 settles.
- [ ] All new-column reads in API code wrap `42703`/`42P01` → return `{ items: [], unavailable: true }` (migration may be unapplied).

## Out of Scope / Must-Not-Change

- Reason dialog UI (514), exceptions page (526).
- Do not change due-date write paths other than the three PATCH routes and MCP `update_task` (R13); create routes and polls stay as they are, the trigger covers them.
- Programme kickoff/re-materialisation (`programme/kickoff`, `lib/programme/store.ts`): task 532.
- Do not migrate or replace migration 177 delay notes; they remain free-text context.
- No notifications on new changes (escalation is 524).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_deadline_changes.sql` | Create | Columns, back-fill, triggers, table, RLS. Next free number after 511's. |
| `src/app/api/v2/deadline-changes/route.ts` | Create | GET list. |
| `src/app/api/v2/deadline-changes/[id]/route.ts` | Create | PATCH reason. |
| `src/app/api/performance/exceptions/route.ts`, `src/app/api/performance/exceptions/[id]/decision/route.ts` | Create | 526's exceptions list + decision (replaces the earlier `/approve` route). |
| `src/app/api/v2/deadline-changes/baseline-correction/route.ts` | Create | POST → `correct_baseline()` RPC. |
| `src/app/api/v2/tasks/[taskId]/route.ts`, `src/app/api/v2/tickets/[ticketId]/route.ts`, `src/app/api/v2/milestones/[milestoneId]/route.ts` | Modify | Accept `date_change`, 422 `date_change_required`, return `committed_date`. Keep existing permission checks (`getTicketEditPermission` etc.) unchanged. |
| `supabase/migrations/NNN_deadline_changes.sql` (same file) | — | Also holds `set_due_date()` and `correct_baseline()`. |
| `src/lib/mcp/tools/update-task.ts`, `_docs/mcp-tools.md` | Modify | R13: due-date edits via `set_due_date()`, reason args, `date_change_required` error. |
| `src/lib/permissions/catalog.ts` + `supabase/migrations/NNN_performance_approve_exception_seed.sql` | Modify / Create | D5: `performance.approve_exception` (default: admin/super_admin all, pm all, others none) + seed (moved here from 520). |
| `src/lib/scorecard/deadline.ts` + `deadline.check.ts` | Create | `isExcused()`, `committedDate()` (baseline + excused extensions). |
| `src/types/database.ts` | Modify | New table + columns. |
| `_docs/task/512-deadline-changes.sql-check.mjs` | Create | PGlite check of triggers. |

## Code Context

Due-date write paths the trigger must cover (all found by `grep -rnE "due_date\s*[:=]" src/app/api src/lib`):
- `src/app/api/v2/tasks/[taskId]/route.ts:62`, `src/app/api/v2/tickets/[ticketId]/route.ts:63`, `src/app/api/v2/milestones/[milestoneId]/route.ts:30`, subtasks `:179`, create routes in `v2/projects/[projectId]/{tasks,tickets,milestones}`.
- Programme: `src/lib/programme/store.ts:59-63` (`rematerialiseProgrammeDates`, 25-row `Promise.all` batches, adminClient) recomputes every programme row's dates when the kickoff moves. It is not one transaction, so transaction-local settings can't reach it; 532 replaces the batch with one RPC. Until then these rows are skipped by 512's triggers.
- Programme rows have `due_date = null` until `programme_started_at` is set (`programme-dates.ts` `patchFor` returns null dates without it). `programme/start` sets `programme_started_at = now()`; the PM confirms the real date later via `programme/kickoff` (task 455). Nothing in the schema records "kickoff confirmed", so the baseline moment is a policy question (D14, task 532).
- Pattern for `42703` fallback: `src/app/(hub)/desk/inbox/page.tsx`.

## Implementation Steps

1. Migration: columns → back-fill → baseline trigger → `deadline_changes` + RLS → change-log trigger (ordering matters: back-fill before the log trigger exists, so it logs nothing).
2. PGlite check: set-once, revert on baseline edit, one log row per real change, none on same value, back-fill row count.
3. `deadline.ts` + check (pure; examples: extension logged before deadline excused; logged after not; `internal` never moves committed date; unapproved never moves it).
4. Four new routes + the `date_change` handling in the three PATCH routes, session client, explicit role check like `desk/tickets/[ticketId]/status/route.ts:21-24`, zod body validation.
5. Types, tsc. PGlite check also covers: `set_due_date()` writes one row carrying the reason; a later date without a reason raises; a plain update with no settings writes `reason = null`; settings don't leak to the next transaction; programme rows are skipped.

## Acceptance Criteria

- [ ] A1 (pre-merge) `node _docs/task/512-deadline-changes.sql-check.mjs` passes (set-once, revert, one row per change, none on same value).
- [ ] A2 (pre-merge) `npx tsx src/lib/scorecard/deadline.check.ts` passes.
- [ ] A3 (post-deploy) move a test task's due date in the Hub → one `deadline_changes` row with old/new and your id; `baseline_due_date` unchanged.
- [ ] A4 (post-deploy) `PATCH /api/v2/deadline-changes/<id>` as pm with `{reason:"client_delay"}` → 200; second PATCH after approval → 409.
- [ ] A4b (post-deploy) PATCH a baselined test task's `due_date` later with no `date_change` → 422 `date_change_required` with `committed_date`; same with `date_change:{reason:"client_delay"}` → 200, log row has the reason and `reason_set_at` (same row, no row with `reason = null`); moving it earlier with no reason → 200.
- [ ] A4c (pre-merge, PGlite) `correct_baseline()` as pm changes the baseline and logs `baseline_correction`; as developer raises; a plain `update tasks set baseline_due_date = …` is still reverted.
- [ ] A5 (post-deploy) `POST /api/performance/exceptions/<id>/decision {decision:"approve"}`: as `developer` → 403; as the project's owner PM → 403 `own_project`; as the PM who recorded it → 403 `own_change`; as another PM → 200; as admin → 200; `approve` on an `internal` row → 422; as `client` any route → 403.
- [ ] A6 no-regression (post-deploy) change the kickoff on a test programme project: phase dates update as before; no `deadline_changes` rows for its `source='programme'` phases (until 532); no error.
- [ ] A6c (pre-merge, PGlite) setting a due date on a row that had none writes no `deadline_changes` row and sets the baseline.
- [ ] A4d (post-deploy) MCP `update_task` moving a baselined test task's date later without a reason → tool error `date_change_required`; with `date_change_reason:"client_delay"` → one log row with that reason. Clearing a date via PATCH without a reason → 422.
- [ ] A6b no-regression (post-deploy) PATCHing other task/ticket/phase fields (title, status, assignee) without `due_date` behaves exactly as before; developer assignee status-only edit still allowed.
- [ ] A7 no-regression (pre-merge) `npx tsc --noEmit` clean; `npx tsx src/lib/programme/__checks__/programme.check.ts` passes.

## Verification

```bash
npx tsc --noEmit
node _docs/task/512-deadline-changes.sql-check.mjs
npx tsx src/lib/scorecard/deadline.check.ts
npx tsx src/lib/programme/__checks__/programme.check.ts
```

## Coordination

- **511** same tables, same migration window; land after 511.
- **514** (UI/UX) consumes the PATCH `date_change` shape, the 422 and the deadline-changes routes; API shape here is the contract (agreed with UI/UX via Orchestrator 2026-12-03).
- **460 (Planned)** may edit the task PATCH route for status DMs: land in either order, rebase on conflict.
- **429 (In Progress)** owns programme writes to `project_phases`; 512 skips programme rows, so no overlap. The Orchestrator confirmed 429 doesn't recreate the table.
- **532** owns programme phases (kickoff RPC, baseline at kickoff confirmation); reuses `app.date_change_*` settings and the `app.baseline_correction` flag defined here. Land 512 first.
- **520** owns permission catalog seeds; see O1.

## Open Decisions

- **O1 RESOLVED (D5)** — project PM records; a different PM or an admin approves. Catalog key + seed are in this task.
- **O6 RESOLVED — typo'd baseline.** Reason `baseline_correction`, admin/PM only, logged, via `correct_baseline()` (Orchestrator 2026-12-03).
- **O7 RESOLVED — inline reason on PATCH.** Confirmed UI/UX's shape with two limits: 422 only when the date moves later (or is cleared) on a row with a baseline, and only on the three Hub PATCH routes (see Requirements).
- **O2 RESOLVED (D1 v2, spec 1796289220-fb52; D2)** — on-time items are dated tasks (incl. subtasks, see O9), programme deliverables (baseline + gate in 532) and the 14 Phase 1 checklist tasks (due on Phase 1's committed date; Phase 1 baseline in 532). Phases and handover are no longer items. Inbox tickets count via the SLA resolution deadline (D2), so they need no baseline. The `tasks` baseline trigger covers every row: top-level tasks, subtasks (created through `v2/tasks/[taskId]/subtasks` insert, edited through the gated `v2/tasks/[taskId]` PATCH) and checklist rows. R8 ("no due date = process failure") applies to tasks; checklist tasks inherit Phase 1's date and are never flagged.
- **O9 RESOLVED (R17, user-approved 2026-12-03) — subtasks as items.** Read-only count 2026-12-03 (non-test, `kind='task'`, project `tgjpkyiywktjktbsxcyr`): 3,514 top-level tasks (1,192 dated), 4,418 subtasks (3,007 dated). 2,235 dated subtasks have a dated parent, across 377 parents, and 1,592 of those are due **after** their parent. 819 dated subtasks are open; 320 were created since 2026-07-01. Recommendation: **count the lowest dated level**. A task is an on-time item if it has a due date and **no dated descendant**. A parent whose subtasks carry dates doesn't count itself (no double count, and no judging against a parent date that 1,592 subtasks already contradict). Undated subtasks are ignored and their dated parent counts. R8 flags a task only when neither it nor any ancestor or descendant has a date. Implementation is 519's loader (one pass over the task tree); nothing changes in 512.
- **O3 NON-BLOCKING — what timestamp proves "logged before the deadline"?** With `set_due_date()` the reason and the date change are written together, so `recorded_at = reason_set_at` for Hub edits; `reason_set_at` only differs for reasons added afterwards via PATCH (MCP/log-only rows). Default: `reason_set_at`.
- **O4 NON-BLOCKING — rejected extension.** Default: date stays moved (work is tracked against the new date), but on-time is judged on the baseline. Same as reason `internal`.
- **O5 RESOLVED — programme re-materialisation noise.** Not accepted as noise (each move would count as an unexcused late phase). Programme rows are excluded here and handled by 532 (D14).
- **O8 RESOLVED — two-statement shortcut removed** (Orchestrator 2026-12-03): the reason rides in the same transaction via `set_due_date()`.

## Operator Steps

1. Apply migration on production before 2026-12-23, **after** 511's.
2. After apply: `select count(*) from tasks where due_date is not null and baseline_due_date is null` → 0.

## Compatibility Touchpoints

- **MCP:** `update_task` gains `date_change_reason` (`scope_change|client_delay|internal`) and `date_change_note`; moving a baselined date later or clearing it without a reason returns `date_change_required`. Per CLAUDE.md, update `_docs/mcp-tools.md` in the same change (no new tool registered).
