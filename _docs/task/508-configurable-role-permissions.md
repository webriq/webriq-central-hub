# 508: Configurable Role Permissions (admin-editable role × action grid)

**Created:** 2026-12-02
**Priority:** MEDIUM
**Type:** feature (+ migration, security)
**Recommended Tier:** deep
**Status:** Shipped. QA PASS (`_docs/testing/508-configurable-role-permissions.md`; marketing/hr skipped because no such users exist, and pm wasn't re-run with the table seeded). In `main`; migration 196 applied on production. Verified read-only 2026-12-04.

---

## Overview

Today a role's permissions are hard-coded in 4–5 places that drift apart (RLS policies, API role allow-lists, `src/lib/*/permissions.ts`, page guards, the sidebar, `src/lib/mcp/scopes.ts`). Changing "what a PM may do" needs a migration and/or a deploy.

This task adds **option D**: a central `role_permissions` table holds the *values*; a code-side **action catalog** defines which actions exist. Admins edit a role × action grid in Settings; RLS and the app both read the same table. `admin` / `super_admin` always have full access and are not in the table. A set of **locked rules** stays hard-coded.

Scale evidence (2026-12-02, re-verify before starting):
- `grep -rlE "\[(\"|')(admin|pm|super_admin)(\"|'), *(\"|')" src/app/api | wc -l` → **59** API files with role arrays
- `grep -rlE "role (===|!==) (\"|')(admin|pm|developer|marketing|hr)" src/app src/lib src/components | wc -l` → **119** files
- `grep -c 'create policy' supabase/migrations/*.sql` → **353** policies; 56 migrations call `get_my_role()`
- Latest migration: `194_json_allowed_mime_types.sql` → this task uses **195**

Because of that size this task is **phase 1** (see D1): the foundation plus migrating the existing permission modules. Converting the remaining API routes and RLS policies becomes follow-up tasks, one per area.

## Requirements

### Data model (migration 195, written-not-applied)
- [ ] `role_permissions (role text, action text, scope text, params jsonb null, updated_by uuid → profiles, updated_at timestamptz, PK (role, action))`
  - `role` check: `pm | developer | marketing | hr | client` (admin/super_admin excluded on purpose)
  - `scope` check: `all | member | own | none`
  - `params` only for list-type actions (e.g. `{"statuses":["in_progress","ready_for_qa"]}`)
- [ ] `role_permissions_history (id, role, action, old_scope, new_scope, old_params, new_params, changed_by, changed_at)`, filled by an `AFTER INSERT/UPDATE/DELETE` trigger (never by app code)
- [ ] RLS: `select` for `authenticated`; `insert/update/delete` only where `get_my_role() in ('admin','super_admin')`. History: select admin only, no client writes
- [ ] `public.my_permission(p_action text) returns text`, `stable security definer`, `set search_path = public`: admin/super_admin → `'all'`; else the row's scope; **missing row → `'none'`**
- [ ] Seed rows = the current behaviour (from the refreshed audit, see below), `on conflict do nothing` so re-running is safe

### Action catalog (code)
- [ ] `src/lib/permissions/catalog.ts`: `PERMISSIONS` array `{ key, area, label, scopes, params? } as const satisfies readonly PermissionDef[]`; `PermissionKey` union type
- [ ] Key format `<area>.<verb>[_<qualifier>]`, lowercase snake_case, exactly one dot. A check script asserts the format, unique keys, and that every seeded SQL action is in the catalog
- [ ] Catalog defaults (`defaults: Record<Role, Scope>`) = the same matrix as the seed. Used as the **fallback** when the table is missing (`42P01`) or the RPC is missing (`42883`)

### App helpers
- [ ] `src/lib/permissions/can.ts`: `loadPermissions(supabase, role)` reads that role's rows once per request (`cache()`); `can(perms, key) → Scope`; `allows(scope, { isCreator, isAssignee, isMember }) → boolean`, the same logic as the SQL `CASE`
- [ ] Graceful degrade: a missing table, a missing RPC or a read error falls back to the catalog defaults, never to "deny everything" and never to "allow everything"

### Phase-1 conversion (the existing central modules only)
- [ ] `src/lib/tasks/permissions.ts` → reads `tasks.edit_all_fields`, `tasks.change_status_any`, `tasks.set_status_as_assignee` (params.statuses), `tasks.add_subtask` from the loaded permissions; same exported shape so callers don't change
- [ ] `src/lib/tickets/permissions.ts` → same for the `tickets.*` keys
- [ ] `src/lib/mcp/scopes.ts` → `allowedScopesForRole` reads `mcp.<scope>` keys; `MCP_SCOPES` stays the catalog of scopes
- [ ] `src/app/(hub)/_components/v2-hub-sidebar.tsx` `getNavGroups` → `nav.*` keys for role-hidden items
- [ ] The programme `WRITE_ROLES` sets: **blocked on task 429** (see Coordination); convert after 429 lands, or leave for a follow-up

### Settings UI
- [ ] New "Role permissions" section on `/settings` (`src/app/(hub)/settings/`), admin + super_admin only (reuse `settingsGate("admins")`)
- [ ] Grid: areas as collapsible groups, rows = catalog actions, columns = the 5 roles; each cell is a select limited to that action's `scopes`; list-type actions open a checkbox list of `params` choices
- [ ] Each change saves to `PATCH /api/v2/settings/role-permissions` (validates against the catalog: unknown key, a scope not in `scopes`, or a param not in the choices → 400), with loading state, inline error, and a `toast.success` on save
- [ ] "Reset to default" per row (writes the catalog default)
- [ ] Read-only "Locked" list that names each locked rule with one line on why, so admins know it isn't configurable
- [ ] "Recent changes" list from `role_permissions_history` (last 50)
- [ ] Migration not applied → the section shows the existing `MIGRATION_MISSING` empty state, and the app keeps running on the defaults

### Audit refresh (first step, before seeding)
- [ ] Update `_docs/plan/rbac-access-audit.md` from 127 to the current migrations (194) and routes: add HR leave (435), test data (476/181), Orders (503/504), archive (501), Drive / wiki / timer. The seed and catalog defaults come from this refreshed matrix

## Out of Scope / Must-Not-Change

- **Locked rules stay hard-coded, never in the table or the UI:**
  - user / role management (`/dashboard/users`, `/admin/hub-users`, invite, force-logout)
  - admin / super_admin full access
  - `customer_id` client isolation
  - test-data hiding (`is_test`, restrictive RLS, `loadTestScope()`)
  - private data (own profile, private notes, Personal Drive)
  - the `(public)` onboarding flow
  - cron / webhook auth (`authorizeCronOrStaff`, signed StackShift webhooks)
  - credential-type assets
  - Zoho import / export / backfills
- **No per-user overrides.** Per-user access stays in `project_members`, `phase_members`, `note_collaborators`, `note_folder_shares`, `drive_shares` and `customer_assets.allowed_*`
- **No RLS policy rewrites in phase 1** (D1). Existing policies stay the ceiling, so a setting can narrow access but cannot widen it past RLS. The UI must say this per row where it applies (the catalog field `rlsCeiling: Role[]` marks the roles RLS currently allows)
- The 59 / 119 other hard-coded role checks are not converted here. They're listed in a follow-up task created at the end of this one
- Do not touch the unused `user_roles` table (migration 004) or the stale `lib/auth/role-access.ts` / `require-role.ts`. Their deletion belongs in a separate cleanup
- No new dependencies; no shadcn additions beyond what already exists

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `supabase/migrations/195_role_permissions.sql` | Create | tables, trigger, RLS, `my_permission()`, seed |
| `src/lib/permissions/catalog.ts` | Create | action catalog + defaults + `rlsCeiling` |
| `src/lib/permissions/can.ts` | Create | `loadPermissions`, `can`, `allows`, fallback |
| `_docs/task/508-configurable-role-permissions.check.ts` | Create | catalog key format/uniqueness, seed ↔ catalog parity, `allows()` truth table, fallback |
| `src/lib/tasks/permissions.ts` | Modify | read from permissions, same exported shape |
| `src/lib/tickets/permissions.ts` | Modify | same |
| `src/lib/mcp/scopes.ts` | Modify | `allowedScopesForRole` reads `mcp.*` |
| `src/app/(hub)/_components/v2-hub-sidebar.tsx` | Modify | `nav.*` keys |
| callers of `getTaskEditPermission` / `getTicketEditPermission` / `allowedScopesForRole` | Modify | pass the loaded permissions (grep every caller) |
| `src/app/api/v2/settings/role-permissions/route.ts` | Create | GET grid + history, PATCH a cell (admin gate) |
| `src/app/(hub)/settings/page.tsx` | Modify | mount the new section for admins |
| `src/app/(hub)/settings/_role-permissions.tsx` | Create | grid UI (page-scoped) |
| `src/types/database.ts` | Modify | types for the two tables + RPC |
| `_docs/plan/rbac-access-audit.md` | Modify | refresh to migration 194 |
| `_docs/context/permissions.md` | Create | rules for adding a catalog key; add a row to CLAUDE.md's Feature Reference |
| `CLAUDE.md` | Modify | one Core Conventions line: "role checks go through `can()`; new actions are added to the catalog + a seed migration" |

## Code Context

### `src/lib/tasks/permissions.ts` (current, the pattern to keep)
```ts
export const DEVELOPER_ASSIGNEE_STATUS_OPTIONS: TaskStatus[] = ["in_progress", "ready_for_qa"];
export function getTaskEditPermission(role, userId, task: { created_by; assignees }): TaskEditPermission {
  if (role === "admin" || role === "pm" || role === "super_admin") return { ...FULL_EDIT, canStartTimer: false };
  if (role !== "developer") return READ_ONLY;
  if (task.created_by === userId) return { ...FULL_EDIT, canStartTimer: isAssignee };
  if (isAssignee) return ASSIGNEE_STATUS_ONLY;
  return READ_ONLY;
}
```
Used server-side (PATCH enforcement) **and** client-side (disabling controls). The client needs the role's permissions too, so pass them down from the server component, and don't fetch them in a Client Component with `adminClient`.

### `src/lib/mcp/scopes.ts`
`ROLE_SCOPE_GRANTS: Record<Role, McpScope[]>` → replace with catalog keys `mcp.projects_read`, `mcp.tasks_manage`, … (`:` and `-` in scope names become `_`).

### `src/app/api/v2/settings/_gate.ts`
`settingsGate("admins")` returns 401/403/503(`MIGRATION_MISSING`). Reuse it; the 503 must mean "role_permissions table missing", so add that check alongside `viewer.migrated`.

### SQL sketch
```sql
create or replace function public.my_permission(p_action text)
returns text language sql stable security definer set search_path = public as $$
  select case when get_my_role() in ('admin','super_admin') then 'all'
    else coalesce((select scope from role_permissions where role = get_my_role() and action = p_action), 'none') end
$$;
```

### Real task statuses
`tasks.status` has had no CHECK since migration 042 (Zoho names allowed). The `params.statuses` choices for `tasks.set_status_as_assignee` come from the statuses the UI already offers. Verify the list in code; don't invent it.

## Implementation Steps

1. Refresh `_docs/plan/rbac-access-audit.md` to the current code (stop and show the user any cell that changed from the old audit).
2. Write `catalog.ts` with keys + defaults + `rlsCeiling` from the refreshed matrix; write the check script; make it pass.
3. Write migration 195 (tables, trigger, RLS, function, seed generated from the catalog defaults, so seed and catalog can't diverge). Validate on PGlite as tasks 504/505 did: apply, re-apply (idempotent), and test the function as each role.
4. Write `can.ts` with the fallback; extend the check script with the `allows()` truth table and the fallback-on-42P01/42883 cases.
5. Convert the task / ticket / MCP / sidebar modules and every caller; behaviour must be identical with the seeded defaults.
6. Build the settings API + UI.
7. Create a follow-up task doc listing the remaining hard-coded checks, grouped by area, plus the RLS-rewrite plan.
8. Docs: `_docs/context/permissions.md`, CLAUDE.md lines.

## Acceptance Criteria

| # | Check | Expected | When |
|---|---|---|---|
| A1 | `npx tsc --noEmit` | no new errors | pre-merge |
| A2 | `npx tsx _docs/task/508-configurable-role-permissions.check.ts` | all asserts pass (key format, uniqueness, seed ⊆ catalog, catalog defaults = seed, `allows()` table, fallback) | pre-merge |
| A3 | PGlite: apply 195 twice | second run no error; row count unchanged | pre-merge |
| A4 | PGlite: `set role` as developer, `select my_permission('tasks.delete')` | `own`; `'nonexistent.key'` → `none`; as admin → `all` | pre-merge |
| A5 | PGlite: developer `update role_permissions …` | rejected by RLS; admin succeeds and a `role_permissions_history` row appears | pre-merge |
| A6 | **No regression**: with the table seeded (and separately with the table absent), log in as pm / developer (creator, assignee) / marketing / hr and open a task + ticket | same controls enabled/disabled as before this change; assignee status menu = `in_progress`, `ready_for_qa` | pre-merge, browser |
| A7 | **No regression**: MCP `allowedScopesForRole` for each role | equals today's `ROLE_SCOPE_GRANTS` (asserted in the check script) | pre-merge |
| A8 | **No regression**: sidebar per role | same items as before (screenshot per role) | pre-merge, browser |
| A9 | Admin sets developer `tasks.delete` = `none` in Settings | developer's Delete action disappears; `DELETE` API returns 403 | post-apply, browser + curl |
| A10 | `PATCH` with an unknown key / scope not in `scopes` / bad param | 400 each; nothing written | pre-merge, curl |
| A11 | non-admin `PATCH /api/v2/settings/role-permissions` | 403 | pre-merge, curl |
| A12 | Migration not applied: open `/settings` as admin | `MIGRATION_MISSING` empty state; rest of the app works on defaults | pre-merge, browser |
| A13 | Locked rules: no catalog key exists for any locked rule | check script asserts a denylist of key prefixes (`users.`, `roles.`, `admin.`, `test_data.`) is absent | pre-merge |

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/508-configurable-role-permissions.check.ts
# PGlite migration test (same harness as task 504's 504-flowforge.sql-check.mjs)
node _docs/task/508-role-permissions.sql-check.mjs
pnpm build   # uses --webpack
```
Browser: log in as each role (test users) for A6, A8, A9 and A12.

## Coordination

- **429 (In Progress, programme-engine cutover):** rewrites `src/app/api/projects/[projectId]/programme/**`, which holds the programme `WRITE_ROLES` sets. **Don't touch those files; convert programme permissions only after 429 lands** (follow-up task).
- **501 / 504 (Testing):** both added role gates (archive: admin/pm/super_admin; Orders: pm regained access, delete stays super_admin). Seed the catalog defaults from their **final** behaviour; land after they're approved.
- **476 (Settings page, test data):** this task adds a section to `src/app/(hub)/settings/page.tsx` and reuses `_gate.ts`. Additive only.
- **460 (Planned, Cliq DMs):** touches task comment/status code paths; no shared files expected, but re-check `src/lib/tasks/permissions.ts` callers if 460 lands first.

## Open Decisions

- **D1 — RESOLVED 2026-12-02 (user): foundation first.** ~~BLOCKING: phase-1 scope.~~ Recommended: phase 1 = table + catalog + helpers + settings UI + converting the central modules (tasks, tickets, MCP, sidebar); RLS stays the ceiling, so settings can narrow but not widen. RLS rewrites and the other ~150 checks come in per-area follow-ups. Alternative: rewrite RLS in the same task (much larger and riskier).
- **D2 — RESOLVED 2026-12-02 (user): admin + super_admin.** ~~NON-BLOCKING: who can edit the grid.~~ Default: `admin` + `super_admin`. Alternative: `super_admin` only.
- **D3 — NON-BLOCKING: `client` column.** Default: include `client` in the grid but lock every client cell to its current value (client isolation is a locked rule), i.e. effectively hide it. Alternative: drop `client` from the table check entirely.
- **D4 — NON-BLOCKING: change notification.** Default: no notification; the history list is enough. Alternative: post to the admin Cliq channel on every change.

## Operator Steps

1. Apply migration `195_role_permissions.sql` in Supabase (written-not-applied; until then the app runs on the catalog defaults).
2. After applying: run A9 once in production with a test user, then reset the cell.
3. No env vars, no cron, no separate deployables (only the Next.js app imports `src/lib/permissions/*`; found via grep, since nothing outside `src/` imports `src/lib`).

## Compatibility Touchpoints

- `_docs/mcp-tools.md`: no new tool, but note that MCP scope grants now come from Settings.
- CLAUDE.md: new Core Conventions line + Feature Reference row for `_docs/context/permissions.md`.
- RBAC audit doc becomes the reference matrix that the seed is generated from.

## Baseline

- `npx tsc --noEmit`: 2 errors, both in stale `.next/types/validator.ts` (old `/stackshift-orders` routes); `src/` clean.
- `npx tsx _docs/task/488-mcp-authorize.check.ts`: PASS.
- 508 check script / PGlite check: did not exist (fail by construction).
- `pnpm build`: not run before the change (see Verification Run).

## Implementation Notes

### What Changed
- Migration 195: `role_permissions` + `role_permissions_history`, RLS (all read, admins write; history admin-read), `my_permission()`, stamp + log triggers, seed of 105 rows (21 actions × 5 roles) generated from the catalog defaults.
- Action catalog (21 keys): `tasks.edit`, `tasks.assignee_status`, `tickets.edit`, `tickets.assignee_status`, 9 × `mcp.*`, 8 × `nav.*`; narrow-only `validateCell()`; locked-rules list.
- `can()` / `allows()` / `mergePermissions()` (client-safe), `loadPermissions()` (server, per-request cache, falls back to defaults on any read error), `PermissionsProvider` / `usePermissions(role)` loaded in the `(hub)` layout (user's role + `pm` for Test Users).
- Converted: `getTaskEditPermission`, `getTicketEditPermission` (optional 4th `perms` arg; omitted = defaults), `allowedScopesForRole` / `grantableScopes`, the v2 sidebar's role-gated links. All 8 API callers pass `await loadPermissions(role)`, all 13 client components pass `usePermissions(currentUserRole)`, the OAuth consent page/action pass loaded permissions.
- MCP `runScopedTool()` re-checks the role's current scopes on every call.
- Settings › Role permissions (admins): grid per area (`<details>`), selects limited to valid scopes, status checkboxes for list-type actions, per-row reset, per-cell saving spinner, inline row errors, toast on save, locked-rules list, last 50 changes. `PATCH /api/v2/settings/role-permissions`.
- Docs: `_docs/context/permissions.md`, CLAUDE.md (convention + feature-reference row), `_docs/central-hub-mcp-tools.md`, stale banner on the RBAC audit, follow-up task 509.

### Files Changed
- `supabase/migrations/195_role_permissions.sql` - new (written, not applied)
- `src/lib/permissions/{catalog,can,load}.ts`, `src/components/permissions-provider.tsx` - new
- `src/lib/tasks/permissions.ts`, `src/lib/tickets/permissions.ts` - read permissions
- `src/lib/mcp/scopes.ts`, `src/lib/mcp/authorize-rules.ts`, `src/lib/mcp/run-tool.ts`, `src/app/oauth/authorize/{page.tsx,actions.ts}` - MCP grants from permissions
- `src/app/(hub)/layout.tsx`, `src/app/(hub)/_components/v2-hub-sidebar.tsx` - provider + `nav.*`
- 13 client components under `src/app/(hub)/projects/**` and `projects-old/**` - `usePermissions()`
- 8 API routes under `src/app/api/v2/{tasks,tickets,projects/[projectId]/tickets}/**` - `loadPermissions()`
- `src/app/api/v2/settings/role-permissions/route.ts`, `src/app/(hub)/settings/{page.tsx,_role-permissions.tsx}` - Settings grid
- `src/types/database.ts` - two tables + `my_permission` RPC
- `_docs/task/508-configurable-role-permissions.check.ts`, `_docs/task/508-role-permissions.sql-check.mjs` - checks
- `_docs/context/permissions.md`, `CLAUDE.md`, `_docs/central-hub-mcp-tools.md`, `_docs/plan/rbac-access-audit.md`, `_docs/task/509-role-permissions-phase-2.md`, `TASKS.md` - docs

### Deviations From Plan
1. **Audit refresh deferred to task 509.** A full refresh (≈150 files, 353 policies) is phase-2 sized. Phase 1's 21 keys take their defaults straight from the code they replace, and the check script asserts defaults == the pre-508 rules (copied verbatim) for every role × creator × assignee, so nothing depends on the stale audit. The audit got a "stale" banner.
2. **Keys differ from the plan's examples:** `tasks.edit` (own = creator) + `tasks.assignee_status` (own = assignee, with statuses; also grants add-subtask) replace `tasks.edit_all_fields` / `change_status_any` / `add_subtask`, which never vary independently in the current code. There is no `tasks.delete` key (task delete is a separate route, not converted), so **A9 uses developer `tasks.edit` → `none`** instead.
3. **`rlsCeiling` replaced by a narrow-only rule:** in phase 1 each role's default is its ceiling (`validateCell`), enforced by the PATCH route and by the grid only offering valid choices. Simpler and also covers non-RLS checks.
4. **Missing row:** app side → catalog default (= ceiling, can't widen; keeps a new key working while its seed is unapplied); `my_permission()` → `none` as planned. Documented in `_docs/context/permissions.md`.
5. **No GET route:** the Settings page (server component) reads the grid and history directly with the session client.
6. **`client` not in the grid** (D3 default). Still stored and enforced; PATCH rejects it.
7. **Profile-less / unknown role → `none` for every key.** Before, a user with no `profiles` row saw Customers, Desk, HR, Drive and Time Logs links (the old checks were "not developer / not client"); now they don't. Every signup gets a profile via `handle_new_user()`, so this should only affect broken accounts.
8. **Added: MCP re-check per tool call** (`runScopedTool`): otherwise narrowing an `mcp.*` key would only affect new connections. Costs one `profiles` + one `role_permissions` read per tool call.
9. `updated_by` / `updated_at` are stamped by a trigger (not the app); history `new_scope` is nullable (deletes).
10. `usePermissions(role)` takes the role, and the layout also loads `pm` for Test Users, because client components receive the *effective* role (`pm` on test projects).
11. MCP doc is `_docs/central-hub-mcp-tools.md` (CLAUDE.md's `_docs/mcp-tools.md` path doesn't exist).

### Verification Run
- `npx tsc --noEmit` - PASS for `src/` (baseline: 2 stale `.next` errors → now: 1 `.next` error from the pre-existing issue below; 0 in `src/`)
- `npx tsx _docs/task/508-configurable-role-permissions.check.ts` - PASS (A2, A7, A10 logic, A13; no-regression for task/ticket tiers, MCP grants, sidebar defaults) (baseline: missing → now: pass, 21 actions, 105 seed rows)
- `node _docs/task/508-role-permissions.sql-check.mjs` on PGlite 0.2.17 - PASS (A3 idempotent, A4, A5, CHECKs, rollback)
- `npx tsx _docs/task/488-mcp-authorize.check.ts` - PASS (baseline PASS → PASS; MCP consent unchanged with defaults)
- `npx eslint` on changed areas - PASS (0 errors; 4 pre-existing warnings in untouched files)
- `pnpm build` - FAIL, pre-existing: its `type-check` step stops on the stale `.next` validator (old `/stackshift-orders` routes). `npx next build --webpack` - compiled successfully, then FAIL at Next's page type check: `src/app/(hub)/dashboard/users/page.tsx` exports `ROLE_OPTIONS`, which isn't a valid Page export. That file isn't touched by this task.
- A6, A8, A9, A11, A12 (browser/curl as each role) - SKIPPED: no dev server running and no per-role test sessions in this session. They belong to the test stage.

### Attempts That Failed
- First pass of the bulk call-site edit (hook inserted after each component's parameter list) hit an IndexError on `_task-row.tsx`; switched to inserting `usePermissions()` right before the first top-level call, with two components (`_ticket-list-view.tsx`, `projects-old/_board-view.tsx`) placed by hand after their `}) {` line. All 16 call sites verified with grep, plus tsc + eslint (hooks rules).
- `pnpm build` (see above) — not retried; the blocker is outside this task.

### Operator Steps
- Apply `supabase/migrations/195_role_permissions.sql` (written, not applied). Until then everyone runs on the catalog defaults and Settings shows a "not applied" notice.
- Deploy: only the Next.js app (Vercel). Changed shared modules (`src/lib/permissions/*`, `src/lib/tasks/permissions.ts`, `src/lib/tickets/permissions.ts`, `src/lib/mcp/*`) are imported only from `src/` (grep: nothing outside `src/` imports them).
- No env vars, cron or config.
- After applying 195: as admin, set developer "Edit task details" → None, confirm a developer creator loses edit and the task PATCH returns 403, then reset the row (A9).
- Separately (not this task): fix the `ROLE_OPTIONS` export in `src/app/(hub)/dashboard/users/page.tsx` so `next build` passes.
