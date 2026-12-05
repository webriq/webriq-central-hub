import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import type { PermissionKey } from "@/lib/permissions/catalog";

// Task 509b — one-line role gate for the customer routes: `role` is the effective role the route already
// resolved (after asTestRole() where the target is test data).
export async function roleCan(role: string | null | undefined, key: PermissionKey): Promise<boolean> {
  return hasPermission(await loadPermissions(role), key);
}
