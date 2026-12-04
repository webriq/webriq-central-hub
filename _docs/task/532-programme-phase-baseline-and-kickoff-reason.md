# 532: Programme dates: baselines at kickoff confirmation, one reason per kickoff change, gated deliverable reschedule (atomic re-date)

**Created:** 2026-12-03 (revised for D1 v2, spec 1796289220-fb52)
**Priority:** HIGH (programme deliverables are on-time items; those due in Q1 need a correct baseline before 2027-01-01)
**Type:** feature + migration (touches task 429's programme files)
**Recommended Tier:** deep
**Status:** Planned (planning only; D14 signed 2026-12-03; no migration until the user approves implementation). Land after 512 and after 429 (blocker B9).

Split out of 512 at the Orchestrator's review. It changes the kickoff route, the deliverable schedule route and `lib/programme/store.ts`, all in 429's area.

---

## Overview

D1 (revised): on-time counts every dated task, every **programme deliverable** (`project_deliverables.source = 'programme'`) with a due date, and the 14 Phase 1 checklist tasks, each due on **Phase 1's committed date**. Phases and handover are no longer items of their own, but Phase 1's baseline is still needed because the checklist tasks inherit it. Manual and `zoho_import` deliverables are only task groups (their tasks already count) and get no baseline.

Programme dates are derived: `due_date = programme_started_at + day_end` (`src/lib/programme/programme-dates.ts`, `calendar.ts:64`). Two paths move them:
- **Kickoff change:** `rematerialiseProgrammeDates()` (`src/lib/programme/store.ts:52-66`) rewrites every phase and deliverable in 25-row batches through adminClient. Under 512's generic triggers each move would be an unexcused change, so 512 skips programme rows.
- **Deliverable reschedule:** `PATCH …/programme/deliverables/[deliverableKey]/schedule` (`schedule/route.ts:64-72`) updates `day_start`, `day_end`, `start_date` and `due_date` of one deliverable. Its only caller is `_onboarding-detail.tsx` `handleScheduleChange` (line 543).

The change:
1. **Baselines at kickoff confirmation (D14).** New `projects.kickoff_confirmed_at`. The first successful kickoff save sets it and freezes `baseline_due_date = due_date` on every programme phase **and programme deliverable** of the project, in the same transaction.
2. **One reason per kickoff change.** After confirmation, a later kickoff needs `date_change: { reason, note }` (422 `date_change_required` otherwise). The reason goes into the transaction-local settings from 512 (`app.date_change_reason` / `_note` / `_actor`), and the log trigger stamps it on **every phase and deliverable row** the kickoff moves.
3. **One transaction for every programme date write.** A generic RPC `apply_programme_dates(p_project_id, p_patches jsonb, p_reason, p_note, p_actor)` applies date patches (phases and deliverables; a deliverable patch may also carry `day_start`/`day_end`) with the settings set. `apply_programme_kickoff(...)` sets `programme_started_at`, phase 1's `actual_start_date` and, on the first call, `kickoff_confirmed_at` plus baselines, then calls `apply_programme_dates`. `materialiseDates()` in TS stays the only date maths. This also removes the kickoff route's half-saved states (`kickoff/route.ts:51-69`).
4. **Gated reschedule.** The schedule route calls `apply_programme_dates` with its one patch. It returns 422 `date_change_required` when the kickoff is confirmed, the deliverable is a programme row and `day_end` moves **later** without a reason. Moving it earlier, or changing `day_start` only, needs no reason (R12) but is still logged.

## Requirements

- [ ] Migration: `projects.kickoff_confirmed_at timestamptz`; `baseline_due_date date` on `project_deliverables`; `deadline_changes.entity_type` check widened to include `'project_deliverable'` (512 defines the table).
- [ ] RPCs `apply_programme_dates(...)` and `apply_programme_kickoff(...)`: `security definer`, caller role checked inside with the same rules as `canEditKickoff()` / the schedule route; `p_actor` passed because the routes use adminClient. Both return `{ phases_moved, deliverables_moved }`.
- [ ] Triggers for `source = 'programme'` rows on `project_phases` and `project_deliverables`: the baseline is set only through `apply_programme_kickoff` (flag `app.baseline_correction`, or the back-fill). The change log runs only when the project's `kickoff_confirmed_at` is set; moves before confirmation aren't changes. The reason comes from the settings; a missing one is `null` (= not excused).
- [ ] `rematerialiseProgrammeDates()` computes patches as today, then calls `apply_programme_kickoff`. Signature unchanged (only the kickoff route calls it: `grep -rn rematerialiseProgrammeDates src`).
- [ ] Kickoff route: `{ kickoff_date, date_change? }`; 422 when confirmed, the kickoff moves later and there's no reason; returns `{ ok, programme_started_at, phases_moved, deliverables_moved }`.
- [ ] Schedule route: `{ day_start, day_end, date_change? }`; 422 rule as in Overview point 4; returns the row plus `committed_date`.
- [ ] Moved-count for the UI (514): **the RPC's return value is authoritative** for "N deliverables moved" after saving. For a preview before saving, the client can call `materialiseDates()`; it's pure, so the numbers match.
- [ ] D14 "no auto-fix": a programme whose kickoff is never confirmed has no baselines, and its deliverables and checklist tasks aren't scored. 519 lists "kickoff not confirmed" as needs-attention.
- [ ] R2 back-fill (in the migration): programmes already started get `kickoff_confirmed_at = programme_started_at`, and every programme phase and deliverable gets `baseline_due_date = due_date`. Not logged as changes.
- [ ] Graceful fallback: if the RPCs are missing (`42883`), use today's batched path / plain update and log a warning (migration may be unapplied).

## Out of Scope / Must-Not-Change

- Date maths (`materialiseDates`, `calendar.ts`) unchanged. Phase status and actual dates other than phase 1 start unchanged.
- Manual / `zoho_import` deliverables: no baseline and no scoring. No route edits their due date (`generic-deliverables` POST only inserts; `v2/tasklists/[tasklistId]` PATCH doesn't touch `due_date`), so R13's gate has nothing to cover there. If a route ever does, it goes through `apply_programme_dates`.
- `programme/start`, `programme/phase` (jump): see O2. `deliverables` POST creates rows; a first date is a baseline (if confirmed), not a change.
- Reason dialog UI: 514 (kickoff editor and schedule editor).

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_programme_kickoff_baseline.sql` | Create | Columns, both RPCs, programme-row triggers, entity_type widening, R2 back-fill. |
| `src/lib/programme/store.ts` | Modify | `rematerialiseProgrammeDates()` → RPC (+ `42883` fallback), return counts. |
| `src/app/api/projects/[projectId]/programme/kickoff/route.ts` | Modify | `date_change`, 422, actor, counts; drop the partial-failure branches. |
| `src/app/api/projects/[projectId]/programme/deliverables/[deliverableKey]/schedule/route.ts` | Modify | `date_change`, 422, write through `apply_programme_dates`. |
| `src/types/database.ts` | Modify | Columns + RPCs. |
| `_docs/task/532-programme-kickoff.sql-check.mjs` | Create | PGlite check. |

## Code Context

- Live table: **`project_deliverables`**. Migration 160 renamed `tasklists` → `project_deliverables` (and left a `tasklists` view). `customer_deliverables` is the legacy programme table that 429 froze and 431 drops. Migrations 159/161 predate the cutover or mention it only as history; no `src/` code writes `customer_deliverables` (`grep -rln '"customer_deliverables"' src` → only `database.ts` types).
- Deliverable due-date writers (`grep -rln project_deliverables src/app/api src/lib | xargs grep -lE "due_date|day_end"`): `programme/deliverables` POST (create), `…/[deliverableKey]/schedule` PATCH (edit, gated here), `generic-deliverables` POST (create, manual, no `due_date`), `lib/programme/store.ts` (kickoff, here), plus `seed.ts` / `backfill-plan.ts` (seeding before kickoff, dates null). `…/[deliverableKey]` PATCH changes status only (`route.ts:46`).

## Acceptance Criteria

- [ ] A1 (pre-merge, PGlite) first kickoff sets `kickoff_confirmed_at` and baselines on programme phases and deliverables, with no log rows. A later kickoff with `client_delay` writes one row per moved phase and deliverable, all carrying `client_delay` and the actor. Without a reason it raises. A mid-RPC failure changes nothing. Returned counts equal the rows moved.
- [ ] A2 (pre-merge, PGlite) schedule patch on a confirmed programme: `day_end` later without a reason raises; with `scope_change`, one deliverable row is logged with it; `day_end` earlier or `day_start` only → no reason needed, still logged. Before confirmation: no log row, no baseline.
- [ ] A3 (pre-merge) `npx tsx src/lib/programme/__checks__/programme.check.ts` passes (date maths unchanged).
- [ ] A4 (post-deploy) on a test programme: confirm the kickoff → baselines set; move it later with `scope_change` → every phase and deliverable log row says `scope_change`, and the response counts match; reschedule a deliverable later without a reason in the onboarding detail → 422.
- [ ] A5 no-regression (post-deploy) Timeline / Status Report show the same dates as before for an unchanged project; phase 1 started date equals the kickoff; manual deliverables on a generic project behave as before.

## Coordination

- **429 (In Progress)** owns `store.ts`, the kickoff and schedule routes: land after 429, or hand these edits to the 429 owner (B9).
- **512**: reuses its settings, flag and `deadline_changes`; land after 512.
- **514**: reason dialog on the kickoff editor and the schedule editor (`_onboarding-detail.tsx:543`).
- **519**: Phase 1 committed date = Phase 1 baseline + excused extensions, applied to the 14 checklist tasks.

## Open Decisions

- **O1 RESOLVED (D14)** — baselines freeze at the first kickoff confirmation; one reason per later kickoff change, stamped on every moved phase and deliverable; no automatic freeze.
- **O3 RESOLVED (R2)** — back-fill running programmes (phases and deliverables).
- **O2 NON-BLOCKING: jump to phase (`programme/phase`) back-dated `programme_started_at` before task 455.** Check after 429; if it still does, it goes through `apply_programme_kickoff`. Default: same treatment as kickoff.

## Operator Steps

1. Apply after 512's migration and after 429 is deployed, before 2026-12-23 (B9).
2. After apply, check the R2 back-fill: `select count(*) from project_deliverables d join project_phases p on p.id = d.phase_id join projects j on j.id = p.project_id where d.source = 'programme' and j.kickoff_confirmed_at is not null and d.due_date is not null and d.baseline_due_date is null` → 0 (same query for `project_phases`).
