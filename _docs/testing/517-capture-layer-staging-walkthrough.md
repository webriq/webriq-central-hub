# Walk-through — 517: Capture layer on staging (DRAFT, run in S0 by Dec 11)

**Date drafted:** 2026-12-03 · **Owner:** QA Specialist · **Status:** DRAFT, accepted by the Orchestrator. D1–D15 signed 2026-12-03. Runs once 511–513, 514's dialog and 533 are on staging; still planning only until the user approves implementation.
**Proves:** every capture event writes the expected row, so Q1 can be scored from Jan 1 (blockers B1–B3).
**Names:** final, per Backend (2026-12-03, revised after Orchestrator review: reason in the same transaction via `set_due_date()`, programme phases moved to task 532, Desk poll/import no longer write `first_response_at`) and `_docs/task/511-*`, `512-*`, `513-*`. This walk-through is the post-deploy half of their acceptance criteria; the pre-merge SQL/PGlite checks (511 A1–A2, 512 A1/A2/A4c, 513 A1–A2) are Backend's and must be green first.

## Setup
1. Confirm the staging project ref and that 511–513 are applied:
   `select to_regclass('public.status_events'), to_regclass('public.deadline_changes'), to_regclass('public.sla_policies');` → all non-null. If any is null, stop: the run is invalid.
2. Use one staging **test project** (`projects.is_test = true`) with one manual phase P, one programme phase PP, two tasks A and B, and one email ticket T on `inbox`. Record UUIDs and display IDs in the run report; check name ↔ ID before any write.
3. Sessions, minted with the user's approval as in the 508 report: a PM (not the project owner), the project-owner PM, a developer, a marketing user (for programme phases), and a client. All Test Users except the client, so they see the test project. Note each `profiles.id`.
4. Record `select now()` as `T0`; every query filters `at >= :T0` / `recorded_at >= :T0`.
5. Act **through the Hub UI and API routes**, never by SQL, except where a step says "direct": the triggers and routes are what's under test.

Each step: action → query → expected. "Exactly one row" is the check; zero or two is a fail.

## W1 `status_events` (511)
`entity_type` is `'task' | 'inbox' | 'ticket' | 'project_phase'`. `actor_id` is `auth.uid()`, null for adminClient/service-role writes (511 O2).

| # | Action | Expected |
|---|---|---|
| W1.0 | Create task C in the Hub | 1 row: `from_status` null, `to_status` = initial status |
| W1.1 | Developer moves task A `todo → in_progress` on the v2 task page | 1 row: `entity_type='task'`, `from_status='todo'`, `to_status='in_progress'`, `actor_id`=developer, `at` within seconds |
| W1.2 | Same status saved again | 0 new rows |
| W1.3 | Edit only the title of task A | 0 new rows |
| W1.4 | PM moves task A to `for_client_approval` from the **legacy** task page | 1 row, actor = PM |
| W1.5 | Status change via MCP `update_task_status` and `update_task`, and any bulk action that sets status | 1 row per task changed |
| W1.6 | Inbox ticket T: `open → on_hold` (reason `waiting_on_client`, required by 533) `→ escalated → closed` from `/desk/inbox/<id>` | 3 rows in order, `entity_type='inbox'`, `actor_id` null (desk status route uses adminClient, O2) |
| W1.7 | Manual phase P status change from the project's phase view (PM) | 1 row, `entity_type='project_phase'` |
| W1.7b | Same through the milestone UI (writes via the `milestones` view); programme phase PP as the marketing user | 1 row each, `entity_type='project_phase'` (base-table trigger fires through the view). Actor must match `source` RLS: non-programme admin/super_admin/pm, programme admin/super_admin/marketing |
| W1.7c | Change a programme deliverable's status (`pending → in_progress → done`) via `programme/deliverables/[deliverableKey]` PATCH | 2 rows, `entity_type='project_deliverable'` (511, D1 v2) |
| W1.9 | As client: `select count(*) from status_events` (511 A5); direct insert as `authenticated` | 0; insert refused |

```sql
select entity_type, entity_id, from_status, to_status, actor_id, at
from status_events where at >= :T0 order by at;
```

## W2 `tasks.completed_on` (511)
| # | Action | Expected |
|---|---|---|
| W2.1 | Close task A in the Hub (status `closed`) | `completed_on` = close time |
| W2.2 | Edit task A's description | unchanged |
| W2.3 | Reopen task A | `completed_on` null (511 O3); the first close is still in `status_events` |
| W2.4 | Close task A again | `completed_on` = second close time |
| W2.5 | Close task B from the list view status control | set (second writer) |
| W2.6 | A writer that passes `completed_on` explicitly with the close (Zoho import / checklist sync on staging, if it can be triggered on a test project; else rely on 511 A2) | the passed value kept |

```sql
select id, status, completed_on from tasks where id in (:A, :B);
select from_status, to_status, at from status_events where entity_id = :A order by at;
```

## W3 `baseline_due_date` (512)
On `tasks`, `tickets`, `project_phases`. Set once on the first non-null `due_date`; direct updates silently reverted; only `correct_baseline()` changes it. **Programme phases (`source='programme'`) are skipped by 512** (task 532, D14 signed: baseline at first kickoff confirmation, no auto-fix).

| # | Action | Expected |
|---|---|---|
| W3.1 | Task B has no due date; set 2027-01-15 | `baseline_due_date = 2027-01-15`; **no** `deadline_changes` row (a first date is the baseline, not a change) |
| W3.2 | Move to 2027-01-22 with a reason (W4.2) | `baseline_due_date` still 2027-01-15 |
| W3.3 | Direct SQL on staging: `update tasks set baseline_due_date = '2027-03-01' where id = :B` (no API route accepts `baseline_due_date`) | value stays 2027-01-15 |
| W3.4 | Same set-once on manual phase P (via the milestone PATCH) | baseline set on first date, unchanged after |
| W3.4b | Programme phase PP gets a due date (programme start/kickoff) | **Without 532:** `baseline_due_date` stays null; no `deadline_changes` row. **With 532 on staging:** expectations flip to 532 A1/A3 (baselines set at first kickoff confirmation, no log rows for that first call) |
| W3.5 | `POST /api/v2/deadline-changes/baseline-correction {entity_type:"task", entity_id:B, new_date:"2027-01-16", note}` as PM | 200; baseline 2027-01-16; 1 row `reason='baseline_correction'`, `old_date` 2027-01-15, `recorded_by`=PM |
| W3.6 | Same as developer; same with no note | 403 (or the RPC's error surfaced as 4xx); note required |

```sql
select id, due_date, baseline_due_date from tasks where id = :B;
select id, source, due_date, baseline_due_date from project_phases where id in (:P, :PP);
```

## W4 `deadline_changes` (512, 514)
| # | Action | Expected |
|---|---|---|
| W4.1 | UI: move task B's date later | 514 dialog requires a reason (client delay and scope change offered first); cancel → date unchanged, no row |
| W4.2 | Save with `client_delay` + note | **exactly 1** row: old 2027-01-15 → new 2027-01-22, `reason='client_delay'`, note, `recorded_by`=actor, `reason_set_at` set, `decision` null, `approved_by` null. No second row with `reason` null (reason is written in the same transaction) |
| W4.3 | API: `PATCH /api/v2/tasks/[B] {due_date:"2027-01-29"}` with no `date_change` | 422 `{error:"date_change_required", committed_date}`; date unchanged, no row |
| W4.4 | Same with `date_change:{reason:"scope_change", note, linked_task_id:C}` | 200; exactly 1 new row, already carrying reason, note, `linked_task_id`=C, `reason_set_at`; 0 rows with `reason` null for B since the call |
| W4.5 | R12: clear task B's committed date with no `date_change` | 422; with a reason → 200 and one row with `new_date` null and the reason |
| W4.5b | Direct `POST /rest/v1/rpc/set_due_date` as PM moving B later with `p_reason` null | error `date_change_required` (P0001); date unchanged; 0 new rows (no orphan reason-null row) |
| W4.6 | R12: move task B **earlier** with no reason | 200, no prompt; still logged: one row, `reason` null |
| W4.7 | Same 422/200 pair on `/api/v2/tickets/[id]` and `/api/v2/milestones/[id]` | as W4.3–W4.4 |
| W4.7b | R13: move a committed date later on a **legacy** project task page, a legacy ticket page and a **filed ticket** | reason prompt appears on each; without a reason the save is refused; with one, one row with the reason |
| W4.8 | 512 A4d: MCP `update_task` moves B's date later with no reason | tool error `date_change_required`; date unchanged; no row |
| W4.8a | Same with `date_change_reason:"internal"` right after W4.4's `scope_change` PATCH | one row with `internal` (W4.4's reason didn't leak into this transaction) |
| W4.8c | A path that is log-only (Desk import moving a ticket date, subtasks, create routes per 512) | one row, `reason` null (= not excused) |
| W4.8b | Change the kickoff on the test programme project (512 A6) | phase dates move as before, no error, **0** `deadline_changes` rows for its programme phases. **With 532 on staging this flips:** a later kickoff change needs a reason (422 without), writes one row per moved phase, all with that reason and the actor, in one transaction (532 A1/A3, owned by 532's acceptance) |
| W4.9 | `PATCH /api/v2/deadline-changes/[id] {reason:"client_delay"}` on the reason-null row from W4.6 as PM | 200, `reason_set_at` set |
| W4.10 | `GET /api/v2/deadline-changes?entity_type=task&entity_id=B` | `baseline_due_date`, `committed_date`, `items` in `recorded_at` order |
| W4.11 | D5: `POST /api/performance/exceptions/[id]/decision {decision:"approve"}` on an excusable row (client_delay logged in time) as a PM who is neither the owner nor the recorder (record the W4 rows as the owner PM or the developer, so the non-owner PM can decide) | 200; `decision='approve'`, `approved_by`=that PM, `approved_at` set |
| W4.11b | As admin: `acknowledge` on an internal-reason row; `reject` on a third row | 200 each; `decision` set, `approved_by`/`approved_at` = the admin and time for both |
| W4.11c | Negative: the **project-owner PM** decides a row on their own project (UI and API) | buttons hidden (`can_decide=false`, `blocked_reason='own_project'`); API 403 `own_project`; row unchanged |
| W4.11c2 | Negative: the PM who **recorded** the change decides it | buttons hidden; API 403 `own_change` |
| W4.11c3 | Wrong pairing: `approve` on an internal or late-logged row; `acknowledge` on an excusable row | 422; row unchanged |
| W4.11d | Negative: developer and client call the decision route (512 A5) | 403; row unchanged |
| W4.12 | `PATCH /api/v2/deadline-changes/[id]` after a decision | 409 |
| W4.12b | `POST /api/performance/exceptions/[id]/decision` again on an already-decided row (any decision) | 409; first decision, `approved_by`, `approved_at` unchanged |
| W4.13 | Edit title/status/assignee without `due_date` on task, ticket, phase; developer assignee status-only edit (512 A6b) | unchanged behaviour, no `deadline_changes` row |

```sql
select entity_type, entity_id, old_date, new_date, reason, note, linked_task_id,
       recorded_at, recorded_by, reason_set_at, decision, approved_by, approved_at
from deadline_changes where recorded_at >= :T0 order by recorded_at;
```

## W5 `inbox.first_response_at` and `sla_policies` (513)
Stamped by trigger on the first `inbox_messages` row with `author_type='staff'` and `visibility='public'`; never changed or nulled after.

| # | Action | Expected |
|---|---|---|
| W5.1 | New test email ticket T2, no reply yet | `first_response_at` null |
| W5.2 | Reply from `/desk/inbox/<T2>` (513 A3) | `first_response_at` = that message's `created_at` |
| W5.3 | Second reply | unchanged |
| W5.4 | On fresh ticket T3: internal note, then a client message | stays null |
| W5.4b | On T3: an auto-acknowledgement the Hub sends on ticket creation (if one exists; record which `author_type` it uses) | stays null |
| W5.5b | Desk import writes on a ticket (with and without an existing stamp) | never touch `first_response_at` |
| W5.6 | Direct `PATCH inbox?id=eq.T2 {first_response_at: null}` | value kept |
| W5.7 | After the D3 seed: `select * from sla_policies` (513 A5) | 4 rows `low/normal/high/critical`, `timezone='Asia/Manila'`; developer update denied |
| W5.8 | StackShift direct reply on a test ticket (513 A6) | `stackshift_outbox` row still created; Desk reply still emails |

```sql
select id, status, severity, first_response_at, sla_due_at, resolved_at from inbox where id in (:T2, :T3);
select inbox_id, author_type, visibility, created_at from inbox_messages where inbox_id in (:T2, :T3) order by created_at;
```

**Zoho first-response check dropped** (user, 2026-12-03): first response is monitored in the Hub Desk only, so Zoho's `customerResponseTime` is never used and there is nothing to verify.

## W6 On-hold reason (533, D12, by Dec 11)
Column/table names: per the 533 task doc when Backend writes it; re-check before running.

| # | Action | Expected |
|---|---|---|
| W6.0 | R3: the Inbox filter "On hold, no reason" lists every held ticket without a reason (seed two on staging) | both listed; setting a reason removes the ticket from the filter |
| W6.1 | Put inbox ticket T4 on hold from `/desk/inbox/<id>` and try to skip the reason | prompt can't be dismissed into on_hold; API with no reason → 422; status stays `open`; no `status_events` row |
| W6.2 | On hold with reason `internal_blocker` (and once with `third_party`) | status `on_hold`, reason stored with actor and time; 1 `status_events` row; SLA loader treats the interval as running |
| W6.3 | Back to open, then on hold with `waiting_on_client` | reason stored; SLA loader treats this interval as paused |
| W6.4 | Change the reason while on hold (`internal_blocker` → `waiting_on_client`) | change recorded with its time; only the `waiting_on_client` part pauses |

## W6b Programme deliverables (D1 revised, 512/532)
On the test programme project, using `src/app/api/projects/[projectId]/programme/deliverables/[deliverableKey]/schedule/route.ts`.

| # | Action | Expected |
|---|---|---|
| W6b.1 | Confirm the kickoff for the first time | every deliverable with a due date gets `baseline_due_date` = its current date; no log rows for this first call |
| W6b.2 | Move one deliverable later through the schedule route with no reason | 422 `date_change_required`; date unchanged; no row |
| W6b.3 | Same with a reason | 200, response has `deliverables_moved` = 1 (and `phases_moved`); exactly one log row with the reason; baseline unchanged |
| W6b.4 | Move a deliverable earlier with no reason | 200; one row, `reason` null (R12) |
| W6b.5 | Change the confirmed kickoff later with one reason (D14) | response `{ ok, programme_started_at, phases_moved, deliverables_moved }`; log rows = `phases_moved + deliverables_moved`, all with that reason, one transaction; none left half-moved. Without a reason → 422 |
| W6b.6 | R2 back-fill: a programme already running before the migration | after the migration, its kickoff counts as confirmed and each deliverable's baseline = its due date at that moment. Check: `select count(*) from project_deliverables d join projects p on p.id = d.project_id where d.source = 'programme' and p.programme_started_at is not null and d.due_date is not null and d.baseline_due_date is null` = 0 |
| W6b.7 | The 14 Phase 1 checklist tasks | each is an on-time item due on Phase 1's committed date (read via the 519 API on the disposable copy) |

## W7 Desk poll unscheduled (read-only)
Zoho Desk is deactivated, so the Desk poll should be gone (StackShift step-down step 6, `supabase/manual/stackshift-stepdown/step-6_unschedule-desk-poll.sql`). The repo doesn't show whether step 6 has run.

| # | Action | Expected |
|---|---|---|
| W7.1 | Staging: `select jobname from cron.job where jobname = 'stackshift-desk-ticket-poll';` | 0 rows |
| W7.2 | Production, same query (read-only; with the user's go-ahead) | 0 rows |

If the job still exists on either: record it as a finding in the run report and change nothing (don't run step 6); the Orchestrator raises it with the user.

## W8 Test data and clean-up
- As a non-Test-User developer, `status_events` / `deadline_changes` rows for the test project: 0 rows if 511/512 add the restrictive policy (confirm in their docs; record either way).
- Clean-up: none; rows on the test project stay as evidence. Never delete real data.

## Exit (gate G1)
W1–W7 (incl. W6b) observed on staging with query output pasted into a run section of this file. At **G1 (Dec 11)**, after S1 on production: one live event of each type (status change, completed_on, baseline, deadline change, first response, on-hold reason, deliverable status) observed read-only on production. 531 re-reads production on Dec 28–29.
