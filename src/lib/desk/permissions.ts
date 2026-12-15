import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import type { PermissionKey } from "@/lib/permissions/catalog";

// Task 509c — one-line role gate for the Desk routes and pages. `role` is the profile role the caller already
// resolved. No asTestRole(): the Desk inbox has no test-data rows (a known gap, see _docs/context/permissions.md).
export async function deskCan(role: string | null | undefined, key: PermissionKey): Promise<boolean> {
  return hasPermission(await loadPermissions(role), key);
}

/** What a role may do on a Desk ticket, as plain booleans a Server Component can hand to Client Components. */
export type DeskAbilities = { reply: boolean; setStatus: boolean; addNote: boolean; deleteRestore: boolean; suggestReply: boolean };

export async function loadDeskAbilities(role: string | null | undefined): Promise<DeskAbilities> {
  const perms = await loadPermissions(role);
  return {
    reply: hasPermission(perms, "desk.reply"),
    setStatus: hasPermission(perms, "desk.set_status"),
    addNote: hasPermission(perms, "desk.add_note"),
    deleteRestore: hasPermission(perms, "desk.delete_restore"),
    // Task 629 — Suggest reply needs its own key AND desk.reply (a role that cannot reply has nothing to draft for)
    suggestReply: hasPermission(perms, "desk.suggest_reply") && hasPermission(perms, "desk.reply"),
  };
}
