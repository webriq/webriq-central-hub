# 507: Projects listing shows the active phase for milestone-based projects

**Created:** 2026-12-02
**Priority:** MEDIUM
**Type:** bugfix
**Recommended Tier:** fast
**Status:** Shipped — QA PASS on production (hub.webriqs.com) 2026-12-05

---

## Overview

On the v2 Projects listing (`/projects/stackshift-ii`, `/projects/stackshift-access`, …), UFP
International and Valli Website show **"Onboarding"**, but both are in **Build Phase**. Their project
page header and Timeline show it correctly. A PM read the listing and asked for them to be "moved" to
Build Phase (found in task 506).

### Root cause

`src/app/(hub)/projects/_v2-listing/_load-list-data.ts:198-203` reads the active phase only from
5-phase programme rows:

```ts
.from("project_phases")
.select("project_id, phase_number, name")
.in("project_id", projectIds)
.eq("source", "programme")
.eq("status", "active");
```

Generic-engine projects (StackShift Access / Access Plus / FlowForge / StackShift II without
`customer_phases`) keep their phases as `project_phases` rows with `source` `manual` or
`zoho_import`. The Jump to phase route (`programme/generic-phase/route.ts`) marks one of them
`active`, but this query never reads them. With no number/name, `ProjectPhaseLine`
(`_project-card-parts.tsx:71-74`) falls back to the literal "Onboarding".

## Requirements

- [ ] R1: When a project has no active programme phase, the listing shows the name of its active
      non-programme phase (`status = 'active'`, `source <> 'programme'`) in a neutral chip.
- [ ] R2: Programme projects (StackShift I, StackShift II with `customer_phases`) render exactly as
      before: same chip, colour and "Handover ~" text.
- [ ] R3: A project with no active phase of either kind still shows "Onboarding".

## Out of Scope / Must Not Change

- `GET /api/onboarding/projects` (`route.ts:167`) has the same query, but its consumers (PM and
  marketing dashboards) use `current_phase_number` 1–5 for programme buckets. Leave it unchanged.
  A milestone has no programme number and must not land in those buckets.
- `current_phase_number` keeps meaning a programme phase number only. Don't put a milestone position
  in it.
- No migration, no change to phase data or to the Jump to phase routes.

## Proposed File Changes

- `src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx`: add `active_milestone_name: string | null`
  to `OnboardingProjectListItem`.
- `src/app/(hub)/projects/_v2-listing/_load-list-data.ts`: in the same block as the programme query,
  read `project_phases` rows with `status = 'active'` and `source <> 'programme'` for `projectIds`
  (bounded by page size, no pagination needed). Map `project_id → name` (first by `position` if
  more than one) and set `active_milestone_name`.
- `src/app/(hub)/projects/_v2-listing/_project-card-parts.tsx`: in `ProjectPhaseLine`, between the
  `PhaseChip` branch and the "Onboarding" fallback, render
  `<Chip tone="neutral">{item.active_milestone_name}</Chip>` (`Chip` is exported from
  `dashboard/_components/dashboard-shared.tsx:214`).
- Any other builder of `OnboardingProjectListItem` (check with `grep -rn "OnboardingProjectListItem"`)
  sets the new field to `null`, or tsc fails.

## Code Context

- `_project-card-parts.tsx:66-80` (`ProjectPhaseLine`), used by `_project-card.tsx:83` (grid) and
  `_project-row.tsx:83` (list).
- `PhaseChip` = `Chip` with `PHASE_TONE[n] ?? "neutral"` (`dashboard-shared.tsx:240`).
- Schema: `project_phases.source in ('manual','programme','zoho_import')`, `status` includes
  `'active'` (migration 160, lines 39-43). The `milestones` view is the same table.
- Reads use the session client (RLS), like the existing programme query. No `adminClient`.

## Implementation Steps

1. Add the type field and set it in every builder.
2. Add the query and map in `_load-list-data.ts`.
3. Add the neutral-chip branch in `ProjectPhaseLine`.
4. `npx tsc --noEmit`.
5. Browser checks below.

## Acceptance Criteria

| # | Check | Expected | When |
|---|-------|----------|------|
| AC1 | `npx tsc --noEmit` | no new errors | pre-merge |
| AC2 | Browser `/projects/stackshift-ii`, list and grid view | UFP International and Valli Website show a "Build Phase" chip, not "Onboarding" | pre-merge (local) and post-deploy |
| AC3 | **No regression:** Baoase StackShift II and Shelly Beach House Website | still show "Onboard" (+ Handover ~Sep 28) and "Migrate & Rebrand", colours unchanged | pre-merge and post-deploy |
| AC4 | **No regression:** Adriani Website (no phases) and Dino Group (phases, none active) | still show "Onboarding" | pre-merge and post-deploy |
| AC5 | **No regression:** PM dashboard phase buckets | counts unchanged (`/api/onboarding/projects` untouched) | pre-merge, `git diff` shows no change to that route |

Baseline (from task 506, 2026-12-02 on hub.webriqs.com): UFP and Valli show "Onboarding" (AC2
fails before the change).

## Verification

`npx tsc --noEmit`, then the browser steps above against `pnpm dev` (same DB) and again after
deploy.

## Coordination

- **501** (Testing, archive/restore) and **504** (Testing, FlowForge rename) both edited
  `_load-list-data.ts`. Land after them, or rebase onto them. The change here is a separate added
  block, so conflicts should be small.
- **506** (Planned): the data task that found this bug. No file overlap.

## Open Decisions

- **D1: NON-BLOCKING. Chip colour.** Default: neutral grey, because generic phases have no fixed
  programme colour. The alternative is to colour by position, but positions don't map to programme
  meanings.

## Operator Steps

None: merge (deploy) is enough.

## Implementation Notes

### What Changed
- The v2 listing also reads each page's active non-programme `project_phases` row and shows its name
  in a neutral chip when there is no active programme phase. Programme projects and projects with no
  active phase are unchanged.

### Files Changed
- `src/app/(hub)/projects/_v2-listing/_onboarding-list.tsx`: optional `active_milestone_name` on
  `OnboardingProjectListItem`.
- `src/app/(hub)/projects/_v2-listing/_load-list-data.ts`: query for active `source <> 'programme'`
  phases, scoped to the page's project IDs and ordered by `position` (the first one wins). Sets
  `active_milestone_name`.
- `src/app/(hub)/projects/_v2-listing/_project-card-parts.tsx`: `ProjectPhaseLine` renders
  `<Chip tone="neutral">` between the `PhaseChip` branch and the "Onboarding" fallback.

### Deviations From Plan
- The field is **optional** (`?:`), not required. `pm-dashboard.tsx` and `marketing-dashboard.tsx` cast
  `/api/onboarding/projects` JSON to this type, and that route does not set the field (out of scope).
  Optional keeps the type honest, and no other builder needed a change.

### Verification Run
- `npx tsc --noEmit`: PASS. Only the pre-existing stale `.next/types/validator.ts` errors
  (`stackshift-orders` routes, from task 503), same as baseline.
- `npx eslint` on the 3 files: PASS.
- AC2, browser `localhost:3000/projects/stackshift-ii` (`pnpm dev`, same DB), list view: PASS. Valli
  Website and UFP International show a grey "Build Phase" chip (baseline: "Onboarding" on
  hub.webriqs.com).
- AC3: PASS. Baoase still shows the orange "Onboard" chip and "· Handover ~Sep 28", and Shelly Beach
  House still shows "Migrate & Rebrand".
- AC4: PASS. Dino, Sophie, Adriani and Backed by the Bolt still show "Onboarding" (Dino has phases
  but none is active).
- AC2 grid view: SKIPPED. Toggling the view saves the user's view preference (task 482). Grid and list
  both render the same `ProjectPhaseLine` (`_project-card.tsx:83`, `_project-row.tsx:83`).
- AC5: PASS by diff. `src/app/api/onboarding/projects/route.ts` is not changed.
- Post-deploy checks on hub.webriqs.com: not run (not deployed).

### Attempts That Failed
- None.

### Operator Steps
- None: deploying is enough. No migration, env or config change. Only the Next.js app is affected.

## Quality Gate Notes

### Result
PASS

### Standards Review
- No blocking issues. The change is small (one query block, one render branch, one type field). It
  has no dead code and no `any`. It reads through the session client (RLS), not `adminClient`, as
  CLAUDE.md requires. The chip uses the existing `Chip` with a static tone and no new classes.
- Errors: a failed query is ignored and the row falls back to "Onboarding". This matches the
  existing programme-phase query in the same block, and it never blocks the listing.
- Minor, optional: the two `project_phases` reads (programme and non-programme, both
  `status = 'active'`) could be one query that selects `source` and splits rows in the loop. That
  saves one round trip per page. Left as is: both queries are bounded by page size, and the separate
  block keeps the programme logic untouched (R2).
- The label only shows when `current_day` is set (`programme_started_at` is not null). That holds
  for generic-engine projects, because Jump to phase sets the start date. A project whose milestone was
  set to active by hand without a start date keeps the "scheduled" / "awaiting" text. That is
  acceptable and matches how the line already handles programme projects.
- No automated test was added. The change is one render branch plus a map, below the bar for a
  check script. AC2–AC4 were checked in the browser against real rows, and each could have failed
  (AC2 failed at baseline).

### Deviations
- Minor: `active_milestone_name` is optional instead of required, so the dashboards that cast
  `/api/onboarding/projects` to the same type stay accurate. Scope is unchanged.
- Minor: grid view was not toggled in the browser (that would change the user's saved view setting).
  It uses the same `ProjectPhaseLine`, so the risk is low. Recheck it after deploy.

### Required Fixes
- None.

## QA (2026-12-05, production, Super Admin Test User)

12/12 PASS in list and grid view: UFP and Valli (StackShift II) show Build Phase; Adriani, Bolt and Dino (StackShift Access) show Build Phase; Sophie shows Publishing Phase. None show "Onboarding". 0 console errors. The view preference was restored to `list`.
