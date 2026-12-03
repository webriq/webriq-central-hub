# 525: Monthly spot-checks: templates, repeatable draw, review API, process-compliance loader

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; first draw Jan 1, 2027 for December's work)
**Type:** feature + migration (tables + pg_cron)
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Spec Measures: Process compliance; D6, R7, R8, R14; S2, S6.

---

## Overview

On the 1st of each month the Hub draws a sample of last month's closed work:
- Sample size is 10 items or 10%, whichever is larger, or all items if there are fewer than 10.
- The draw is **repeatable**: re-running it for the same month gives the same sample (R14).
- Each item gets the checklist for its work type.

A reviewer marks each line pass or fail:
- The reviewer is a PM or an admin who is not on that project (D6, updated: there's no QA role).
- An item passes only if every required line passes.
- Items still unreviewed when the review month closes count as a fail (R7).
- A task flagged by R8 (no committed due date) automatically fails the "has a due date" line.

## Requirements

- [ ] Migration:
  - `checklist_templates`: `id`, `work_type text unique`, `lines jsonb` (`[{key, label, required}]`), `active bool`.
  - `spot_checks`: `month date primary key` (first day of the sampled month), `drawn_at`, `population int`, `sample_size int`.
  - `spot_check_items`: `id`, `month`, `entity_type` (`'task'|'inbox'|'project_deliverable'`), `entity_id`, `project_id`, `work_type`, `reviewer_id`, `results jsonb` (`{line_key: 'pass'|'fail'}`), `note`, `passed bool null`, `reviewed_at`; unique `(month, entity_type, entity_id)`.
  - RLS: staff read via `get_my_role()`; writes via the API.
- [ ] Draw `POST /api/cron/spot-check-draw?month=YYYY-MM` (default: last month, Manila). Accepts `x-cron-secret` or a staff session.
  - **Population:** last month's closed work, meaning items whose first move to a delivered/closed status (`status_events`) falls in that month. Specifically: lowest-level tasks (519 `itemsFromTree`, **including** checklist tasks), programme deliverables, and inbox tickets by final close. Test data excluded.
  - **Sample:** `order by md5(entity_type || entity_id || month) limit k`, where `k = population < 10 ? population : max(10, ceil(0.10 × population))`. Deterministic, so re-running returns the same set (R14).
  - Inserted `on conflict do nothing`, so re-running is safe.
  - pg_cron `spot-check-draw` runs at 00:30 Manila on the 1st (= 16:30 UTC on the last day of the previous month), using the Vault pattern (migration 171).
- [ ] Work type → template: inbox ticket → `support_fix`; checklist task or StackShift I programme item → `stackshift_i_build`; other task or deliverable → `general_task`. Template **content** is S6 (PMs supply the lines: thorough checking, no Supabase errors, login/checkout/cart working, …). Seed the three templates with placeholder lines marked `required`, editable by admin via SQL until a UI exists.
- [ ] API (527's shape):
  - `GET /api/performance/spot-checks?month=YYYY-MM` → `{ month, source_month, quarter, drawn_on, due_on, locked, items: [{ id, entity_type, entity_id, display_id, work_type, project, href, can_mark, blocked_reason: null|'own_project'|'not_reviewer', lines: [{ key, label, result, auto, auto_reason }], note, result: 'pass'|'fail'|'to_review' }] }`.
  - `PATCH /api/performance/spot-checks/items/[id]` takes either `{ line, result }` (one line per click) or `{ note }`. Errors:
    - 403 `own_project` when the reviewer is a `project_members` member of the item's project (D6, a locked rule hard-coded like client isolation);
    - 403 `not_reviewer` without `can('performance.spot_check')` (520), which is seeded to pm only (admin and super_admin always pass). The API also hard-codes D6's role rule (pm, admin, super_admin) as a locked rule, so granting the key to another role in the Settings grid has no effect;
    - 409 `locked` after `due_on`;
    - 422 `note_required` when the last line is marked, any line failed, and there is no note.
  - The GET item list follows R19: `{ …, items, hidden_count }` (R19: only rows from projects the caller can open, via 519's `viewerProjectFilter()`; plus `hidden_count`; nothing from hidden projects in the response). The GET also returns whole-sample totals `total`, `reviewed` and `passing`, which are the same for every viewer and never counted from the visible items. See O3.
  - `passed` = every required line is `'pass'`, computed when the last line is marked; the PATCH also sets `reviewer_id` and `reviewed_at`.
- [ ] R8 line: for tasks flagged by 519 `r8Flags`, the `has_due_date` line is pre-set to `fail` and cannot be overridden.
- [ ] Loader `src/lib/scorecard/measures/process.ts` → `{ good: passed, total: sampled, items }`.
  - Unreviewed items after `due_on` count as failed (R7).
  - Quarter = the quarter of `spot_checks.drawn_at` (Manila), per R20. The GET returns it as `quarter` (e.g. `2027-Q1`).
  - Paginated; `42P01` → unavailable.

## Out of Scope / Must-Not-Change

- Review page UI (527). Template editing UI.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/NNN_spot_checks.sql` | Create | 3 tables, RLS, seed templates, pg_cron job. |
| `src/app/api/cron/spot-check-draw/route.ts` | Create | Draw. |
| `src/app/api/performance/spot-checks/route.ts`, `items/[id]/route.ts` | Create | List a month; review an item. |
| `src/lib/scorecard/spot-check.ts` + `.check.ts` | Create | Pure `sampleSize()`, `itemPassed()`, R7 rule. |
| `src/lib/scorecard/measures/process.ts` | Create | Loader. |
| `src/types/database.ts` | Modify | Types. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/spot-check.check.ts`:
  - `sampleSize` against QA's `SAMPLE_SIZE_FIXTURES` (0→0, 7→7, 9→9, 10→10, 99→10, 100→10, 101→11, 250→25).
  - Pass only when all required lines pass.
  - An unreviewed item after close counts as a fail.
- [ ] A2 (post-deploy, staging) running the draw twice for the same month returns the same item ids, and the second run inserts nothing.
- [ ] A3 (post-deploy) a PM who is a member of the item's project gets 403 `own_project`; a non-member PM gets 200; an admin not on the project gets 200; a developer gets 403, even with the key granted in the grid.
- [ ] A4 (post-deploy) an R8-flagged task's `has_due_date` line shows `fail` and can't be changed.
- [ ] A5 (pre-merge) `npx tsc --noEmit` clean.

## Coordination

- Uses 519 (`itemsFromTree`, `r8Flags`), 511 (`status_events`), 520 (`performance.spot_check`). 527 (UI/UX) builds the page against these routes.

## Open Decisions

- **O1 RESOLVED (R20, user 2026-12-03): draw month.** A check counts in the quarter of the month it's drawn in: Q1 2027 = the checks drawn Jan 1, Feb 1 and Mar 1. `due_on` = draw + 8 business days (`loadHolidayDates`).
- **O2 NON-BLOCKING: work-type mapping and template content (S6).** Default mapping above; PMs supply real lines before the first draw (Jan 1).
- **O3 RESOLVED (user, D6 updated 2026-12-03):** there's no QA reviewer role. The reviewer is a PM or admin not on the project. Those roles can open every project, so R19 hides nothing from them and no extra visibility rule is needed.

## Operator Steps

1. Apply the migration (creates the job; Vault secrets already exist).
2. S6: PMs provide checklist lines per work type; operator updates `checklist_templates.lines` before the first draw.
