# 509: Role permissions phase 2 — refresh the audit, convert remaining checks and RLS

**Created:** 2026-12-02
**Priority:** MEDIUM
**Type:** refactor (+ migrations, security)
**Recommended Tier:** deep
**Status:** Assigned to developer-1 (2026-12-04, standing auto-assign). Step 1 (audit refresh) done 2026-12-04. D1/D2 decided by Allen 2026-12-05. 509a PR 1 (API + page keys) QA PASS and committed 2026-12-05. 509a PR 2 (projects RLS, migration 201) QA PASS (offline + live look-only) and committed 2026-12-05. 509b PR 1 (customer keys, migration 202) QA PASS and committed 2026-12-05. 509b PR 2 (migration 203: customer write RLS, asset UPDATE/DELETE hole closed, `customer_products` Test User RLS, per-area `rlsConverted(area)`) QA PASS and committed 2026-12-05. **509a PR 1 is in PR #5 (open, 2026-12-05).**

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

## 509a PR 2 implementation (projects RLS on `my_permission()`)

**Status:** QA PASS 2026-12-05; committed to `allen-branch`. Migration 201 is written, not applied. Apply it after 196, 181 and 160; it includes 200's seed, so the order of 200 and 201 doesn't matter. Then the Projects actions can be widened in Settings.

Migration 201 is written, not applied.

### What changed
- Catalog: 4 new keys `projects.edit` (pm, marketing), `projects.manage_tags` (pm, marketing: E1), `projects.manage_milestones` (pm), `projects.manage_tasklists` (pm). New per-key `ceiling` + `rlsGated` on `PermissionDef`; `validateCell(..., rlsConverted)` (E4). set_owner ceiling `all`, default `own` (E2). merge stays narrow-only. hr is capped at `none` for milestones/tasklists (no read access).
- `rlsConverted()` (`load.ts`): calls `projects_rls_converted()` (created by 201). Cached only on success; any failure = narrow-only. Used by the Settings PATCH route and the Settings page/grid.
- API: `PATCH v2/projects/[id]` (tags → manage_tags, other fields and non-archive status changes → edit, archive crossing → archive); tasklists POST and PATCH → manage_tasklists; legacy listing `canManageTags` / `canCreateProject` → keys. Milestone routes rely on RLS (unchanged).
- Migration 201: seeds all 10 `projects.*` keys (50 rows, includes 200's, so apply order can't matter; fails loudly if 196/181/160 are missing); `projects` INSERT/UPDATE/DELETE policies; `projects_guard_update` BEFORE UPDATE trigger (bypass for non-authenticated/anon sessions and Test Users on test rows); non-programme branch of `project_phases_write` / `project_deliverables_write` (programme branch unchanged, E3); marker function; rollback in the header.
- Docs: `_docs/context/permissions.md`, note in `_docs/task/429-programme-engine-cutover.md`. `_docs/mcp-tools.md` untouched (no MCP tool changed).

### Behaviour change with defaults
Only marketing: no longer able to archive, restore, soft-delete or hard-delete a project through RLS. The API already refused all of it. Everything else is identical (84-cell before/after matrix).

### Checks
tsc clean; `next build --webpack` exit 0; `509a-projects-permissions.check.ts` (72 cells, ceiling rules, 30+50 seed rows); `508 ...check.ts` (31 actions, 155 rows, reads 196+201); `bash _docs/task/509a-seed.sql-check.sh`; `bash _docs/task/509a-pr2-rls.sql-check.sh <dir>` (ALL PASS on throwaway Postgres 17).

#### Not live-tested
Settings grid widening against a real DB, browser QA of tag/edit buttons by role, 201 on production.

### QA (2026-12-05): PASS
- **Offline:**
  - 84-cell before/after matrix;
  - the `projects_guard_update` trigger, including a mutation test that caught the earlier `if … elsif` bug, now fixed;
  - seed and RLS SQL checks on throwaway Postgres 17;
  - tsc and the webpack build.
- **Live, look-only** (:3200, Super Admin, production DB, read-only):
  - the gear menu, Members, Milestones and New Task actions all show;
  - Settings → Role permissions lists all 10 `projects.*` keys with the expected scopes: edit and tags for pm and marketing, milestones and task lists for pm;
  - the widening note shows until 201 is applied;
  - 0 console errors.
- Other roles are covered by the offline matrix; one session can't sign in as each role.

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
## 509b PR 1 implementation (customers: keys, API guards, UI)

**Status:** QA PASS 2026-12-05 (offline + live look-only); committed to `allen-branch` (rebased onto 509a PR 2). Migration 202 is written, not applied; apply it after 196.

Migration 202 is written, not applied.

### What changed
- Catalog: 7 `customers.*` keys (create, edit, manage_contacts, manage_products, manage_projects, reopen_onboarding, manage_assets); defaults = the old lists (pm; assets pm + marketing). `view_prehandover` skipped (Allen, Q4).
- `src/lib/customers/permissions.ts`: `roleCan(role, key)`.
- API: customers POST/PATCH (edit and contact keys checked separately for each part of the body), products POST/DELETE + `[productName]` PATCH (new API gate; it had none), reopen-onboarding, `[id]/projects` POST + `[projectId]` PATCH, five asset routes. products, `[productName]` and `[id]/projects` now use `asTestRole` (Q7).
- Pages and UI: `/customers/onboard` redirects without `customers.create` (Q5); customer page hides Edit, Add Project, Reopen, product Add/Edit/Archive, project Edit and Add Asset by key (Test Users act as pm on a test customer); the intake wizard offers only "Existing company" without `customers.create`, and `api/onboarding/projects` answers 403 with a clear message instead of a generic 500 (Q3).
- Migration 202: 35-row seed. Docs: `_docs/context/permissions.md`.

### Reported, not changed
- `api/onboarding/projects/import` creates companies with adminClient for any role that may import projects, marketing included.
- Asset and folder PATCH/DELETE, folder POST: visibility only (`allowed_roles`), no write-role check; RLS `customer_assets_insert` is `with check (true)` (task 560).
- `customer_products` has no Test User RLS policy, so `[productName]` PATCH (user client) is refused for Test Users by RLS.
- The 508 check now reads every `role_permissions` seed migration from 196 on (196, 200, 201, 202), deduped (done in the rebase onto 509a PR 2).

### Checks
tsc clean; `next build --webpack`; `509b-customers-permissions.check.ts` (63 cells, 35 seed rows, wiring over 21 routes); 508 and 509a checks; `509b-seed.sql-check.sh` (196 + 200 + 202 on a throwaway Postgres).

### Not live-tested
Customer page buttons by role, the redirect, the intake error, any customer write.

### QA (2026-12-05): PASS
- **Offline:**
  - old rules vs new defaults: identical access for every role, including users with no role;
  - all 20 signed-in routes still authenticate;
  - the new `[productName]` PATCH API gate;
  - the intake 403 message;
  - the seed SQL check.
- **Live, look-only** (:3201, Super Admin, production DB, read-only):
  - /customers and "New Customer";
  - `/customers/onboard` opens for a role with `customers.create`;
  - the intake gate is hidden for Super Admin;
  - Settings → Customers shows all 7 keys with the expected defaults (pm; assets pm + marketing);
  - the 509a Projects area is intact after the rebase;
  - 0 console errors.

## 509b PR 2 implementation (customers RLS on `my_permission()`)

**Status:** QA PASS 2026-12-05; committed to `allen-branch`. Migration 203 is written, not applied.

**Migration 203** (`supabase/migrations/203_customers_rls_my_permission.sql`, header has the verbatim rollback):
1. Seeds the 35 `customers.*` rows (same as 202, so either order works), history trigger off.
2. `customers`: INSERT `customers.create`; UPDATE `customers.edit` or `customers.manage_contacts` with `customers_guard_update` (BEFORE UPDATE) deciding per column; DELETE **admin / super_admin only** (hard-coded; no customer-delete API route exists).
3. `contacts` write = `manage_contacts`; `customer_products` write = `manage_products`.
4. `customer_products` Test User RLS: restrictive hide of `is_test` customers' rows + `customer_products_test_user_all`; `is_test_customer()` is SECURITY DEFINER.
5. `customer_assets` / `customer_asset_folders`: INSERT = `manage_assets`; UPDATE / DELETE = existing visibility branches AND `manage_assets`. Closes the hole where any signed-in user (a client included) could update/delete another customer's unrestricted file via PostgREST.
6. `customers_rls_converted()` marker.
Apply order: 196, 181, 201, then 202/203. 204 is safe either way: its policy section is a no-op once 203 is applied. Roll back 205 (task 562) before 203.

**App:** `rlsGated` is now `"projects" | "customers"`; `rlsConverted(area)` and `rlsConvertedAreas()` (per-area probe, success cached 5 min per area); `validateCell(..., rls)` takes a boolean or a per-area record; Settings text says which migration unlocks what. `customers.create/edit/manage_contacts/manage_products/manage_assets` are `rlsGated: "customers"` with `upTo("all")` ceilings; `manage_projects` / `reopen_onboarding` have ceilings but no gate (adminClient writes). Asset PATCH/DELETE and folder POST/PATCH/DELETE check `customers.manage_assets`. Folder GET provisions the system tree with adminClient after a staff + customer/project visibility check.

**Defaults change only for:** pm hard-delete of a customer row; developer / hr / client asset and folder update/delete; developer / hr folder insert.

**Checks:** 508 / 509a / 509b check scripts, `509b-seed.sql-check.sh`, `509a-pr2-rls.sql-check.sh`, and `509b-rls.sql-check.sh` (133-cell before/after matrix; only the intended cells change).

**Decision (Allen, 2026-12-05):** `customers.manage_assets` stays at pm + marketing. Developer and HR losing folder writes (create, rename, delete) is accepted; admins can widen it in Settings once 203 is applied.

**Not live-tested:** everything needs migration 203 applied; until then the app runs on the old RLS and narrow-only cells.

**Follow-ups:** task 562 hides test customers' assets and folders; task 564 covers helper-function EXECUTE grants. The `contacts` read policy excludes hr and marketing (unchanged).

### QA (2026-12-05): PASS
- **Offline matrix** (independent throwaway Postgres 17, real migration files):
  - only the intended cells change, all allow → deny;
  - the asset/folder hole is proven open before 203 and closed after;
  - the `customers_guard_update` per-column split, Test Users, service_role and anon behave as intended;
  - idempotency and the rollback are clean.
- **Fixes after the first QA round:**
  - 204 is now a no-op when `customers_rls_converted()` exists. QA verified 203 → 204 equals 203 alone, and 204 → 203 reaches the same end state.
  - `is_test_customer(text)` revokes PUBLIC and anon, and grants authenticated and service_role.
- **Code read:** all asset/folder write routes gate `customers.manage_assets`, and folder provisioning uses `adminClient` only after the staff + visibility check. `rlsConverted(area)` caches success only and fails narrow.
- **Live, look-only** (:3201, Super Admin; 203 not applied): the project Files tab tree, `/customers/[customerId]` (Edit, Copy Onboarding Link, all tabs including Assets), Settings → Customers (7 keys) and Projects all work, with 0 errors.
- **Production check (manager, read-only):** `get_my_role`, `my_permission`, `is_test_project`, `get_my_is_test_user` and `get_my_customer_id` are SECURITY DEFINER and executable by PUBLIC/anon. This is pre-existing and is task 564.

## Follow-ups noted (2026-12-05)
- Test-data hiding for `customer_assets` / `customer_asset_folders` of `is_test` customers (no customer join in their RLS today). Left out of 509b PR 2; now task 562 (`_docs/task/562-test-customer-assets-hidden.md`).
- The `contacts` read policy excludes hr and marketing. Left as is (out of scope).

