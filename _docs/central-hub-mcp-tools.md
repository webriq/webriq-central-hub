# Remote MCP Tools Reference

Live inventory of every tool exposed by the public Remote MCP server at `src/app/api/mcp/route.ts` (`/api/mcp`), used by external MCP clients (Claude Desktop, ChatGPT, etc.) connecting via OAuth 2.1/PKCE.

**Maintenance rule:** any new `server.registerTool(...)` call added to `src/app/api/mcp/route.ts` must add a row to the table below in the same change. See `CLAUDE.md` → Key Conventions for the enforced version of this rule.

Scope catalog (`MCP_SCOPES`, `MCP_SCOPE_DESCRIPTIONS`) lives in `src/lib/mcp/scopes.ts`. Which scopes a role may use is a configurable permission since task 508: `mcp.<scope>` keys (e.g. `tasks:manage` → `mcp.tasks_manage`) in `src/lib/permissions/catalog.ts`, edited by admins in Settings › Role permissions (`role_permissions`, migration 196; defaults = the grants below). The OAuth consent screen (`src/app/oauth/authorize/page.tsx`) only offers the intersection of what the connecting client requests and what the user's role currently allows, and `runScopedTool()` re-checks the role's current permissions on every call, so narrowing a scope in Settings also applies to existing connections.

## Tools

| Tool | Required Scope | Role Access | Description |
|---|---|---|---|
| `get_project_status` | `projects:read` | admin, super_admin, pm, developer | Look up a customer and their project(s) by `customer_id` |
| `list_open_tasks` | `tasks:read` | admin, super_admin, pm, developer | List open (not completed) tasks for a project by `project_id` |
| `list_tasks` | `tasks:manage` | admin, super_admin, pm | List hub tasks across all projects, with status/priority filters |
| `create_task` | `tasks:manage` | admin, super_admin, pm | Create a new task in a project. Optional phase: `phase_id` (preferred) or `milestone_id` (old name, still accepted; `phase_id` wins if both are sent). The result carries both `phase_id` and `milestone_id` (task 430) |
| `update_task` | `tasks:manage` | admin, super_admin, pm | Update task title/description/priority/labels/due date/phase (not status). The phase is `phase_id` (preferred) or `milestone_id` (old name, still accepted; `phase_id` wins if both are sent); the result carries both names (task 430). The due date goes through `set_due_date()` (task 512): optional `date_change_reason` (`scope_change` / `client_delay` / `internal`) and `date_change_note` are logged with the change in `deadline_changes`; once the Hub enforces reasons (task 514), moving a baselined task's date later or clearing it without a reason returns the tool error `date_change_required`. Until then it is saved and logged with no reason (unexplained, never excused). The response adds `committed_date` when a due date was sent |
| `update_task_status` | `tasks:manage` | admin, super_admin, pm | Update a task's status. Leaving `for_client_approval` goes through `set_status_with_acceptance()` (task 523): optional `acceptance_outcome` (`accepted`, `accepted_minor`, `major_correction`, `new_request`), `acceptance_return_reason` (required with `major_correction`: `not_as_instructed`, `client_changed`, `new_scope`) and `acceptance_note`. Once the Hub enforces it (`ACCEPTANCE_OUTCOME_REQUIRED`, off today) a missing outcome is the error `acceptance_required`; until then the exit is saved and listed as a missing outcome for the project PM |
| `assign_task` | `tasks:manage` | admin, super_admin, pm | Set or replace a task's assignees |
| `list_assignable_users` | `tasks:manage` | admin, super_admin, pm | List hub users to resolve names → user IDs before assigning |
| `delete_task` | `tasks:delete` | admin, super_admin, pm | Permanently delete a task — irreversible, requires `confirm: true` |
| `list_classifications` | `classifications:read` | admin, super_admin, pm | List AI pipeline classification records |
| `update_classification_status` | `classifications:write` | admin, super_admin, pm | Update a classification record's pipeline status |
| `list_tickets` | `tickets:read` | admin, super_admin, pm | List client support tickets (Desk Inbox threads; soft-deleted threads are never listed — task 489) |
| `run_orchestration` | `orchestration:run` | admin, super_admin, pm | Run the automation pipeline on a task (classify → sub-tasks → lane routing → Sanity execution) |

**Work-breakdown rename (task 430):** `milestone_id`/`tasklist_id` become `phase_id`/`deliverable_id`. The MCP tools take no `tasklist_id`; for `create_task`/`update_task` both phase names are accepted as inputs and returned in results. The old names stay supported for at least one release after the database columns are renamed. Scopes are unchanged. The same aliases apply to ops-chat's `create_task`/`update_task` and the v2 task routes.

`developer` gets only `projects:read`/`tasks:read` (`get_project_status`/`list_open_tasks`) — no write/manage scopes are granted to `developer` via MCP. `hr`, `marketing`, and `client` are granted no scopes and cannot use any tool on this server.
