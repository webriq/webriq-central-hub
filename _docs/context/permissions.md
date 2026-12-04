# Configurable role permissions (task 508)

Admins change what a role may do in **Settings › Role permissions** without a deploy. Phase 1 covers task/ticket edit tiers, MCP connector scopes, sidebar links, `programme.start` (Timeline Start buttons and start-at-phase; New Project wizard "Now"/"Scheduled" — without it the wizard only saves Drafts and the create route 403s any other mode) and `programme.jump_phase` (Timeline "Jump to phase" on a running programme). Seed for both: migration 198. Both phase routes write with the service role after the check because programme-phase RLS is admin/marketing-only. Every other role check is still hard-coded (follow-up: task 509).

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Action catalog | `src/lib/permissions/catalog.ts` | `PERMISSIONS`: key, area, label, allowed `scopes`, per-role `defaults`, optional `params.statuses`. Defaults = the old hard-coded behaviour. |
| Values | `role_permissions` (migration 195) | One row per (role, action): `scope` `all\|member\|own\|none`, `params` jsonb for list-type actions. `admin`/`super_admin` never stored: always full. |
| History | `role_permissions_history` | Filled by trigger on every insert/update/delete (`changed_by = auth.uid()`). Admin-readable only. |
| SQL lookup | `my_permission(action)` | admin → `all`; missing row → `none`. No RLS policy uses it yet (phase 2). |
| Server | `loadPermissions(role, client?)` in `src/lib/permissions/load.ts` | Cached per request. Any read error (migration not applied) → catalog defaults. |
| Client | `usePermissions(role)` from `src/components/permissions-provider.tsx` | Loaded in `(hub)/layout.tsx` for the user's role, plus `pm` for a Test User (acts as pm on test projects). |
| Checks | `can(perms, key)` → scope; `allows(scope, { own, member })` | The caller decides what `own` means per action (catalog `own` label). |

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

- `npx tsx _docs/task/508-configurable-role-permissions.check.ts` — catalog shape, seed = defaults, defaults = the pre-508 hard-coded rules (tasks, tickets, MCP, sidebar), narrow-only validation.
- `_docs/task/508-role-permissions.sql-check.mjs` — migration 195 on PGlite (idempotent, RLS, triggers, rollback). See the file header for how to run it.
