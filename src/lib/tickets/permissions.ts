import { allows, can, defaultPermissions, statusesOf, type Permissions } from "@/lib/permissions/can";

// Task 234 — mirrors src/lib/tasks/permissions.ts's shape, but is deliberately a separate
// function, not a shared/generalized one: ticket `status` is a plain string column (not the
// TaskStatus union), and per this task's own planning, "assignee" is a strictly lower tier than
// "creator" for tickets (unlike tasks, where an assignee-only developer also gets status-change
// rights) — the ask was "assignee → timer only" and "creator → edit title/description/etc.".
//
// Task 364 renamed "Issue" to "Ticket" everywhere at the application layer — this module still
// operates on the `issues` DB table (unchanged, see task 364's Out of Scope), just under
// `src/lib/tickets/` now instead of `src/lib/issues/`.
// Task 508 — the assignee status list moved to the permission catalog (`tickets.assignee_status`).

export type TicketEditPermission = {
  canEditDetails: boolean;
  canChangeStatus: boolean;
  allowedStatusValues: readonly string[] | "all";
  // Independent of the edit tier — an assignee gets this regardless of whether they're also the
  // creator; PM/Admin/super_admin get `false` since /api/v2/timer/start already 403s any
  // non-developer role, so the client should never show a button that would fail.
  canStartTimer: boolean;
  // Task 509e — delete and assign are their own keys now (they used to ride on canEditDetails). Independent of the edit tier,
  // so an admin can narrow one without the others.
  canDelete: boolean;
  canAssign: boolean;
};

const FULL_EDIT_BASE = { canEditDetails: true, canChangeStatus: true, allowedStatusValues: "all" as const };
const READ_ONLY: TicketEditPermission = {
  canEditDetails: false,
  canChangeStatus: false,
  allowedStatusValues: [],
  canStartTimer: false,
  canDelete: false,
  canAssign: false,
};

/**
 * Normalize a ticket row's assignees to an id array — reads the multi-assignee `assignees`
 * column (migration 132), falling back to the legacy scalar `assignee_id` for rows not yet
 * backfilled / read before that migration is applied. The one place the array/scalar bridge
 * lives; every consumer (permissions, timer eligibility, filter, list picker) goes through it.
 */
export function ticketAssigneeIds(ticket: {
  assignees?: string[] | null;
  assignee_id?: string | null;
}): string[] {
  if (ticket.assignees && ticket.assignees.length > 0) return ticket.assignees;
  return ticket.assignee_id ? [ticket.assignee_id] : [];
}

/**
 * Single source of truth for ticket edit rights — used both server-side (API route enforcement)
 * and client-side (disabling/hiding controls). Keep in sync with the `issues_developer_update`
 * RLS policy (migration 132), which only enforces row visibility; this is what enforces which
 * fields/values are actually allowed.
 *
 * Task 508 — tiers come from `tickets.edit` (own = creator) and `tickets.assignee_status`
 * (own = assignee). Server routes pass loadPermissions(role); Client Components pass
 * usePermissions(). Omitted → catalog defaults.
 */
export function getTicketEditPermission(
  role: string | null | undefined,
  userId: string,
  ticket: { created_by: string | null; assignees?: string[] | null; assignee_id?: string | null },
  perms: Permissions = defaultPermissions(role)
): TicketEditPermission {
  const isAssignee = ticketAssigneeIds(ticket).includes(userId);
  // /api/v2/timer/start 403s every non-developer role — not configurable (a locked rule).
  const canStartTimer = role === "developer" && isAssignee;

  const own = { own: ticket.created_by === userId };
  const keyed = { canDelete: allows(can(perms, "tickets.delete"), own), canAssign: allows(can(perms, "tickets.assign"), own) };

  if (allows(can(perms, "tickets.edit"), own)) {
    return { ...FULL_EDIT_BASE, canStartTimer, ...keyed };
  }
  if (allows(can(perms, "tickets.assignee_status"), { own: isAssignee })) {
    const statuses = statusesOf(perms, "tickets.assignee_status");
    return { canEditDetails: false, canChangeStatus: statuses.length > 0, allowedStatusValues: statuses, canStartTimer, ...keyed };
  }
  return { ...READ_ONLY, canStartTimer, ...keyed };
}
