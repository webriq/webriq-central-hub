import type { Database } from "@/types/database";
import { allows, can, defaultPermissions, statusesOf, type Permissions } from "@/lib/permissions/can";

type TaskStatus = Database["public"]["Tables"]["tasks"]["Row"]["status"];

export type TaskEditPermission = {
  canEditDetails: boolean;
  canChangeStatus: boolean;
  allowedStatusValues: TaskStatus[] | "all";
  // Independent of the edit tier — an assignee gets this regardless of whether they're also the
  // creator; PM/Admin/super_admin get `false` since /api/v2/timer/start already 403s any
  // non-developer role, so the client should never show a button that would fail. Mirrors
  // getTicketEditPermission's `canStartTimer` (src/lib/tickets/permissions.ts).
  canStartTimer: boolean;
  // Task 469 — assignees may break a task into subtasks even though its details are read-only to them.
  canAddSubtask: boolean;
  // Task 509d — delete / move / assign are their own keys now (they used to ride on canEditDetails). Independent of the
  // edit tier, so an admin can narrow one without the others.
  canDelete: boolean;
  canMove: boolean;
  canAssign: boolean;
};

const FULL_EDIT: TaskEditPermission = {
  canEditDetails: true,
  canChangeStatus: true,
  allowedStatusValues: "all",
  canStartTimer: false,
  canAddSubtask: true,
  canDelete: false,
  canMove: false,
  canAssign: false,
};

const READ_ONLY: TaskEditPermission = {
  canEditDetails: false,
  canChangeStatus: false,
  allowedStatusValues: [],
  canStartTimer: false,
  canAddSubtask: false,
  canDelete: false,
  canMove: false,
  canAssign: false,
};

/**
 * Single source of truth for task edit rights — used both server-side (API route
 * enforcement) and client-side (disabling/hiding controls). Keep in sync with the
 * `tasks_developer_update` RLS policy (migration 092), which only enforces row visibility;
 * this is what enforces which fields/values are actually allowed.
 *
 * Task 508 — the tiers come from the role's configurable permissions (`tasks.edit`, own = creator;
 * `tasks.assignee_status`, own = assignee, with its allowed statuses). Server routes pass
 * loadPermissions(role); Client Components pass usePermissions(). Omitted → catalog defaults.
 */
export function getTaskEditPermission(
  role: string | null | undefined,
  userId: string,
  task: { created_by: string | null; assignees: string[] | null },
  perms: Permissions = defaultPermissions(role)
): TaskEditPermission {
  const isAssignee = task.assignees?.includes(userId) ?? false;
  // /api/v2/timer/start 403s every non-developer role — not configurable (a locked rule).
  const canStartTimer = role === "developer" && isAssignee;

  const own = { own: task.created_by === userId };
  const keyed = {
    canDelete: allows(can(perms, "tasks.delete"), own),
    canMove: allows(can(perms, "tasks.move"), own),
    canAssign: allows(can(perms, "tasks.assign"), own),
  };

  if (allows(can(perms, "tasks.edit"), own)) {
    return { ...FULL_EDIT, canStartTimer, ...keyed };
  }
  if (allows(can(perms, "tasks.assignee_status"), { own: isAssignee })) {
    const statuses = statusesOf(perms, "tasks.assignee_status") as TaskStatus[];
    return { canEditDetails: false, canChangeStatus: statuses.length > 0, allowedStatusValues: statuses, canStartTimer, canAddSubtask: true, ...keyed };
  }
  return { ...READ_ONLY, canStartTimer, ...keyed };
}
