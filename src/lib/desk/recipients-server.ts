// Task 649 — the server read behind the Desk recipient roles: Escalation's directory (PMs, developers, project PMs and owners) plus the admins and, for Desk tickets, the PMs
// and owners of each customer's projects. adminClient: cron service job reads (documented exception, like src/lib/escalation/** and src/app/api/cron/**); ids only.
// Every read throws on error: the callers fail closed (nothing is sent) rather than send to a wrong audience. In particular the customer part is read HERE, once and
// strictly: Escalation's loadDirectory swallows a failed customer-projects read (its callers fall back to the PM fallback), which for a Desk audience would silently
// widen "Assigned PMs" to everyone the fallback names. So loadDirectory is called without customer ids and never reaches that catch.
import { adminClient } from "@/lib/supabase/admin";
import { loadPermissions } from "@/lib/permissions/load";
import { hasPermission } from "@/lib/permissions/can";
import { buildCustomerPmIds } from "@/lib/escalation/plan";
import { loadDirectory } from "@/lib/escalation/run";
import { loadProjects } from "@/lib/scorecard/measures/data";
import { fetchAll, fetchByIds } from "@/lib/scorecard/paginate";
import { buildCustomerOwnerIds, type DeskDirectory } from "./recipients";
import { filterDeskRecipients, type StaffRow } from "./due-today";

export async function loadAdminIds(): Promise<string[]> {
  const rows = await fetchAll<{ id: string }>("profiles", (from, to) => adminClient.from("profiles").select("id").in("role", ["admin", "super_admin"]).order("id").range(from, to));
  return rows.map((r) => r.id);
}

/**
 * `projectIds` are the projects of project tickets; `customerIds` the customers of Desk tickets (their PMs and owners come from the customer's non-test, non-deleted
 * projects: loadProjects, as in Escalation; PMs = members whose profile role is pm, owners = is_owner members). With no customer ids, no customer read happens.
 */
export async function loadDeskDirectory(projectIds: readonly string[], customerIds: readonly string[] = []): Promise<DeskDirectory> {
  const dir = await loadDirectory(projectIds); // no customer ids: its soft customer catch is never reached
  const adminIds = await loadAdminIds();
  if (customerIds.length === 0) return { ...dir, adminIds };
  const wanted = new Set(customerIds);
  const projects = [...(await loadProjects()).values()].filter((p) => p.customer_id && wanted.has(p.customer_id)).map((p) => ({ id: p.id, customer_id: p.customer_id }));
  const members = await fetchByIds<{ project_id: string; user_id: string; is_owner: boolean }>("project_members", projects.map((p) => p.id), (chunk, from, to) =>
    adminClient.from("project_members").select("project_id, user_id, is_owner").in("project_id", chunk).order("id").range(from, to));
  const ownersByProject = new Map<string, string[]>();
  for (const m of members) if (m.is_owner) ownersByProject.set(m.project_id, [...(ownersByProject.get(m.project_id) ?? []), m.user_id]);
  const customerPmIds = buildCustomerPmIds(projects, members, new Set(dir.pmIds));
  return { ...dir, adminIds, customerPmIds, customerOwnerIds: buildCustomerOwnerIds(projects, ownersByProject) };
}

/**
 * Of these ids, the ones that may be told about a Desk ticket: not clients, not deactivated (hub_users.status), and with desk.view_inbox (can(), through loadPermissions with the
 * service client: no session on a cron / poll path, and Settings changes count). Throws on a read error (fail closed).
 */
export async function loadReachable(ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const staff = await fetchByIds<StaffRow>("profiles", ids, (chunk, from, to) => adminClient.from("profiles").select("id, role").in("id", chunk).order("id").range(from, to));
  const { data, error } = await adminClient.from("hub_users").select("id").eq("status", "inactive");
  if (error) throw new Error(`inactive lookup failed: ${error.message}`);
  const inactive = new Set((data ?? []).map((r: { id: string }) => r.id));
  const allowed = new Map<string, boolean>();
  for (const role of new Set(staff.map((p) => p.role).filter((r): r is string => !!r))) allowed.set(role, hasPermission(await loadPermissions(role, adminClient), "desk.view_inbox"));
  return filterDeskRecipients(ids, staff, inactive, (role) => allowed.get(role) === true).ids;
}
