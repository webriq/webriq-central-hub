# 520: Team Performance permissions (catalog + seed) and sidebar link

**Created:** 2026-12-03
**Priority:** HIGH (Sprint 1, Dec 14–18)
**Type:** feature + migration (seed)
**Recommended Tier:** fast
**Status:** Planned (planning only; no code until the user approves implementation)

Spec S7; follows task 508's rule: a new action = a catalog entry + a seed migration + the code that enforces it (`_docs/context/permissions.md`).

---

## Overview

Three new configurable actions, plus the one already moved into 512:

| Key | Area | Label | Scopes | Defaults | Enforced by |
|-----|------|-------|--------|----------|-------------|
| `nav.team_performance` | Sidebar | Show Team Performance | all, none | all roles except `client` (`allBut("client")`) | sidebar link (this task); page guard and overview API (519/521) |
| `performance.spot_check` | Team Performance | Review spot-check items | all, none | `pm: all` | 525 review API |
| `performance.verify_improvement` | Team Performance | Verify improvements | all, none | `pm: all` | 529 verify API |
| `performance.approve_exception` | Team Performance | Approve deadline changes | all, none | `pm: all` | **512** (already there; listed for completeness, not added twice) |

There is no `performance.close_quarter`: quarters freeze automatically (D15).

Admin and super_admin always have full access (catalog rule). D6 (updated) makes spot-check reviewers PMs or admins only, so `performance.spot_check` is seeded to `pm` and 525 also hard-codes that role rule. There is no QA role.

## Requirements

- [ ] Add the three entries to `PERMISSIONS` in `src/lib/permissions/catalog.ts` (same shape as `nav.hr` / the MCP rows).
- [ ] Seed migration: `insert into public.role_permissions (role, action, scope, params) values …` for every `CONFIG_ROLES` × new key with the defaults above, `on conflict do nothing` (pattern: migration 195 lines 113+). Next free number at implement time.
- [ ] Sidebar: `src/app/(hub)/_components/v2-hub-sidebar.tsx`, `show("nav.team_performance")` → "Team Performance" link to `/performance` (lucide icon, same markup as the neighbouring links). Test Users see it as usual.
- [ ] The `/performance` layout guard (UI/UX 521 owns the page) calls `loadPermissions(role)` + `can()`; this task supplies the key only.
- [ ] Unapplied seed: catalog defaults apply through the existing fallback (`loadPermissions`), so nothing breaks before the migration.

## Out of Scope / Must-Not-Change

- Pages (521/526/527/530). Enforcement inside 512/525/529 APIs (their tasks).
- Locked rules (client isolation) stay hard-coded.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/permissions/catalog.ts` | Modify | 3 entries. |
| `supabase/migrations/NNN_performance_permissions_seed.sql` | Create | Seed rows. |
| `src/app/(hub)/_components/v2-hub-sidebar.tsx` | Modify | Link. |

## Acceptance Criteria

- [ ] A1 (pre-merge) `npx tsx _docs/task/508-configurable-role-permissions.check.ts` still passes (catalog shape valid).
- [ ] A2 (post-deploy) Settings › Role permissions grid shows the three rows with the defaults.
- [ ] A3 (post-deploy) developer and pm see "Team Performance" in the sidebar; a client never does; turning `nav.team_performance` off for developer hides it.
- [ ] A4 no-regression (pre-merge) `npx tsc --noEmit` clean; other sidebar links unchanged.

## Coordination

- 512 adds `performance.approve_exception`. Both edit `catalog.ts`: land 512 first, then rebase.
- 509 (Planned, role permissions phase 2) also edits `catalog.ts`: rebase on conflict, no semantic overlap.

## Open Decisions

- **O1 NON-BLOCKING: `nav.team_performance` default for `marketing` and `hr`.** Default: all (the score is team-wide and the deck says everyone sees it). Admin can switch it off in the grid.

## Operator Steps

1. Apply the seed migration (safe any time; defaults already apply via fallback).
