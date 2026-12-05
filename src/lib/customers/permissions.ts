import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { asTestRole } from "@/lib/test-data";
import type { PermissionKey } from "@/lib/permissions/catalog";

// Task 509b — one-line role gate for the customer routes: `role` is the effective role the route already
// resolved (after asTestRole() where the target is test data).
export async function roleCan(role: string | null | undefined, key: PermissionKey): Promise<boolean> {
  return hasPermission(await loadPermissions(role), key);
}

// Task 562 — the asset and folder write gate. Test Users act as pm on a test customer (task 476), matching RLS
// (migration 205 gives them full access to a test customer's files). `canSeeAsset` is unchanged: who may see a
// restricted asset stays per-asset, on the viewer's own role.
export async function canManageAssets(role: string | null | undefined, userId: string, customerId: string): Promise<boolean> {
  const actor = role ? await asTestRole({ role }, userId, { customerId }) : null;
  return roleCan(actor?.role ?? role, "customers.manage_assets");
}
