# 519: On-time and SLA loaders, `slaDeadline()`, overview API (live score, 5-minute cache)

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18; G2 Dec 18)
**Type:** feature (lib + API, no migration)
**Recommended Tier:** deep (business-time maths, scoring rules, cross-table reads)
**Status:** Planned (planning only; no code until the user approves implementation). Needs 511, 512, 513, 532, 533 applied; 518 merged.

Spec `1796290148-6849` (Measures: On-time, SLA; R1, R5, R6, R8, R9, R11, R16, R17; D1, D2, D7, D12, D13).

---

## Overview

This task computes two of the six measures and serves the live overview:
1. **`slaDeadline()`**: business-time deadlines for both target units, with pauses and reopen gaps.
2. **On-time loader**: lowest-dated-level tasks, programme deliverables, the 14 Phase 1 checklist tasks and Desk Inbox tickets, each judged against its committed date.
3. **SLA loader**: response and resolution, per Desk Inbox ticket.
4. **`GET /api/performance/overview`**: today's quarter-to-date score for all six measures, cached for 5 minutes, plus "since yesterday" from 529's daily snapshot and a needs-attention list.

The rules that decide each item are pure functions checked against QA's fixtures. The loaders only fetch rows and hand them to those functions.

## Requirements

### Pure rules (`src/lib/scorecard/`)
- [ ] `sla-deadline.ts` (R1, R16):
  - **`business_days`:** `B(t)` = wall-clock time counted only on business days (Mon–Fri, not in `hr_holidays`), 24 h per day, Asia/Manila. Deadline = `B⁻¹(B(created) + N × 24h + Σ (B(end) − B(start)) over pauses and closed→reopen gaps)`.
    - A ticket created on a weekend or holiday starts at 00:00 of the next business day.
    - On business days this is "the same clock time N business days later".
  - **`window_minutes`:** count only minutes inside 07:00–19:00 Mon–Fri Manila, not holidays. A pause adds the window minutes it covered.
  - Inputs: `createdAt`, `{value, unit}`, holiday set, pauses `[start, end][]`. Output: the deadline instant.
  - Pauses = intervals that start with an `on_hold` `status_events` row whose `reason = 'waiting_on_client'` (D12, 533) and end at the next status event, plus closed→reopen gaps (R9).
- [ ] `ontime.ts`:
  - **`itemsFromTree(tasks)` (R17).** A task is an item if it has a due date and no dated descendant. An undated subtask is ignored, and its dated parent counts.
  - **`r8Flags(tasks)`.** Flag a lowest-level task with no date when no ancestor has one either. Parents with subtasks are never flagged.
  - **`committedDate(baseline, changes)`.** Reuses 512's `deadline.ts`. Only `scope_change` / `client_delay` changes count, and only if approved and logged on or before the baseline's Manila date (R6).
  - **`firstDelivered(events)` (R5).** The earliest `status_events` transition into a delivered status. The delivered set is:
    - for tasks: `for_client_approval`, `closed`, `Closed` and `done` (migration 034)
    - for deliverables: `done`
    - for tickets: the first `closed`
  - **`isOnTime`.** On time if `firstDelivered` is on or before the committed date, end of day Manila.
  - `completed_on` is not used: it is cleared on reopen.
- [ ] Check scripts (`npx tsx`) that assert QA's fixtures in `_docs/testing/516-score-fixtures.ts`:
  - `sla-deadline.check.ts`: `SLA_DEADLINE_FIXTURES` and `SLA_TICKET_FIXTURES`
  - `ontime.check.ts`: `ONTIME_ITEM_FIXTURES`, `ONTIME_INCLUSION_FIXTURES`, `SUBTASK_FIXTURES` and `D2_DOUBLE_EFFECT_FIXTURES`
  - Fixtures are the source of truth: if a rule changes, the fixture changes, not the lib.

### Loaders (`src/lib/scorecard/measures/`)
- [ ] `ontime.ts` → `{ good, total, items, r8Flags }` for a quarter.
  - **Items (D1, D2):**
    - `tasks` where `kind = 'task'`, put through `itemsFromTree`
    - `tasks` where `kind = 'checklist'`, due on **Phase 1's committed date** (the phase 1 `project_phases` baseline plus its excused changes)
    - `project_deliverables` where `source = 'programme'` and the project's kickoff is confirmed (532)
    - `inbox` rows, due at their SLA resolution deadline (D2)
  - **Excluded:** status `cancelled`, test projects and customers (`loadTestScope()` + `notInList()`), and programmes whose kickoff is not confirmed (these appear in needs-attention).
  - **`excludingChecklist()` is NOT used here, on purpose:** it is for listings only, and checklist tasks are on-time items. Add a one-line comment at the query saying so.
  - **Quarter:** the quarter the committed date falls in. For a ticket, the quarter of its deadline as it stands at resolution (R11).
  - **Live quarter-to-date:** count an item once it is delivered or its committed date has passed (O2).
- [ ] `sla.ts` → `{ good, total, items }`.
  - **Response:** met if the first public staff reply in the Hub Desk (`inbox.first_response_at`, D13) is on or before the response deadline.
  - **Resolution:** met if the **final** close is on or before the resolution deadline, with pauses applied.
  - A ticket meets SLA only when both are met.
  - Counted once, in the quarter of its final close (R9). An open ticket already past its resolution deadline counts as missed in the quarter of that deadline (O2).
  - Severity = `inbox.priority` (513 `toSlaSeverity`, D9/D11). Policy from 513's `loadSlaPolicies()`. Holidays from `loadHolidayDates()` (`src/lib/hr/queries.ts:65`).
- [ ] Every read paginates with `.range(from, from + 999)` until a short page (1000-row rule). For `status_events` and `deadline_changes`, fetch only rows for the entity ids in scope, chunked.
- [ ] Missing tables or columns (`42P01` / `42703`, migrations not applied) → the measure returns `{ unavailable: true }` and the overview shows it as unavailable, never as "nothing due".

### Overview API
- [ ] `GET /api/performance/overview`, using the shape agreed with UI/UX in 521.
  - The period comes from 518's `periodFor(new Date())` (R18): December 2026 is the trial (items due in December only), and from Jan 1 it is the current quarter.
  - Guard: session + `can('nav.team_performance') !== 'none'` (520); 403 otherwise.
  - Response (521's shape, with one addition, `unavailable` on a measure):
    ```jsonc
    { "computed_at": "…", "quarter": { "key", "label", "ends_on", "week", "weeks", "days_left", "phase": "trial"|"in_progress"|"provisional"|"final", "provisional_until" },
      "score": 93.6, "state": "stable"|"watch"|"risk"|"below", "delta": 0.4 | null,
      "measures": [ { "key", "name", "weight", "points", "numerator", "denominator", "target", "nothing_due", "unavailable" } ],
      "attention": [ { "level", "type": "task"|"deliverable"|"ticket", "id", "display_id", "title", "project", "due", "href" } ],
      "decisions": { "exceptions_pending", "exceptions_late", "outcomes_missing", "spot_check": { "month", "reviewed", "total", "due_on" }, "improvements": { "verified", "live" } } }
    ```
  - `delta` = score − the latest earlier `day` snapshot in the **same period** (529). It is `null` on a period's first day, so Jan 1 shows "New quarter".
  - `attention` = the top escalations (524 `risk_level`), plus R8 flags, unconfirmed kickoffs and on-hold tickets with no reason.
  - `decisions` counts come from 512 (exceptions), 523 (outcomes missing), 525 (spot-check) and 529 (improvements).
  - **Frozen quarter (D15, 529):** read the frozen snapshot rows, never recompute.
- [ ] `GET /api/performance/measures/[key]?quarter=&page=` (526's shape): `{ key, weight, points, numerator, denominator, target, nothing_due, ladder: [{ count, points, current }], items: [{ type, id, display_id, title, project, committed, done, outcome, outcome_note, exception_id, href }], page, pages }`, 50 per page.
  - Excused on-time rows carry the `deadline_changes.id` that moved their date in `exception_id`.
  - The ladder comes from 518 `points()` at four counts around the current one.
  - Same guard and test-data rules as the overview. Each measure's loader returns `items` in this row shape (this task for on-time and SLA; 523, 525 and 529 for theirs).
  - The overview composes all six loaders: on-time and SLA here; first-pass and rework from 523; process from 525; improvements from 529.
- [ ] 5-minute cache: compute once per period key and reuse for 300 s. Use the Next.js 16 cache API (`unstable_cache` or `"use cache"` + `cacheLife`); read `node_modules/next/dist/docs/` before choosing (AGENTS.md). The cached function takes no request data (no cookies), so the guard runs outside it.
- [ ] Team-wide reads (R19): the loaders read through `adminClient` server-side (`src/lib/scorecard/**` only, `import "server-only"`), with test data excluded via `loadTestScope()` + `notInList()`. Totals are identical for every viewer.
- [ ] Item visibility (R19, every API that returns item rows: measures/[key], overview `attention`, escalations (524), exceptions (512), outcomes?status=missing (523), spot-checks (525)):
  - Rows are limited to projects the caller can open, and the response adds `hidden_count`. Totals and counts that feed the score stay team-wide.
  - Hidden rows contribute nothing else: no title, display ID, client or project name, UUID or href.
  - Shared helper `src/lib/scorecard/visibility.ts` `viewerProjectFilter(userId, role)` → `null` (unrestricted) or a `Set` of project ids.
    - It reuses `getDeveloperAccessibleProjectIds()` (`src/app/(hub)/projects-old/_project-access.ts:11`, task 208: project member or task assignee, plus test projects for Test Users).
    - Only developers are restricted: every staff role can read every project row under RLS (migration 048 `projects_staff_read`), so the session client would NOT filter. Move the function to `src/lib/projects/access.ts` and re-export it from the old path, so the listings keep working.
    - Rows with no project (inbox tickets with no `project_id`) are visible to every staff viewer.
- [ ] Step at implementation, not before: add one line to CLAUDE.md's adminClient exceptions: "`src/lib/scorecard/**` team-wide aggregate reads (server-only, test data excluded explicitly; item lists filtered to the viewer's projects), task 519 / R19".

## Out of Scope / Must-Not-Change

- First-pass/rework (523), process (525), improvements and snapshots (529), escalation (524), UI (521/526).
- No writes. No changes to 511–513 tables.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/scorecard/sla-deadline.ts` + `.check.ts` | Create | B(), B⁻¹, window minutes, pauses. |
| `src/lib/scorecard/ontime.ts` + `.check.ts` | Create | R17 tree, R8 flags, R5 first delivery, committed date. |
| `src/lib/scorecard/measures/ontime.ts`, `measures/sla.ts` | Create | Loaders. |
| `src/lib/scorecard/visibility.ts`, `src/lib/projects/access.ts` (moved from `projects-old/_project-access.ts`, old path re-exports) | Create | R19 viewer filter. |
| `src/lib/scorecard/overview.ts` | Create | Compose the six measures + 518 score; the cached function. |
| `src/app/api/performance/overview/route.ts`, `src/app/api/performance/measures/[key]/route.ts` | Create | Guarded GETs (521 and 526 shapes). |
| `CLAUDE.md` | Modify | At implementation: one line naming the R19 adminClient exception. |

## Code Context

- Fixtures: `_docs/testing/516-score-fixtures.ts`, which exports `SLA_DEADLINE_FIXTURES`, `SLA_TICKET_FIXTURES`, `ONTIME_ITEM_FIXTURES`, `ONTIME_INCLUSION_FIXTURES`, `SUBTASK_FIXTURES` and `D2_DOUBLE_EFFECT_FIXTURES`.
- Task tree helper: `src/lib/tasks/subtask-tree.ts` (`buildTree`). It is per-root; the loader needs a whole-project pass, so build the parent map directly (one `Map`) and reuse its `TreeTask` type.
- Test scope: `src/lib/test-data.ts:87` `loadTestScope()`, `:101` `notInList()`.
- Holidays: `src/lib/hr/queries.ts:65` `loadHolidayDates(from, to)`.
- Task statuses are free text (migration 042); 034's set includes `done` and `cancelled`.

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx src/lib/scorecard/sla-deadline.check.ts`: every `SLA_DEADLINE_FIXTURES` and `SLA_TICKET_FIXTURES` row passes.
- [ ] A2 (pre-merge) `npx tsx src/lib/scorecard/ontime.check.ts`: every on-time, inclusion, subtask and D2 fixture passes.
- [ ] A3 (post-deploy, staging) QA's hand count of one test project matches the loader's `good` / `total` for on-time and SLA (522 fixtures run against the API).
- [ ] A4 (post-deploy) `GET /api/performance/overview`: 200 for pm and developer, 403 for client. Two calls within 5 min return the same `computedAt`; a call after 5 min returns a new one.
- [ ] A5b (post-deploy) A developer who isn't on project P: `measures/ontime` totals equal a pm's, the items have no row from P, and `hidden_count` ≥ 1; `grep` of the JSON for P's name, UUID and display IDs → nothing.
- [ ] A5 (post-deploy) Test projects are excluded: adding a late task to a test project doesn't change the score for a non-test user.
- [ ] A6 no-regression (pre-merge) `npx tsc --noEmit` clean; existing listings still use `excludingChecklist()` (`grep -rn excludingChecklist src` unchanged).

## Coordination

- Depends on 511, 512 (`deadline.ts`), 513 (`loadSlaPolicies`, `toSlaSeverity`), 532 (kickoff confirmed, deliverable baselines), 533 (hold reasons) and 518.
- 523, 525 and 529 plug their loaders into `overview.ts`: agree the `{ good, total, items, unavailable }` shape first (this doc is the contract).
- 520 provides `nav.team_performance`. 521 (UI/UX) consumes the API.

## Open Decisions

- **O1 RESOLVED (R19, user 2026-12-03):** `adminClient` is allowed for team-wide reads in `src/lib/scorecard/**` only, server-only, with test data excluded explicitly. Totals are the same for every viewer. Measure-page item lists show only rows from projects the viewer can already open; hidden rows are counted but not listed.
- **O2 NON-BLOCKING, live counting.** On-time counts an item once it is delivered or overdue. An open ticket past its resolution deadline counts as an SLA miss in its deadline's quarter. Items not yet due and not delivered don't count yet. Confirm.
- **O3 NON-BLOCKING, delivered statuses.** Tasks: `for_client_approval`, `closed`, `Closed`, `done`. `cancelled` items are excluded entirely. Confirm.

## Operator Steps

None: merge is enough (needs Sprint 0 migrations applied).
