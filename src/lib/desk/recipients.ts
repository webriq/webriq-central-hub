// Task 649 — the recipient roles every Desk settings section offers (Ticket check, Desk reminder, Desk triage digest, Mood alerts): Escalation's five roles plus
// All admins, and who each one means for ONE ticket. Pure: no I/O. The loaders are in recipients-server.ts. Escalation itself (plan.ts) is untouched: its
// resolveRecipients() does the five shared roles, this file adds admins and the Desk-ticket rules around it. Run by _docs/task/649-recipients.check.ts.
//
// A ticket here is either a project ticket (`tickets`: has a project and assignees) or a Desk ticket (`inbox`: no project, no assignee column).
//  - assignees: a project ticket's assignees; a Desk ticket's distinct staff authors of its thread (Escalation's convention, loadThreadStaff).
//  - assigned_pm: a project ticket's project PM members; a Desk ticket's customer PMs (PMs on the customer's projects), else the PM fallback setting.
//  - project_owner_pm: a project ticket's is_owner members; a Desk ticket's owners of the customer's projects (Desk only: Escalation still reaches nobody).
//  - all_pm / all_developers / admins: everyone in the group. Named people: always.
// The fallback never applies to an item that is not a ticket or has no customer (spam, newsletters), and never to a project ticket (it has its own PMs).
import {
  DEFAULT_TICKET_PM_FALLBACK, RECIPIENT_ROLES, resolveRecipients,
  type Directory as PlanDirectory, type RecipientRole, type Rule, type TicketPmFallback,
} from "@/lib/escalation/plan";

export const DESK_RECIPIENT_ROLES = [...RECIPIENT_ROLES, "admins"] as const;
export type DeskRecipientRole = (typeof DESK_RECIPIENT_ROLES)[number];

/** Ticket check saved `project_pm` before task 649. It is the same audience as `assigned_pm` on a project ticket (with no fallback), so it is read as that. */
export const LEGACY_ROLE_ALIASES: Readonly<Record<string, DeskRecipientRole>> = { project_pm: "assigned_pm" };
export const ACCEPTED_ROLES: readonly string[] = [...DESK_RECIPIENT_ROLES, ...Object.keys(LEGACY_ROLE_ALIASES)];

export const DESK_ROLE_LABEL: Record<DeskRecipientRole, string> = {
  assignees: "Assignees", assigned_pm: "Assigned PMs", project_owner_pm: "Project owner PM", all_pm: "All PMs", all_developers: "All developers", admins: "All admins",
};

/** Roles that mean "the people this ticket is about": they get only their own tickets. The others (and named people) get every ticket. */
export const TICKET_SCOPED_ROLES: readonly DeskRecipientRole[] = ["assignees", "assigned_pm", "project_owner_pm"];
export const isTicketScoped = (role: DeskRecipientRole): boolean => TICKET_SCOPED_ROLES.includes(role);

export const isAcceptedRole = (x: unknown): boolean => typeof x === "string" && ACCEPTED_ROLES.includes(x);

/** Raw saved or posted roles → valid roles: aliases mapped, unknown dropped, duplicates removed, order kept. */
export function normalizeRoles(raw: readonly unknown[]): DeskRecipientRole[] {
  const out: DeskRecipientRole[] = [];
  for (const r of raw) {
    const role = typeof r === "string" ? (LEGACY_ROLE_ALIASES[r] ?? r) : null;
    if (role && (DESK_RECIPIENT_ROLES as readonly string[]).includes(role) && !out.includes(role as DeskRecipientRole)) out.push(role as DeskRecipientRole);
  }
  return out;
}

export const NO_PM_FALLBACK: TicketPmFallback = { mode: "none", profileIds: [] };

export type DeskDirectory = {
  pmIds: Iterable<string>;
  adminIds: Iterable<string>;
  developerIds?: Iterable<string>;
  /** project id → PMs who are members of it. */
  projectPmIds: ReadonlyMap<string, readonly string[]>;
  /** project id → is_owner members. */
  projectOwnerIds?: ReadonlyMap<string, readonly string[]>;
  /** customer id → PMs of the customer's non-test projects. */
  customerPmIds?: ReadonlyMap<string, readonly string[]>;
  /** customer id → is_owner members of the customer's non-test projects. */
  customerOwnerIds?: ReadonlyMap<string, readonly string[]>;
};

export type DeskTicketCtx = {
  projectId: string | null;
  assignees: readonly string[];
  /** A Desk ticket's customer (customers.customer_id). */
  customerId?: string | null;
  /** True for anything that is not a real ticket (spam, newsletter): ticket-scoped roles never use the PM fallback for it. */
  noFallback?: boolean;
  /** A mood alert is always about a real ticket, and today it reaches the PM fallback even when the ticket has no customer: keep that (task 649 PR3). */
  fallbackWithoutCustomer?: boolean;
};

/** Customer id → the owners among the members of that customer's projects (`projects` already excludes test data and deleted ones). */
export function buildCustomerOwnerIds(
  projects: readonly { id: string; customer_id: string | null }[],
  projectOwnerIds: ReadonlyMap<string, readonly string[]>,
): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  for (const p of projects) {
    if (!p.customer_id) continue;
    for (const id of projectOwnerIds.get(p.id) ?? []) out.set(p.customer_id, (out.get(p.customer_id) ?? new Set<string>()).add(id));
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

/**
 * Everyone one ticket reaches: the named people plus each chosen role resolved for this ticket. Sorted, no duplicates. It does not filter deactivated people,
 * clients, desk access or test data: the caller does that on the result.
 */
export function resolveDeskRecipients(
  roles: readonly unknown[], namedIds: readonly string[], ctx: DeskTicketCtx, dir: DeskDirectory, fallback: TicketPmFallback = DEFAULT_TICKET_PM_FALLBACK,
): string[] {
  const chosen = normalizeRoles(roles);
  const out = new Set<string>(namedIds);
  if (chosen.includes("admins")) for (const id of dir.adminIds) out.add(id);
  // A Desk ticket has no project: its owners are the owners of its customer's projects (Desk only; Escalation reaches nobody here).
  if (chosen.includes("project_owner_pm") && !ctx.projectId && ctx.customerId) for (const id of dir.customerOwnerIds?.get(ctx.customerId) ?? []) out.add(id);
  const planDir: PlanDirectory = {
    pmIds: [...dir.pmIds], developerIds: [...(dir.developerIds ?? [])], projectPmIds: dir.projectPmIds, projectOwnerIds: dir.projectOwnerIds ?? new Map(), customerPmIds: dir.customerPmIds,
  };
  const rule: Rule = { level: "critical", recipient_roles: chosen.filter((r): r is RecipientRole => r !== "admins"), recipient_profile_ids: [], channels: ["in_app"], is_active: true };
  const effective = ctx.noFallback || (!ctx.projectId && !ctx.customerId && !ctx.fallbackWithoutCustomer) ? NO_PM_FALLBACK : fallback;
  for (const id of resolveRecipients(rule, { projectId: ctx.projectId, assignees: ctx.assignees, customerId: ctx.customerId ?? null }, planDir, effective)) out.add(id);
  return [...out].sort();
}
