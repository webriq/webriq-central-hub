# Test Report — 508: Configurable role permissions (browser/curl checks)

**Date:** 2026-12-03
**Task doc:** `_docs/task/508-configurable-role-permissions.md`
**Scope:** only the checks the implement stage left pending: A6, A8, A9, A11, A12. A1–A5, A7, A10 and A13 passed at implementation (see the task doc's Verification Run).
**Result:** PASS for everything testable here. A6, A8, A9, A11 and A12 PASS. Gaps: marketing and hr were SKIPPED (no users with those roles), and pm wasn't re-run with the table seeded (see Run 2).

## Environment
- Local `pnpm dev` already running at http://localhost:3000, against the `.env` Supabase project (`tgjpkyiywktjktbsxcyr`).
- **Migration 195 not applied**: `GET /rest/v1/role_permissions` → `PGRST205 Could not find the table 'public.role_permissions'`. Everything ran on the catalog defaults.
- Chrome via Claude in Chrome. Signed in as super_admin (Danessa, Test User). Per-role sessions were minted with the user's approval: the admin API `generateLink({type:"magiclink"})` plus `verifyOtp({token_hash})`, with the session written into the `sb-tgjpkyiywktjktbsxcyr-auth-token` cookie. Accounts used:
  - developer: Brandon Dwite Cobacha (`4b367932-bb6b-4945-88ac-c374e936a209`)
  - pm: Niña Anjerrie Baraquil (`ad568cfb-8183-4255-aa56-c8f1b060572e`)
- Afterwards the admin cookie was restored and confirmed, and the minted token files were deleted. Role sessions did only reads, plus one PATCH per role, which was refused (403) and had no table to write to.

## Baseline (expected = pre-508 code at `HEAD`)
- `git show HEAD:src/lib/tasks/permissions.ts` / `src/lib/tickets/permissions.ts` — admin/pm/super_admin: full edit. developer: full edit as creator; as assignee, status only (`in_progress`, `ready_for_qa`) plus subtasks; otherwise read-only.
- `git diff HEAD -- v2-hub-sidebar.tsx`: the old sidebar gates, which the new `nav.*` keys must reproduce:
  - Customers: `!isDev || isTestUser`
  - Desk: `!isDev`
  - Orders, Orchestration, Quick Links: admin/pm
  - HR, Drive: `role !== client`
  - Time Logs: not client and not marketing

## Results

| # | Role / case | Page | Observed | Expected | Result |
|---|---|---|---|---|---|
| A6 | developer, creator | legacy task `D45CA759-PROJ-01/tasks/D45CA75901-T0006` | status select with all 8 statuses, priority/phase/dates editable, **Delete task** shown | full edit | PASS |
| A6 | developer, assignee only | legacy task `F250DE4B-PROJ-02/tasks/F250DE4B02-T0020` | status `{ready_for_qa, in_progress}`, priority + phase disabled, 6/7 fields disabled (comment box open), no Delete | assignee tier | PASS |
| A6 | developer, assignee only | v2 task `/projects/stackshift-i/D45CA759-PROJ-01/tasks/D45CA75901-T0004` | status `{closed (current), in_progress, ready_for_qa}`, priority + phase disabled, 6/7 disabled, no Delete | assignee tier | PASS |
| A6 | developer, neither | v2 task `/projects/flowforge/EBCF8330-PROJ-16/tasks/EBCF833016-T0001` | status `[disabled]{in_progress}`, all selects disabled, 6/7 disabled | read-only | PASS |
| A6 | developer, assignee | legacy ticket `F250DE4B-PROJ-02/tickets/F250DE4B02-TKT0001` | status `{closed (current), in_progress, ready_for_qa}`, severity disabled, 3/4 disabled | ticket assignee tier | PASS |
| A6 | developer, not assignee | v2 ticket `/projects/stackshift-i/C74DEA31-PROJ-02/tickets/C74DEA3102-TKT0004` | status `[disabled]{closed}`, severity disabled, 3/4 disabled | read-only | PASS |
| A6 | pm | v2 task `D45CA75901-T0004` | all 8 statuses, 0/9 disabled, Delete task shown | full edit | PASS |
| A6 | pm | v2 ticket `C74DEA3102-TKT0004` | all 8 statuses, severity enabled, 0/5 disabled | full edit | PASS |
| A6 | marketing, hr | — | no profiles with these roles in this project | — | SKIPPED |
| A6 | developer + pm, **table seeded** | — | see Run 2 | — | developer PASS; pm not re-run |
| A8 | developer | sidebar | Dashboard, Projects, HR, Announcements, Wiki, Drive, Time Logs | no Customers/Desk/Orders/Orchestration/Quick Links | PASS |
| A8 | pm | sidebar | Dashboard, Customers, Projects (+tabs), Desk, Orders, Orchestration, HR, Announcements, Wiki, Drive, Tasks, Tickets, Time Logs | all of these | PASS |
| A8 | super_admin | sidebar | Dashboard, Customers, Orders, Orchestration, Announcements, Wiki, Drive, Settings, Tasks, Tickets, Time Logs (+ Projects/Desk/HR groups) | full | PASS |
| A8 | marketing, hr | — | no users | — | SKIPPED |
| A9 | developer `tasks.edit` → None | — | see Run 2 | — | PASS |
| A11 | developer `PATCH /api/v2/settings/role-permissions` `{"role":"developer","key":"tasks.edit","scope":"none"}` | — | `403 {"error":"Forbidden"}` | 403 | PASS |
| A11 | pm, same request | — | `403 {"error":"Forbidden"}` | 403 | PASS |
| A12 | super_admin, `/settings` | Role permissions section | alert "Migration 195 (role_permissions, task 508) is not applied yet. Everyone keeps the default permissions until it is." Grid shows defaults; all 37 selects/buttons disabled and the 4 status checkboxes disabled through `<fieldset disabled>` (`:disabled` = true) | not-applied state, app on defaults | PASS |
| A12 | super_admin, rest of app | `/dashboard`, `/projects`, `/dashboard/tasks`, `/customers`, `/orders`, `/hr`, `/drive`, `/dashboard/timelogs`, `/wiki` | all 200 | works on defaults | PASS |

Note on A12: the task doc says "`MIGRATION_MISSING` empty state". The implementation shows a warning alert above a read-only grid of the defaults instead, which the implement notes describe as intended ("Settings shows a 'not applied' notice"). Accepted as meeting the intent.

## Not defects (observed while testing)
- `/projects/v2/<uuid>/…` returns 404. The resolver looks projects up by **display** `project_id` (`getProjectShell(... .eq("project_id", …))`), so `/projects/v2/D45CA759-PROJ-01/tasks/<display_id>` works. This matches CLAUDE.md, so it isn't a regression.
- The first creator sample (`46305B0C01-T0004`) was on the test project "ABC Test Company Website", which a non-Test-User developer correctly can't see.
- `/dashboard/tickets` 404: I guessed that URL; it isn't a real route.

## Run 2 — after migration 195 was applied (2026-12-03, same day)

Pre-check: `role_permissions` has **105 rows**. developer `tasks.edit` = `own`, `tasks.assignee_status` = `own` with `{"statuses":["in_progress","ready_for_qa"]}`. `role_permissions_history` is empty. Task `D45CA75901-T0006` (`18188696-…`): title "MLS MCP Server + AI Chatbot", status `in_progress`, `updated_at` 2026-11-13T01:27:31Z.

### A9 — PASS
1. As super_admin in `/settings`, set Tasks › "Edit task details and set any status" › Developer from `own` to **None**. The toast read "Edit task details and set any status: Developer updated", and the not-applied notice was gone. DB: the row's scope is `none`, `updated_by` = the admin, and a history row `own → none` was written.
2. As developer (Brandon), ran `PATCH /api/v2/tasks/18188696-a05a-4d54-ac86-d6e0e5412411` with `{"title":"MLS MCP Server + AI Chatbot"}` (its current value, so a no-op if wrongly allowed). Result: **`403 {"error":"Not permitted to edit: title"}`**.
3. As developer, on `/projects/stackshift-i/D45CA759-PROJ-01/tasks/D45CA75901-T0006`: status `{in_progress, ready_for_qa}`, 6/7 fields disabled, **no Delete task**. Before the change it had 8 statuses, 0/9 disabled and Delete shown. Brandon is also an assignee of T0006, so he correctly falls to the assignee tier rather than read-only.
4. As super_admin, clicked the row's **Reset**. The toast read "reset to default". DB: scope is `own` again, and a history row `none → own` was written. The task is unchanged (`updated_at` still 2026-11-13).

### A6 / A8 with the table seeded — developer PASS
| Case | Page | Observed | Same as unapplied run |
|---|---|---|---|
| creator (+assignee) | v2 `D45CA75901-T0006` | all 8 statuses, 0/9 disabled, Delete shown | yes (full edit) |
| assignee only | v2 `D45CA75901-T0004` | `{closed, in_progress, ready_for_qa}`, 6/7 disabled, no Delete | yes |
| neither | v2 `EBCF833016-T0001` | `[disabled]{in_progress}`, 6/7 disabled | yes |
| ticket assignee | legacy `F250DE4B02-TKT0001` | `{closed, in_progress, ready_for_qa}`, severity disabled, 3/4 | yes |
| ticket not assignee | v2 `C74DEA3102-TKT0004` | `[disabled]{closed}`, 3/4 | yes |
| sidebar | — | Dashboard, Projects, HR, Announcements, Wiki, Drive, Time Logs | yes |

**pm, seeded: not re-run.** Claude Code's permission check refused a second magic-link sign-in as the pm account in this run. The pm seed rows equal the defaults (asserted by the check script), and pm passed in the unapplied run.

## Skipped
- marketing and hr for A6/A8: no profiles with those roles in `tgjpkyiywktjktbsxcyr`. The defaults for those roles are asserted by the check script (A2/A7), which is logic-only (weak evidence for UI).
