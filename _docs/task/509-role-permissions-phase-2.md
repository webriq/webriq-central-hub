# 509: Role permissions phase 2 — refresh the audit, convert remaining checks and RLS

**Created:** 2026-12-02
**Priority:** MEDIUM
**Type:** refactor (+ migrations, security)
**Recommended Tier:** deep
**Status:** Assigned to developer-1 (2026-12-04, standing auto-assign). Step 1 (audit refresh) done 2026-12-04. D1/D2 decided by Allen 2026-12-05. 509a PR 1 (API + page keys) QA PASS and committed 2026-12-05. 509a PR 2 (projects RLS, migration 201) and 509b PR 1 (customer keys, migration 202) implemented 2026-12-05 in worktrees `hub-dev1-509a-pr2` and `hub-dev1-509b`; offline QA PASS for both; the live look-only browser checks wait on the QA login (Allen's magic-link OK must reach the QA session directly). Their write-ups are in `_docs/task/509a-pr2-implementation.md` and `_docs/task/509b-pr1-implementation.md`, merged here on commit. 509b PR 2 (migration 203, per-area `rlsConverted(area)`) starts after 509a PR 2 is committed.

---

## Overview

Task 508 added configurable role permissions (`role_permissions`, catalog, `can()`, Settings grid) and converted only the task/ticket edit tiers, MCP scopes and sidebar links. Settings are narrow-only because RLS and the other hard-coded checks still enforce the old matrix. This task converts the rest, area by area, and then lets settings widen access.

## Requirements

1. **Refresh `_docs/plan/rbac-access-audit.md`** (snapshot at migration 127; repo at 195) from the current policies and routes: HR leave (435), test data (476/181), Orders (503/504), archive (501), Drive (436), wiki, timer, programme after 429. This was step 1 of 508 and was deferred (see 508 Implementation Notes). Show the user every cell that changed.
2. **Convert hard-coded API role checks per area** to catalog keys + `can()`. Inventory on 2026-12-02 (files under `src/app/api` with a role array or `role ===` check, by top folder):

   | Area | Files | Notes |
   |---|---|---|
   | admin | 62 | mostly locked (Zoho tools, user mgmt) — confirm which, if any, become configurable |
   | projects | 21 | create/update/delete, members, tags, archive (501) |
   | customers | 11 | create/update, contacts, products, assets |
   | desk | 8 | reply, status, internal notes, contacts |
   | tasks | 4 | delete (migration 111), move/assign beyond the edit tier |
   | wiki / onboarding / classification | 3 each | |
   | stackshift-orders | 2 | after 504 is approved |
   | time-logs, tickets, tasklists, staff-directory, reply, plan, orchestrate, ops-chat, execution, digest, assessment | 1 each | cron/auth: locked |

   Re-run before starting: `grep -rlE "\[(\"|')(admin|pm|super_admin|developer|marketing|hr)(\"|'), *(\"|')|role (===|!==) (\"|')(admin|pm|developer|marketing|hr|super_admin|client)" src/app/api`
3. **Programme `WRITE_ROLES`** (`src/app/api/projects/[projectId]/programme/**`) — only after task 429 lands.
4. **Page guards** (`redirect()` on role) for converted areas use the same keys as their API routes.
5. **RLS:** rewrite each converted area's policies to call `my_permission('<key>')` with the `CASE` pattern in `_docs/context/permissions.md`; one migration per area, PGlite-tested per role. Only once an area's RLS and API both read the table may its catalog entries allow widening (replace the narrow-only rule in `validateCell()` with a per-key `ceiling`).
6. **Timer start** (developer-only, currently a locked rule) — decide whether it becomes `timer.start`.

## Out of Scope

- Locked rules (see `_docs/context/permissions.md`).
- Per-user overrides.

## Open Decisions

- **D1 — BLOCKING:** order of areas and how to split into tasks (recommended: projects → customers → desk → tasks delete → the rest).
- **D2 — BLOCKING:** which `admin`-folder routes, if any, become configurable.

## Acceptance Criteria

Per area task: the 508 no-regression check extended with the area's old rules; PGlite RLS check per role; browser check as each role; widening tested only after RLS is converted.

## Decisions (Allen, 2026-12-05)
- **D1:** one sub-task per area, each with its own migration, PGlite test and widening step, in this order:
  - **509a** projects (two PRs: API/page keys, then RLS);
  - **509b** customers;
  - **509c** desk;
  - **509d** tasks delete/move/assign;
  - **509e** the rest: wiki, orders, drive, programme after 429, timer, and HR last.
- **D2:** no `api/admin/**` route becomes configurable. A route converted later must move out of the admin folder first.
- **Time-log read drift:** RLS 094 still lets developers read all time logs, while the API/UI limits read-all to admin/super_admin/pm/hr. This is a bug, to fix in 509d: tighten RLS to own logs plus logs on assigned tasks.

## Step 1 (developer-1, 2026-12-04)
`_docs/plan/rbac-access-audit.md` gained a "Refresh 2026-12-04" section (migrations 128–199, routes by grep):
- 11 changed cells and the new surfaces;
- the inventory re-run (131 files, including a v2 line the 12-02 table missed);
- a drift list.

Not verified: live production RLS. Helper-based checks and about 26 page redirects need their own inventory per area.

## 509a PR 1 implementation (projects: API + page keys, no RLS)

**Status:** QA PASS 2026-12-05; committed to `allen-branch`. Migration 200 is written, not applied (until then the catalog defaults, identical, are used). Apply 200 before any projects RLS (PR 2): SQL `my_permission()` returns `none` for a missing row.

**Keys** (area "Projects", defaults = the old hard-coded lists, narrow-only): `projects.create` (pm, marketing), `projects.delete` (pm), `projects.archive` (pm), `projects.merge` (pm; cross-customer merges stay admin-only), `projects.manage_members` (pm `all`; developer, marketing, hr, client `own`), `projects.set_owner` (every non-admin role `own`). `own` = projects they created. Admin/super_admin always full.

**Files:** `src/lib/permissions/{catalog,can}.ts` (6 keys, `hasPermission()`); `src/lib/programme/membership-rules.ts` (`canManageProjectMembers` / `canSetProjectOwner` now take `Permissions`); API: `v2/projects/[projectId]` (DELETE, archive), `lib/projects/merge/auth.ts`, `projects/[projectId]/members` (POST/DELETE/PATCH), `v2/projects/[projectId]/classification`, `onboarding/projects` (+`/import`); pages/UI: `projects/new`, `projects/import`, `_v2-listing` and `_legacy-listing` loaders, `projects-old/page.tsx`, project header, Members tab, onboarding list, projects-old delete + collaborator actions; `supabase/migrations/200_role_permissions_projects_seed.sql`; `_docs/context/permissions.md`; `_docs/plan/rbac-access-audit.md` (refresh).

**Checks:** `npx tsc --noEmit`; `next build --webpack`; `npx tsx _docs/task/509a-projects-permissions.check.ts` (old rule vs `can()` for every role incl. null/unknown × creator × key, seed = defaults, narrowing, narrow-only); the 508 check (seed now read from 196 + 200); `bash _docs/task/509a-seed.sql-check.sh <scratch>` (196 + 200 on a throwaway Postgres: idempotent, 135 rows, no seed history, trigger still logs).

**Decisions:** a role with no profile is denied member/owner management (the old code let `isCreator` through; unreachable). `applyRoleRules` blocks cross-customer merges for anyone not admin/super_admin (was `pm` only; same today).

**Follow-ups for PR 2:** legacy listing `canCreateProject` and `canManageTags` (admin/pm/SA, tasks 209/232) stay hard-coded in `_legacy-listing/_load-list-data.ts` and `projects-old/page.tsx`. Tags fit with the RLS work (tags is a `projects` column written under `projects_pm_write`). Project field edit, milestones, tab writes and project view are keyed in PR 2.

**Not live-tested:** the Settings grid with the Projects area while logged in; the per-role browser pass (QA); any narrowing against the production `role_permissions` (no prod write — narrowing is covered by the check script); migration 200 on the real Supabase (tested on a throwaway Postgres 17 only).

### QA (2026-12-05): PASS
- **Equivalence:** both checks pass. QA built an independent matrix: 12 role values × creator × 6 keys + the cross-customer block = 99 cells.
  - The only differences are the accepted null/unknown-role denial.
  - Production has 0 null or unknown roles.
  - No old role arrays are left in the code.
- **Auth and asTestRole:** every converted check still runs after getUser/getClaims plus the profile read, and the 403 texts are unchanged. asTestRole is used exactly as before.
- **Migration 200:** re-run on loopback Postgres 17: idempotent, 135 rows, 0 seed history rows. Production `role_permissions` is owned by postgres, so `disable trigger` works.
- **Live, look-only (Super Admin):**
  - pages, the gear menu and the Members tab show full access;
  - Settings has a "Projects" area with the defaults and narrow-only options;
  - 0 console or hydration errors.

  Other roles live: not verifiable with one session; covered by the code read and the matrix.
- **Note:** an admin edit to a projects.* cell made before 200 is applied survives 200 (`on conflict do nothing`).

## 509a PR 2 decisions (Allen, 2026-12-05)
- **E1:** `projects.manage_tags` defaults to pm + marketing, matching today's RLS.
- **E2:** `projects.set_owner` ceiling for pm is `all`. The default stays `own`.
- **E3:** task-list table RLS goes in 509a. `LIST_CREATE_ROLES` on task move goes in 509d.
- **E4 (manager):** an "RLS converted" probe gates widening. It is cached only on success; when the probe fails, the grid stays narrow-only.
- 201 must include 200's seed idempotently (or refuse to run without it), because SQL `my_permission()` returns `none` for a missing row.

## 509b customers: decisions (Allen and manager, 2026-12-05)
- **Plan:** developer-1's plan is approved: 8 keys, two PRs (PR 1 keys and guards with seed 202; PR 2 RLS 203 with its own seed and a per-area probe).
- **Q1 (Allen):** customer hard-delete becomes admin-only (a tightening; no code path uses it).
- **Q2 (Allen):** the asset INSERT hole (`with check (true)`) is fixed now as standalone task **560**. 509b PR 2 then switches that policy to `customers.manage_assets`.
- **Q3 (Allen):** marketing doesn't create companies through the intake. Report it, and make the intake show a clear error instead of failing silently.
- **Q4 (manager):** skip `customers.view_prehandover`.
- **Q5 (manager):** add a server redirect on `/customers/onboard` for roles without `customers.create`.
- **Q6 (manager):** `customers.manage_projects` stays separate from `projects.*`.
- **Q7 (manager):** add `asTestRole` to the products/projects routes, following the CLAUDE.md convention for role-gated customer routes.

- **Import route (Allen, 2026-12-05):** leave `api/onboarding/projects/import` as is. Marketing keeps creating new companies through import (adminClient); the Q3 rule applies to the intake form only.
