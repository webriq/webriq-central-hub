# 506: Client phase updates for StackShift II and StackShift Access (data only)

**Created:** 2026-12-02
**Priority:** MEDIUM
**Type:** chore (data update, no code)
**Recommended Tier:** fast
**Status:** Shipped — QA PASS on production (hub.webriqs.com) 2026-12-05

---

## Overview

The PM asked for these phase changes in the Hub:

- **StackShift II:** UFP and Valli should now be in **Build Phase**. Leave Baoase as it is for now.
- **StackShift Access:** every client should be in **Build Phase** except two. Sophie should be in
  **Publishing**, and Shelly Beach stays as it is.

The Hub already supports this. StackShift II (without the `customer_phases` opt-in) and StackShift
Access projects use the generic phase engine: phases are `milestones` rows, and the current phase is
the one with `status = 'active'`. The project page's **Jump to phase** menu sets it through
`PATCH /api/projects/[projectId]/programme/generic-phase`. "Build Phase" exists as a milestone name
on Valli Website (task 502 evidence). Phase names are per project, not in code: `grep -rn "Build
Phase" src supabase/migrations` finds nothing.

So the work is to use the Jump to phase menu on each project. Nothing needs to be built.

## Requirements

- [ ] R1: Set UFP's (StackShift II) active phase to its "Build Phase" milestone.
- [ ] R2: Set Valli's (StackShift II) active phase to its "Build Phase" milestone.
- [ ] R3: Set every StackShift Access project's active phase to its "Build Phase" milestone, except
      Sophie and Shelly Beach.
- [ ] R4: Set Sophie's (StackShift Access) active phase to its "Publishing" milestone.
- [ ] R5: Do not change Baoase (StackShift II) or Shelly Beach (StackShift Access).
- [ ] R6: Report back to the PM which projects changed, and any that were skipped and why (see D2, D3).

## Out of Scope / Must Not Change

- No code, migration or config changes.
- Do not create, rename or reorder milestones (a missing phase is reported, not created; see D2).
- Do not touch projects in other classifications, archived projects, or test projects (`is_test`).
- Do not edit `programme_started_at` by hand.

## Proposed File Changes

None. This task doc and the `TASKS.md` row are the only files.

## Code Context

`src/app/api/projects/[projectId]/programme/generic-phase/route.ts`. Side effects of one jump:
- Roles allowed: `admin`, `super_admin`, `marketing`, `pm`.
- The target milestone becomes `active`. Milestones with a **lower `position`** become `completed`,
  and those with a higher position become `planned`.
- If the programme was **not started** (`programme_started_at` is null), the jump also starts it. When
  the target has a `day_start`, the start date is backdated to `now - (day_start - 1)` days.
  An already-started programme keeps its kickoff date (task 455).
- It returns 400 for StackShift I-engine projects (`uses_customer_phases_engine = true`). Those use
  `.../programme/phase` instead. Not expected here (see D4).

UI: `src/app/(hub)/projects/[classification]/[projectId]/_generic-phase-view.tsx`
(`GenericJumpToPhaseMenu`, `handleJump`).

## Implementation Steps

1. Run the read-only query in Verification (V1) and note each project's current active phase, the
   milestone names, and whether a "Build Phase" / "Publishing" milestone exists.
2. Settle D1–D4 against the query result. Anything that does not match the defaults goes back to the
   PM before changing anything.
3. For each project in R1–R4: open it in the Hub (`/projects/stackshift-ii/...` or
   `/projects/stackshift-access/...`), click **Jump to phase**, and pick the target milestone.
4. Run V2 and compare it with the V1 snapshot.
5. Send the PM the summary (R6).

## Acceptance Criteria

| # | Check | Expected | When |
|---|-------|----------|------|
| AC1 | V2 query, rows for UFP and Valli | the active milestone name is the Build Phase milestone | post-change |
| AC2 | V2 query, StackShift Access rows except Sophie / Shelly Beach | each active milestone is that project's Build Phase milestone, or the project is listed as skipped with a reason | post-change |
| AC3 | V2 query, Sophie row | the active milestone is the Publishing milestone | post-change |
| AC4 | **No regression:** V2 vs V1 for Baoase and Shelly Beach | active milestone, its status and `programme_started_at` are identical | post-change |
| AC5 | **No regression:** V2 vs V1 for `programme_started_at` on projects that were already started | unchanged | post-change |
| AC6 | Browser: open UFP, Valli and Sophie in the Hub | the header phase pill shows the new phase | post-change, manual (visual) |

## Verification

V1 (before) and V2 (after), read-only in the Supabase SQL editor:

```sql
select p.name, cp.classification, p.status, p.programme_started_at,
       m.name as milestone, m.position, m.status as milestone_status
from projects p
join customer_products cp on cp.id = p.customer_product_id
join milestones m on m.project_id = p.id
where cp.classification in ('StackShift II', 'StackShift Access')
  and coalesce(p.is_test, false) = false
order by cp.classification, p.name, m.position;
```

The join matches the v2 listing (`_load-list-data.ts:104`, `customer_products!inner(classification,
classifications)`). If a known project is missing, also check the `classifications` array column.

## Coordination

- **502** (Approved): changes task moves into phases, not the active phase. No shared files; this task
  changes no files. It is the source of the "Build Phase" name on Valli Website.
- **501** (Testing, Archive/Restore): defines archived projects. This task skips archived projects (D3).
- No other Planned or In Progress task touches `milestones.status` or the generic-phase route.

## Open Decisions

- **D1: NON-BLOCKING. Project names.** The request uses short names: "UFP", "Valli" ("Valli
  Website"), "Baoase", "Sophie" and "Shelly Beach". Default: match each one to a single project in
  its classification on the listing. If a name matches zero projects or more than one, ask the PM
  before changing anything.
- **D2: NON-BLOCKING. A project with no "Build Phase" (or "Publishing") milestone.** Default: skip it
  and report it to the PM. Don't create or rename milestones.
- **D3: NON-BLOCKING. What "all" StackShift Access clients means.** Default: non-archived, non-test
  projects on the StackShift Access tab. Also, a project already **past** Build Phase would be moved
  backward (later milestones reset to `planned`). Default: skip it and ask the PM.
- **D4: NON-BLOCKING. StackShift II projects on the StackShift I engine.** If UFP or Valli has
  `uses_customer_phases_engine = true`, use that project's own Jump to phase menu (the
  `.../programme/phase` route, which only allows admin, super_admin and marketing). Default: do it
  with an admin account and note it in the report.

## Operator Steps

All of this task is operator steps, because merging changes nothing:

1. Sign in to the production Hub as a PM or admin.
2. Run V1 and save the result.
3. Do the jumps (Implementation Steps 3).
4. Run V2, check AC1–AC5, then check AC6 in the browser.
5. Report to the PM (R6).

No deploys, migrations or env changes.

## Findings (2026-12-02, read-only, hub.webriqs.com in Chrome)

Nothing was clicked or changed. The DB read with the secret key was denied by the permission
system, so the state was read from each project's Timeline and Milestones tabs.

| Project | Classification | Hub state | Needed change |
|---|---|---|---|
| UFP International (`7BDA7C5A-PROJ-01`) | StackShift II | **already active: Build Phase** (1/2 phases done) | none |
| Valli Website (`EC921137-PROJ-01`) | StackShift II | **already active: Build Phase** (Splash page done) | none |
| Baoase StackShift II | StackShift II | programme "Onboard", Day 80 | none (keep as is) |
| Dino Group of Companies Website (`A14C8547-PROJ-02`) | StackShift Access | no active phase; milestones: 1 HTML pages creation, 2 **Build Phase** | Jump to Build Phase |
| Backed by the Bolt Website (`63D8B925-PROJ-01`) | StackShift Access | **no milestones** | blocked (D2) |
| Adriani Website (`18FBFFA0-PROJ-01`) | StackShift Access | **no milestones** | blocked (D2) |
| Sophie Concept Studio Website (`DDE58AEF-PROJ-02`) | StackShift Access | **no milestones** (no Publishing phase) | blocked (D2) |
| Shelly Beach House Website | StackShift Access | programme "Migrate & Rebrand" | none (keep as is) |

**Root cause of the PM's view.** The listing shows "Onboarding" for UFP and Valli even though both
are in Build Phase. `src/app/(hub)/projects/_v2-listing/_load-list-data.ts:198-203` reads the
active phase only from `project_phases` where `source = 'programme'`. Generic-engine phases
(milestones) are never read, so the card falls back to "Onboarding"
(`_project-card-parts.tsx:71-74`). `GET /api/onboarding/projects` (`route.ts:167`) has the same
query. This is a display bug, separate from this data task. The data is already correct.

**User decisions (2026-12-02):** Dino is on hold (not jumped yet). The PM is asked to add phases to
Backed by the Bolt, Adriani and Sophie first. The listing display bug is planned as task 507.

## Implementation Notes (2026-12-02)

### What Changed (production data, through the Hub UI in Chrome, super_admin session)
The user asked to add "Build Phase" and "Publishing Phase" to the StackShift Access projects and
then apply the request. This overrides D2's "don't create milestones" default.

| Project | Phases added (Milestones tab, name only, status Planned, no dates) | Jump to phase → | Result seen in header |
|---|---|---|---|
| Backed by the Bolt Website (`63D8B925-PROJ-01`) | Build Phase, Publishing Phase | Build Phase | "Build Phase" |
| Adriani Website (`18FBFFA0-PROJ-01`) | Build Phase, Publishing Phase | Build Phase | "Build Phase" |
| Sophie Concept Studio Website (`DDE58AEF-PROJ-02`) | Build Phase, Publishing Phase | Publishing Phase | "Publishing Phase", 1/2 phases done (Build Phase → completed) |
| Dino Group of Companies Website (`A14C8547-PROJ-02`) | Publishing Phase (Build Phase already existed) | Build Phase | "Build Phase", 1/3 done (HTML pages creation → completed) |
| UFP International, Valli Website | none | none | already "Build Phase" |
| Baoase, Shelly Beach House | none | none | unchanged (as requested; Shelly is on the programme engine) |

All four projects had already started (`programme_started_at` set), so no start date was
backdated. Each "Milestone created" toast was observed, and each header pill was read after its jump.

### Deviations From Plan
- Milestones were created (D2 default overridden by the user's explicit request).
- No SQL before/after snapshot (V1/V2): the DB read was denied. Evidence comes from each project's
  Timeline and Milestones pages.

### Follow-ups
- The new phases have **no dates**. Timelines show "2 phases without dates — set Start and Due", and
  Sophie's progress bar reads "1-day programme, 22 days overdue" until dates are added. The PM
  should set them on each Milestones tab.
- The production listing still shows "Onboarding" for these projects until **task 507** is deployed.

## QA (2026-12-05, production, read-only)

Database phases match the Implementation Notes: UFP and Valli in Build Phase; Bolt, Adriani and Dino in Build Phase; Sophie in Publishing Phase; Baoase and Shelly Beach unchanged. The listing shows them (with 507 deployed). PM still sets the milestone dates.
