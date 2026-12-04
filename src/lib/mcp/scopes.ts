import type { ProfileRow } from "@/types/database";
import { can, defaultPermissions, type Permissions } from "@/lib/permissions/can";
import type { PermissionKey } from "@/lib/permissions/catalog";

export const MCP_SCOPES = [
  "projects:read",
  "tasks:read",
  "tasks:manage",
  "tasks:delete",
  "classifications:read",
  "classifications:write",
  "tickets:read",
  "filed-tickets:read",
  "orchestration:run",
] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_SCOPE_DESCRIPTIONS: Record<McpScope, string> = {
  "projects:read": "View your projects and their status",
  "tasks:read": "View open tasks on your projects",
  "tasks:manage": "View all tasks, create new ones, and update or assign existing ones",
  "tasks:delete": "Permanently delete tasks",
  "classifications:read": "View the AI pipeline classification queue",
  "classifications:write": "Update classification records in the AI pipeline queue",
  "tickets:read": "View client support tickets (Desk Inbox)",
  "filed-tickets:read": "View filed, assignable tickets on your projects",
  "orchestration:run": "Run the automation pipeline (classify, enumerate sub-tasks, execute in Sanity) on a task",
};

// Task 508 — per-role grants are configurable permissions `mcp.<scope>` (src/lib/permissions/catalog.ts).
// Defaults keep task 182's grants: admin / super_admin / pm get every scope; developer only
// projects:read + tasks:read (confirmed with user then); hr / marketing / client get nothing.
export function mcpKey(scope: McpScope): PermissionKey {
  return `mcp.${scope.replace(/[:-]/g, "_")}` as PermissionKey;
}

export function allowedScopesForRole(role: ProfileRow["role"], perms: Permissions = defaultPermissions(role)): McpScope[] {
  return MCP_SCOPES.filter((scope) => can(perms, mcpKey(scope)) === "all");
}
