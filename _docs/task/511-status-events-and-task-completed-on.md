# 511: Status-change log (`status_events`) + stamp `tasks.completed_on` on close

**Created:** 2026-12-03
**Priority:** HIGH (must be in production before 2027-01-01; blockers B1, B3)
**Type:** feature + migration
**Recommended Tier:** deep (data model, triggers on four hot tables)
**Status:** Planned (planning only; approach approved by Orchestrator 2026-12-03; no migration until G0)

Part of Team Performance (spec artifact `544f4de4-…`, sprint plan `46b96f5e-…`), Sprint 0 capture layer.

---

## Overview

Scoring Q1 2027 needs to know *when* tasks, tickets and phases changed status (SLA pause on waiting-on-client, returns from `for_client_approval`, reopenings), and when a Hub task was closed. Today nothing records either: `audit_logs` has no writer in `src/`, and `tasks.completed_on` is only set by the Zoho import and the checklist sync. Capture must start on Jan 1 or the history is lost for good.

Smallest complete change: **database triggers**, not route edits. Status is written from many places (v2 task PATCH, task move, MCP tools, desk status route, desk poll upsert, programme store, StackShift inbound); a trigger catches all of them, including future ones.

## Requirements

- [ ] New table `status_events (id bigint identity, entity_type text check in ('task','inbox','ticket','project_phase','project_deliverable'), entity_id uuid, from_status text, to_status text, reason text null, note text null, actor_id uuid null references auth.users on delete set null, at timestamptz default now())`, index `(entity_type, entity_id, at)`.
- [ ] One shared trigger function `log_status_event()` (AFTER UPDATE OF status … WHEN old.status IS DISTINCT FROM new.status; also AFTER INSERT with `from_status = null`) attached to `tasks`, `inbox`, `tickets`, `project_phases`, `project_deliverables`. `entity_type` comes from `TG_ARGV[0]`.
- [ ] `actor_id = auth.uid()` (null for service-role writes, see Open Decisions O2).
- [ ] `reason = to_jsonb(new)->>'hold_reason'` and `note = to_jsonb(new)->>'hold_note'` when `new.status = 'on_hold'` (D12: the hold reason travels with the event; task 533 adds `inbox.hold_reason`). Reading through `to_jsonb` keeps the trigger working on tables without that column and before 533 is applied (null).
- [ ] BEFORE UPDATE trigger on `tasks`: entering a closed status sets `completed_on = now()` when null; leaving a closed status clears it (history stays in `status_events`). Closed set = `CLOSED_STATUSES` in `src/lib/list-filters/params.ts:166` (`closed`, `Closed`), mirrored in SQL.
- [ ] Must not override an explicit `completed_on` sent in the same update (Zoho import and `completionColumns()` in `src/lib/programme/checklist-tasks.ts:25` keep their values).
- [ ] RLS on `status_events`: enable; staff read via `get_my_role() in ('admin','super_admin','pm','developer')`; no insert/update/delete policies (only the `security definer` trigger writes). Clients see nothing.
- [ ] Test data: no RLS change here; scoring loaders (519+) exclude test entities with `loadTestScope()` + `notInList()` as for every dashboard.

- [ ] D1 v2 (spec 1796289220-fb52): also attach the trigger to `project_deliverables` (status `pending|in_progress|done`, written by `programme/deliverables/[deliverableKey]` PATCH, `route.ts:46`), `entity_type = 'project_deliverable'`, all sources.
- [ ] The `tasks` trigger covers every row, including subtasks and `kind = 'checklist'` (no `WHEN` on kind). The checklist sync (`completionColumns()`) changes `status`, so those transitions are logged too.
- [ ] **Note for consumers (519):** on-time uses the **first** transition into a done status from `status_events` (`min(at)` where `to_status` is done for that entity), not `tasks.completed_on`, which is cleared on reopen. The scoring loader includes `kind = 'checklist'` on purpose: `excludingChecklist()` is for listings and counts only, never for scoring. Say so in a one-line comment where 519 queries tasks.

## Out of Scope / Must-Not-Change

- No route changes, no UI. No back-fill of 2026 history (spec: not in scope).
- `audit_logs` stays unused; do not repurpose it (different shape, generic JSON diff).
- No scoring/mapping of free-text statuses to "waiting on client" etc. — that is the 519/523 loaders' job.
- Do not touch `checklist-tasks.ts` or the Zoho import route.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_status_events.sql` | Create | Table, index, RLS, `log_status_event()`, triggers ×5, `tasks_stamp_completed_on()` trigger. Number = next free at implement time (196 today). |
| `src/types/database.ts` | Modify | Add `status_events` Row/Insert types. |
| `_docs/task/511-status-events.sql-check.mjs` | Create | PGlite self-check (pattern: `508-role-permissions.sql-check.mjs`). |

No application code reads the table yet, so nothing needs a `42703`/missing-table fallback in this task; 519+ loaders must treat "relation does not exist" (`42P01`) as "no history" until the migration is applied.

## Code Context

- Tasks PATCH uses the **session** client (`src/app/api/v2/tasks/[taskId]/route.ts:29,107`) → `auth.uid()` is the real actor.
- Desk ticket status uses **adminClient** (`src/app/api/desk/tickets/[ticketId]/status/route.ts:43-46`) and sets `resolved_at = null` on reopen → actor null; reopen history only survives through `status_events`.
- Desk poll upserts `inbox.status` every run (`src/app/api/cron/desk-ticket-poll/route.ts:327-362`); the `WHEN … IS DISTINCT FROM` guard keeps unchanged re-writes from logging.
- Programme store bulk-updates `project_phases` (`src/lib/programme/store.ts:59-63`) — dates only, not status; phase status changes come from `programme/complete-phase`, `programme/phase`, `kickoff` routes.
- `milestones` is a `security_invoker` compat **view** over `project_phases` (migration 160: rename at line 10, view at line 118), not a table. Writes through it (`src/app/api/v2/milestones/[milestoneId]/route.ts`) land in `project_phases` and fire its triggers; no trigger on the view. Programme and generic-engine (StackShift Access/II) phases are the same table, told apart by `project_phases.source`.
- Task statuses are free text since migration 042; trigger logs raw values, no constraint.

## Implementation Steps

1. Write the migration (idempotent: `create table if not exists`, `create or replace function`, `drop trigger if exists` + `create trigger`). Function `security definer`, `set search_path = public`.
2. Write the PGlite check: insert/update each table, assert one row per real change, none for same-value update; assert completed_on set on close, cleared on reopen, untouched when caller supplies it.
3. Update `database.ts`.
4. `npx tsc --noEmit`.

## Acceptance Criteria

- [ ] A1 (pre-merge) `node _docs/task/511-status-events.sql-check.mjs` → all asserts pass: status change on each of the 5 tables (incl. a `kind='checklist'` task and a `project_deliverables` row) writes exactly one row with from/to; same-value update writes none.
- [ ] A2 (pre-merge, same script) task `open → closed` sets `completed_on`; `closed → open` clears it; update with explicit `completed_on` keeps the given value.
- [ ] A3 (post-deploy, manual) In `/v2/projects/<test project>/tasks/<id>` close a test task → `select * from status_events where entity_id = '<id>'` shows one row with your `actor_id`; `tasks.completed_on` is set.
- [ ] A4 (post-deploy) Change a desk ticket status in the Hub → one `inbox` row in `status_events` (actor null is expected, see O2).
- [ ] A5 (post-deploy) as a `client` user, `select count(*) from status_events` → 0.
- [ ] A6 no-regression (post-deploy) next desk-ticket-poll run completes without error and does not add rows for tickets whose status did not change (compare count before/after a run with no Desk changes).
- [ ] A7 no-regression (pre-merge) `npx tsx src/lib/programme/__checks__/checklist-tasks.check.ts` passes; `npx tsc --noEmit` clean.

## Verification

```bash
npx tsc --noEmit
node _docs/task/511-status-events.sql-check.mjs
npx tsx src/lib/programme/__checks__/checklist-tasks.check.ts
```

## Coordination

- **429 (In Progress)** programme cutover onto `project_phases`/`project_deliverables`: triggers attach to the unified tables 429 writes to; no file overlap (migration only). Land after 429's own migrations if it adds any that recreate `project_phases`.
- **460 (Planned)** Cliq DMs on task status change: same event, different mechanism (route-level). No file overlap; 460 could later read `status_events` instead.
- **512** shares the "trigger on due/status columns" pattern and the same five tables; can ship in the same migration window. Land 511 first (512's check script reuses its harness).

## Open Decisions

- **O1 RESOLVED — `milestones`.** It is a view over `project_phases` (migration 160), so the `project_phases` trigger already covers it. Four tables, not five (Orchestrator 2026-12-03).
- **O2 NON-BLOCKING — actor for service-role writes.** adminClient routes (desk status, programme routes, polls) record `actor_id = null`. Default: accept; no measure needs the actor. If audit needs it later, add `updated_by` columns in a follow-up rather than editing every route now.
- **O3 RESOLVED — reopen clears `completed_on`** and the next close re-stamps it (QA Q12, Orchestrator 2026-12-03). The first close stays in `status_events`.
- **O4 NON-BLOCKING — is `closed`/`Closed` the full closed set?** Zoho-imported statuses are free text. Default: use `CLOSED_STATUSES` as-is; 519 maps any other "done" values when scoring.
- No dependency on D1–D10 blocks this task.

## Operator Steps

1. Apply the migration on production **before 2026-12-23** (G1). It is additive and safe to apply alone.
2. Regenerate nothing else; no env, no cron, no Vercel redeploy needed beyond the normal merge (types only).

## Compatibility Touchpoints

- None for MCP (`_docs/mcp-tools.md` unchanged: no new tool). Adds write cost to every status update (one insert) — negligible.
