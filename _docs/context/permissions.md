# Configurable role permissions (task 508)

Admins change what a role may do in **Settings › Role permissions** without a deploy. Phase 1 (task 508) covers task/ticket edit tiers, MCP connector scopes and sidebar links. Phase 2 (task 509) converts the rest area by area: **509a projects** (API + page keys, PR 1; RLS + widening, PR 2) is done; **509b customers** (keys, guards and UI, PR 1; RLS + widening, PR 2) is done; 509c desk, 509d tasks delete/move and 509e the rest follow. Checks not yet converted are still hard-coded.

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Action catalog | `src/lib/permissions/catalog.ts` | `PERMISSIONS`: key, area, label, allowed `scopes`, per-role `defaults`, optional `params.statuses`. Defaults = the old hard-coded behaviour. |
| Values | `role_permissions` (migration 196; seeds per area: 200 = the six PR 1 `projects.*` keys, 201 = all ten `projects.*` keys) | One row per (role, action): `scope` `all\|member\|own\|none`, `params` jsonb for list-type actions. `admin`/`super_admin` never stored: always full. |
| History | `role_permissions_history` | Filled by trigger on every insert/update/delete (`changed_by = auth.uid()`). Admin-readable only. |
| SQL lookup | `my_permission(action)` | admin → `all`; missing row → `none`. Used by the `projects` RLS (migration 201); the other areas' RLS still use `get_my_role()`. |
| Server | `loadPermissions(role, client?)` in `src/lib/permissions/load.ts` | Cached per request. Any read error (migration not applied) → catalog defaults. |
| Client | `usePermissions(role)` from `src/components/permissions-provider.tsx` | Loaded in `(hub)/layout.tsx` for the user's role, plus `pm` for a Test User (acts as pm on test projects). |
| Checks | `can(perms, key)` → scope; `allows(scope, { own, member })` | The caller decides what `own` means per action (catalog `own` label). |

## Projects keys (task 509a)

| Key | Scopes | Defaults (= the old lists) | Enforced in |
|---|---|---|---|
| `projects.create` | all/none | pm, marketing | `projects/new` + `projects/import` pages, `api/onboarding/projects` (+`/import`), listing `canCreate` |
| `projects.delete` | all/none | pm | `DELETE api/v2/projects/[id]`, header and listing delete menus |
| `projects.archive` | all/none | pm | `PATCH api/v2/projects/[id]` when status crosses `archived` (task 501), header menu |
| `projects.merge` | all/none | pm | `lib/projects/merge/auth.ts` (4 merge routes), header menu. Cross-customer merges stay admin-only (hard-coded in `applyRoleRules`) |
| `projects.manage_members` | all/own/none | pm `all`; developer, marketing, hr, client `own` | members POST/DELETE, `v2/projects/[id]/classification`, Members tab, listing and header menus |
| `projects.set_owner` | all/own/none | every non-admin role `own` | members PATCH, Members tab, listing menus |
| `projects.edit` | all/none | pm, marketing | `PATCH api/v2/projects/[id]` (details, plain status changes); RLS UPDATE + guard trigger |
| `projects.manage_tags` | all/none | pm, marketing (matches the old RLS; the legacy UI used pm only) | `PATCH api/v2/projects/[id]` with `tags`, legacy listing `canManageTags`; RLS + guard trigger |
| `projects.manage_milestones` | all/none | pm | RLS on the non-programme branch of `project_phases` (milestones API routes rely on it) |
| `projects.manage_tasklists` | all/none | pm | `POST v2/projects/[id]/tasklists`, `PATCH v2/tasklists/[id]`; RLS on the non-programme branch of `project_deliverables` |

- **`own` = "projects they created"** (`projects.created_by`) for both `manage_members` and `set_owner`. Setting a role to `none` removes the creator's right too.
- `canManageProjectMembers(perms, isCreator)` / `canSetProjectOwner(perms, isCreator)` (`lib/programme/membership-rules.ts`) take a `Permissions`, not a role. A missing/unknown role (no profile) is denied; the old code let `isCreator` through for it, which cannot happen in practice.
- **RLS (migration 201, written not applied):** `projects` INSERT/UPDATE/DELETE policies use `my_permission()`; SELECT is unchanged. `projects_guard_update` (BEFORE UPDATE) checks what one UPDATE policy can't: crossing `archived` needs `projects.archive`, soft-delete/restore of `deleted` needs `projects.delete`, `tags` needs `projects.manage_tags`, any other column or plain status change needs `projects.edit`. The trigger is bypassed for every non-`authenticated`/`anon` session (service_role = adminClient, cron, SECURITY DEFINER) and for Test Users on `is_test` rows. `project_phases_write` / `project_deliverables_write`: only the `source <> 'programme'` branch uses the keys; the programme branch is still `admin/super_admin/marketing` (task 429 starts from 201's text, not 160's). Default behaviour is unchanged except marketing can no longer archive, soft-delete or hard-delete through RLS (the API already refused all three).
- **Still hard-coded:** programme `WRITE_ROLES` (task 429), merge tables' RLS (180), tab writes/project view, the `LIST_CREATE_ROLES` list in `lib/tasks/phase-tasklist.ts` (509d).
- Check: `npx tsx _docs/task/509a-projects-permissions.check.ts` (old-rule vs `can()` equivalence for every role incl. null × creator × key) `bash _docs/task/509a-seed.sql-check.sh <scratch-dir>` (migrations 196 + 200 on a throwaway Postgres) and `bash _docs/task/509a-pr2-rls.sql-check.sh <scratch-dir>` (migration 201 per-role RLS matrix: old vs new policies, programme rows, narrowed/widened cells, Test Users, service_role, 201 without 200, rollback).

## Customers keys (task 509b, PR 1 + PR 2)

| Key | Scopes | Defaults (= the old lists) | Enforced in |
|---|---|---|---|
| `customers.create` | all/none | pm | `POST api/customers`, `/customers/onboard` page (redirect), the intake's "New company" (`api/onboarding/projects` + wizard) |
| `customers.edit` | all/none | pm | `PATCH api/customers/[id]` (name, status, tone, automation, budget), customer page Edit button |
| `customers.manage_contacts` | all/none | pm | the primary-contact part of customer PATCH (`contact_name` / `contact_email`) |
| `customers.manage_products` | all/none | pm | products POST/DELETE, `products/[productName]` PATCH (it had no API check before; RLS was the only gate), customer page product buttons |
| `customers.manage_projects` | all/none | pm | `[id]/projects` POST, `[id]/projects/[projectId]` PATCH. Separate from `projects.create` / `projects.edit` (those include marketing) |
| `customers.reopen_onboarding` | all/none | pm | `reopen-onboarding` POST, "Reopen for Update" button |
| `customers.manage_assets` | all/none | pm, marketing | assets POST, upload, upload/sign, content PATCH, generate-md, Add Asset buttons |

- Who may *see* or alter a restricted asset stays per-asset (`allowed_roles` / `allowed_user_ids`): a documented exception, not a key.
- `products`, `products/[productName]` and `[id]/projects` now run `asTestRole()` (task 476) before the key, so a Test User acts as pm on a test customer. `customer_products` got Test User RLS in migration 203 (restrictive hide of `is_test` customers' rows from non-test users + a Test User policy), so the `[productName]` PATCH (user client) works for them on test customers.
- A new company in the project intake needs `customers.create`: the wizard offers only "Existing company" without it, and the API answers 403 with that explanation instead of a generic 500. (`api/onboarding/projects/import` still creates companies with adminClient for any role that may import projects; reported, unchanged.)
- Still hard-coded: client-isolation, the public onboarding form, credential assets, the pre-handover customer visibility rule (`canSeeHiddenCustomers`), programme `customer_phases` / `customer_deliverables` (task 429).
- **RLS (509b PR 2, migration 203, written, not applied):** `customers` INSERT = `customers.create`; UPDATE = `customers.edit` or `customers.manage_contacts`, told apart per column by `customers_guard_update` (`contact_name` / `contact_email` need `manage_contacts`, everything else `edit`; bypass: not `authenticated`/`anon`, and Test Users on `is_test` rows); **DELETE is admin / super_admin only** (hard-coded, no key; there is no customer-delete API route). `contacts` write = `manage_contacts`, `customer_products` write = `manage_products`. `customer_assets` / `customer_asset_folders`: INSERT = `manage_assets`; UPDATE / DELETE = the existing visibility branches (admin, unrestricted, `allowed_roles`, `allowed_user_ids`) **AND** `manage_assets` (before, any signed-in user, a client included, could update/delete another customer's unrestricted file through PostgREST). Defaults change only for: pm hard-delete; developer / hr / client asset and folder update/delete; developer / hr folder insert.
- **Widening:** the five RLS-backed keys (`create`, `edit`, `manage_contacts`, `manage_products`, `manage_assets`) are `rlsGated: "customers"`: narrow-only until `customers_rls_converted()` exists (probe `rlsConverted("customers")`, cached per area on success only). `manage_projects` and `reopen_onboarding` write with adminClient after the API check, so they widen without a migration. The projects area keeps its own probe (`rlsGated: "projects"`, migration 201).
- **Folder tree provisioning is an adminClient exception:** `assets/folders` GET creates the fixed system tree (`SYSTEM_FOLDER_TREE`) with adminClient after checking the viewer is staff and can see the customer and project with their own session (RLS hides test data), so developer / hr viewers still get the tree although folder INSERT now needs `manage_assets`. Folder POST / PATCH / DELETE and asset PATCH / DELETE check `customers.manage_assets` in the API (raw role, no `asTestRole`, because assets have no Test User RLS).
- **Apply order:** 196, 181, 201, then 202 and 203 (either order; 203 carries 202's rows). 204 (task 560) is independent but apply it BEFORE 203, because it recreates both INSERT policies on role lists.
- **Test customers' files (task 562, migration 205, written, not applied):** `customer_assets` and `customer_asset_folders` get a restrictive SELECT and INSERT guard (`not is_test_customer(customer_id) or get_my_is_test_user()`, admins hidden too) and a permissive Test User policy (full access, no `manage_assets`, no visibility branch). A restrictive SELECT on `storage.objects` (bucket `customer-assets` only, path segment 1 = customer id) closes the direct-Storage read that migration 057's staff policy allowed; it is the **manual, required** `supabase/manual/205b_customer_assets_storage_test_hidden.sql` (the applying role doesn't own `storage.objects` on hosted Supabase), verified by `_docs/task/562-post-apply-check.sql`, which raises if it is missing. `is_test_customer()` is created by both 203 and 205: **the two bodies must stay identical**. The asset/folder write gates use `canManageAssets()` (`asTestRole` then the key), so a Test User acts as pm on a test customer; `canSeeAsset` is unchanged (a restricted asset stays per-asset). Roll back 205 before 203 (203's rollback drops `is_test_customer()`). Separate finding, not changed: the `onboarding-assets` bucket has a public read policy (migration 005).
- **Open follow-up:** the `contacts` read policy (admin, super_admin, pm, developer) excludes hr and marketing and was left alone.
- Checks: `npx tsx _docs/task/509b-customers-permissions.check.ts` (old lists vs `can()`, 63 cells, 202 and 203 seeds, ceilings and per-area probe, wiring), `bash _docs/task/509b-seed.sql-check.sh <scratch-dir>` (196 + 200 + 202) and `bash _docs/task/562-test-assets.sql-check.sh <scratch-dir>` (migration 205: real-customer cells unchanged, test customers hidden from non-test roles, Test Users full access, storage, rollback) and `bash _docs/task/509b-rls.sql-check.sh <scratch-dir>` (migration 203 per-role RLS matrix on a throwaway Postgres: before/after, guard, narrowed/widened cells, Test Users, rollback).

## Rules

- **Every new SECURITY DEFINER helper (RLS helpers like `get_my_role()`, `my_permission()`, `is_test_customer()`) must `revoke all on function … from public, anon;` and `grant execute … to authenticated, service_role;` in the migration that creates it** (task 564, migration 206). Supabase's default privileges give anon EXECUTE on every new function, and the anon key can call it through `/rest/v1/rpc`. Only an anon-reachable policy that calls a revoked helper would error instead of denying; keep policies `to authenticated`.

- **Key format:** `<area>.<verb>[_<qualifier>]`, lowercase snake_case, one dot (`tasks.edit`, `mcp.tasks_manage`, `nav.desk`). The DB CHECK enforces it.
- **Adding an action:** catalog entry + a seed migration (same values as `defaults`) + the code that enforces it. A key nothing enforces is a setting that silently does nothing. Until its seed migration is applied, a key with no stored row uses its catalog default (app side) — `my_permission()` returns `none` for it.
- **Widening is per key (`ceiling`, task 509a PR 2):** `validateCell()` rejects any scope above the role's default unless the catalog entry has a `ceiling` for that role (the widest scope Settings may grant). A key flagged `rlsGated` (enforced by RLS too) is narrow-only until its area's RLS migration is applied (201 projects, 203 customers): the app probes `<area>_rls_converted()` (`rlsConverted(area)` in `load.ts`, cached only on success, any failure = narrow-only) and passes the result to `validateCell`. Keys without a ceiling (all of tasks/tickets/mcp/nav, and `projects.merge`) stay narrow-only because other hard-coded checks or RLS still allow only the defaults. Set a ceiling only when everything that enforces the key honours a wider grant. Statuses outside the default list are always rejected. The grid only offers valid choices; the PATCH route re-validates.
- **Pass the effective role:** server routes call `loadPermissions(profile?.role)` with the role they already gate on (after `asTestRole()`), and Client Components `usePermissions(currentUserRole)`.
- **Locked rules stay hard-coded** and must never get a catalog key: user/role management, admin full access, client `customer_id` isolation, test-data hiding, private data, the public onboarding form, cron/webhook auth, credential assets, Zoho admin tools, developer-only timer start. The check script rejects keys under `users.`, `roles.`, `admin.`, `test_data.`, `credentials.`, `zoho.`, `cron.`.
- **No per-user overrides.** Individual access stays in `project_members`, `phase_members`, `note_collaborators`, `note_folder_shares`, `drive_shares`, `customer_assets.allowed_*`.
- **MCP:** consent offers only the role's current scopes, and `runScopedTool()` re-checks on every call, so narrowing applies to existing connections.
- **Sidebar keys only hide links;** the pages keep their own guards.

## Checks

- `npx tsx _docs/task/508-configurable-role-permissions.check.ts` — catalog shape, seed (196 + 201) = defaults, defaults = the pre-508 hard-coded rules (tasks, tickets, MCP, sidebar), narrow-only validation for keys without a ceiling.
- `_docs/task/508-role-permissions.sql-check.mjs` — migration 196 on PGlite (idempotent, RLS, triggers, rollback). See the file header for how to run it.
