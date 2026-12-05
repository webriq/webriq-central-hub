# Configurable role permissions (task 508)

Admins change what a role may do in **Settings › Role permissions** without a deploy. Phase 1 (task 508) covers task/ticket edit tiers, MCP connector scopes and sidebar links. Phase 2 (task 509) converts the rest area by area: **509a projects** (API + page keys, PR 1) is done; its RLS (PR 2), 509b customers, 509c desk, 509d tasks delete/move and 509e the rest follow. Checks not yet converted are still hard-coded.

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Action catalog | `src/lib/permissions/catalog.ts` | `PERMISSIONS`: key, area, label, allowed `scopes`, per-role `defaults`, optional `params.statuses`. Defaults = the old hard-coded behaviour. |
| Values | `role_permissions` (migration 196; seeds per area: 200 = `projects.*`) | One row per (role, action): `scope` `all\|member\|own\|none`, `params` jsonb for list-type actions. `admin`/`super_admin` never stored: always full. |
| History | `role_permissions_history` | Filled by trigger on every insert/update/delete (`changed_by = auth.uid()`). Admin-readable only. |
| SQL lookup | `my_permission(action)` | admin → `all`; missing row → `none`. No RLS policy uses it yet (phase 2). |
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

- **`own` = "projects they created"** (`projects.created_by`) for both `manage_members` and `set_owner`. Setting a role to `none` removes the creator's right too.
- `canManageProjectMembers(perms, isCreator)` / `canSetProjectOwner(perms, isCreator)` (`lib/programme/membership-rules.ts`) take a `Permissions`, not a role. A missing/unknown role (no profile) is denied; the old code let `isCreator` through for it, which cannot happen in practice.
- Not keyed yet (PR 2, with the RLS rewrite): project field edit, tags, milestones, tab writes, project view. Programme `WRITE_ROLES` waits for task 429. Legacy listing `canCreateProject`/`canManageTags` (admin/pm/SA, tasks 209/232) stay hard-coded.
- Check: `npx tsx _docs/task/509a-projects-permissions.check.ts` (old-rule vs `can()` equivalence for every role incl. null × creator × key) and `bash _docs/task/509a-seed.sql-check.sh <scratch-dir>` (migrations 196 + 200 on a throwaway Postgres).

## Rules

- **Key format:** `<area>.<verb>[_<qualifier>]`, lowercase snake_case, one dot (`tasks.edit`, `mcp.tasks_manage`, `nav.desk`). The DB CHECK enforces it.
- **Adding an action:** catalog entry + a seed migration (same values as `defaults`) + the code that enforces it. A key nothing enforces is a setting that silently does nothing. Until its seed migration is applied, a key with no stored row uses its catalog default (app side) — `my_permission()` returns `none` for it.
- **Phase 1 is narrow-only:** `validateCell()` rejects any scope above the role's default (and statuses outside the default list), because RLS, page guards and the other hard-coded checks still allow only the defaults. The grid only offers valid choices; the PATCH route re-validates.
- **Pass the effective role:** server routes call `loadPermissions(profile?.role)` with the role they already gate on (after `asTestRole()`), and Client Components `usePermissions(currentUserRole)`.
- **Locked rules stay hard-coded** and must never get a catalog key: user/role management, admin full access, client `customer_id` isolation, test-data hiding, private data, the public onboarding form, cron/webhook auth, credential assets, Zoho admin tools, developer-only timer start. The check script rejects keys under `users.`, `roles.`, `admin.`, `test_data.`, `credentials.`, `zoho.`, `cron.`.
- **No per-user overrides.** Individual access stays in `project_members`, `phase_members`, `note_collaborators`, `note_folder_shares`, `drive_shares`, `customer_assets.allowed_*`.
- **MCP:** consent offers only the role's current scopes, and `runScopedTool()` re-checks on every call, so narrowing applies to existing connections.
- **Sidebar keys only hide links;** the pages keep their own guards.

## Checks

- `npx tsx _docs/task/508-configurable-role-permissions.check.ts` — catalog shape, seed (196 + 200) = defaults, defaults = the pre-508 hard-coded rules (tasks, tickets, MCP, sidebar), narrow-only validation.
- `_docs/task/508-role-permissions.sql-check.mjs` — migration 196 on PGlite (idempotent, RLS, triggers, rollback). See the file header for how to run it.
