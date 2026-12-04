# 536: Programme permissions — PMs can start a programme and Jump to phase (`programme.start`, `programme.jump_phase`)

**Created:** 2026-12-04
**Priority:** MEDIUM
**Type:** enhancement + migration (seed)
**Recommended Tier:** standard
**Status:** Testing

---

## Overview

Before this task, PMs could not use **Jump to phase** on the Timeline or **Start** a programme from it:

- `_onboarding-detail.tsx` hid both behind `canManagePhases = role !== "pm" && role !== "developer"` (task 146).
- The StackShift I phase route (`programme/phase`) allowed only admin / super_admin / marketing.
- The generic route (`programme/generic-phase`) and the start route (`programme/start`, task 153) already allowed `pm`, so the routes and the interface disagreed.
- The New Project wizard hid its "start at a later phase" picker from PMs (same `canManagePhases` rule), and the create route refused later-phase scheduled starts for PMs.

The user asked for PMs to have both actions, managed in **Settings › Role permissions** (task 508), and for the wizard's start options to follow the same setting.

Decisions (user, 2026-12-04):
- PMs can Jump to phase, configurable in Role permissions.
- PMs can start the programme too, as a separate setting.
- Without the start permission, the wizard offers only **Draft** and the create route refuses any other mode.

## Requirements

### R1 — Catalog keys + seed
- [x] `programme.start`, area "Programme": "Start a programme from the Timeline, or start/schedule it at a later phase". Scopes `all | none`; defaults pm + marketing `all`, others `none`.
- [x] `programme.jump_phase`, area "Programme": "Jump a running programme to another phase (Timeline)". Same scopes and defaults.
- [x] Migration `198_role_permissions_programme.sql` seeds both keys (one insert, `on conflict do nothing`, rollback in header). **Written, not applied**; until it is, the app uses the catalog defaults.
- [x] The Settings grid picks up the new "Programme" area from the catalog with no change. Task 508 phase 1 is narrow-only: admins can turn PM/Marketing off but can't grant HR or Developer.

### R2 — Jump to phase (`programme.jump_phase`)
- [x] StackShift I Timeline: the Jump to phase menu on a running programme shows when `can(perms, "programme.jump_phase") === "all"` (`_onboarding-detail.tsx`).
- [x] Generic Timeline: `GenericPhaseView` takes a `canJumpToPhase` prop that gates `GenericJumpToPhaseMenu`.
- [x] `programme/phase` route, already-started branch: requires `programme.jump_phase` (403 otherwise).
- [x] `programme/generic-phase` route: its hard-coded `WRITE_ROLES` is replaced by `programme.jump_phase`; a jump on a not-started programme (which starts it) also requires `programme.start`.

### R3 — Start the programme (`programme.start`)
- [x] StackShift I not-started screen: Start, "Start … Anyway", the "Proceed" alternative-phase picker, and the not-started Jump to phase menu are gated by `canStartProgramme` (replacing `canManagePhases`, now removed).
- [x] Generic not-started screen (`GenericNotStartedScreen`): its `canManagePhases` prop is renamed `canStartProgramme`.
- [x] Without permission, both screens show "Not started yet." (was "Marketing manages the programme start date.").
- [x] `programme/start` route: `WRITE_ROLES` replaced by `programme.start`.
- [x] `programme/phase` route, not-started branch: requires `programme.start` (403 "Not permitted to start the programme").

### R4 — New Project wizard (`programme.start`)
- [x] `_content.tsx`: `canStartProgramme = can(usePermissions(role), "programme.start") === "all"` (the variable was renamed from `canManagePhases`, in `_phases-step.tsx` too).
- [x] Without permission: the **Now** / **Scheduled** buttons are disabled, new cards default to **Draft** (`initTypeCardState(c, canStartProgramme)`), and a note says "Saved as a Draft — your role can't start programmes." The later-phase picker stays hidden.
- [x] `api/onboarding/projects` POST: `mode !== "save"` without `programme.start` → 403. This one check replaces the old `PHASE_WRITE_ROLES` later-phase check; scheduled starts at any phase are covered by it.

### R5 — RLS-safe writes (bug found while implementing)
- [x] Programme-phase RLS (migration 160: `project_phases_write` for `source='programme'`, `phase_programme_state_write`) lets only admin / super_admin / marketing write. A blocked RLS update matches 0 rows and returns **no error**, so a PM's jump would have returned 200 without changing anything.
- [x] The `programme/phase` route's already-started branch now writes `project_phases` (scoped `.eq("project_id", projectId)`) and `phase_programme_state` with `adminClient`, after the permission check. Reads stay on the session client. This is the same pattern `programme/generic-phase` and `seedProgrammeAtPhase` already used. No RLS change.

### R6 — Checks and docs
- [x] `_docs/task/508-configurable-role-permissions.check.ts` now reads seeds from migrations 195 **and** 198 (`SEED_MIGRATIONS`).
- [x] `_docs/context/permissions.md` lists the two keys, migration 198, and the service-role note.

## Files changed

| File | Change |
|---|---|
| `src/lib/permissions/catalog.ts` | + `programme.start`, `programme.jump_phase` |
| `supabase/migrations/198_role_permissions_programme.sql` | new: seed for both keys |
| `src/app/api/projects/[projectId]/programme/phase/route.ts` | permission checks per branch; `adminClient` writes in started branch |
| `src/app/api/projects/[projectId]/programme/generic-phase/route.ts` | `programme.jump_phase` instead of `WRITE_ROLES` |
| `src/app/api/projects/[projectId]/programme/start/route.ts` | `programme.start` instead of `WRITE_ROLES` |
| `src/app/api/onboarding/projects/route.ts` | `programme.start` for non-Draft modes; `PHASE_WRITE_ROLES` removed |
| `src/app/(hub)/projects/[classification]/[projectId]/_onboarding-detail.tsx` | `canStartProgramme` / `canJumpToPhase`; `canManagePhases` removed |
| `src/app/(hub)/projects/[classification]/[projectId]/_generic-phase-view.tsx` | props `canStartProgramme`, `canJumpToPhase` |
| `src/app/(hub)/projects/[classification]/[projectId]/_generic-phase-empty-states.tsx` | prop renamed `canStartProgramme`; fallback copy |
| `src/app/(hub)/projects/new/_content.tsx` | `canStartProgramme` from permissions; Draft default |
| `src/app/(hub)/projects/new/_phases-step.tsx` | Now/Scheduled disabled + note without permission |
| `src/app/(hub)/projects/new/_new-project-types.ts` | `initTypeCardState(classification, canStartProgramme = true)` |
| `_docs/task/508-configurable-role-permissions.check.ts` | reads seed from 195 + 198 |
| `_docs/context/permissions.md` | documents the keys |

## Verification

- [x] `npx tsc --noEmit` passes.
- [x] `npx tsx _docs/task/508-configurable-role-permissions.check.ts` passes (23 actions, 115 seed rows).
- [ ] Browser acceptance (not run yet):
  - **A1** PM, StackShift I project, running programme → Jump to phase menu visible; jumping moves the active phase and the change persists after reload (proves R5).
  - **A2** PM, generic project (Access / FlowForge), running → Jump to phase works.
  - **A3** PM, not-started StackShift I project → Start and the start-at-phase picker work; generic not-started → Start Onboarding works.
  - **A4** PM, New Project wizard → Now / Scheduled enabled, later-phase picker visible; creating with "Now" at Phase 3 starts at Phase 3.
  - **A5** Admin turns `programme.jump_phase` off for PM → menu hidden; direct PATCH to `programme/phase` (started) and `programme/generic-phase` → 403.
  - **A6** Admin turns `programme.start` off for PM → Timeline Start hidden ("Not started yet."); wizard shows Draft only with the note; POST `api/onboarding/projects` with `mode: "start"` / `"save_scheduled"` → 403; `"save"` works.
  - **A7** Developer → no Start / Jump anywhere; routes 403. Marketing unchanged.
  - **A8** Test User on a test project (acts as pm) → same as A1–A4.

## Notes / follow-ups

- Migration 198 must be applied after 195. Until then, toggling these keys in Settings has no stored row to change.
- Task 509 (role permissions phase 2) listed "programme WRITE_ROLES after 429": the start/phase/generic-phase routes are now on catalog keys. Other programme routes (complete-phase, kickoff, deliverables, …) still use hard-coded role lists.
- Schedule drag/resize (`canEditSchedule`) and Add deliverable (`canAddDeliverable`) are unchanged.

## Quality Gate Notes

### Result
PASS

### Standards Review
- No dead code: `canManagePhases`, `WRITE_ROLES` (start, generic-phase), `START_ROLES` and `PHASE_WRITE_ROLES` are fully removed; no leftover references.
- Names match behaviour: the wizard's `canManagePhases` was renamed `canStartProgramme` everywhere it now means `programme.start`.
- Permission checks follow `_docs/context/permissions.md`: routes call `loadPermissions()` with the role after `asTestRole()`; Client Components use `usePermissions(role)`; each key has a catalog entry, a seed and enforcing code.
- `adminClient` is used only for writes after the app-side check (documented service-access write), scoped by `project_id`. No new `any`, no debug logging.
- `npx tsc --noEmit` and the 508 check script pass after the fixes below.

### Deviations
- Minor — migration renamed `198_role_permission_jump_phase.sql` → `198_role_permissions_programme.sql` because it seeds both keys. Check script and this doc updated.
- Minor — `programme/generic-phase` now also requires `programme.start` when the target project has not started, so a role with only `programme.jump_phase` can't start a programme through it (matches the StackShift I route). The UI only shows that menu on a running programme, so nothing visible changes.
- Medium (accepted, user-approved) — the StackShift I phase route now writes programme phase rows with the service role instead of relying on RLS. Access is decided by the permission check; RLS still guards every other writer.

### Required Fixes
- None.

