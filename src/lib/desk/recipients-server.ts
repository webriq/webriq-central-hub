// Task 649 — the server read behind the Desk recipient roles: Escalation's directory (PMs, developers, project PMs and owners, customer PMs) plus the admins and the
// owners of each customer's projects. adminClient: cron service job reads (documented exception, like src/lib/escalation/** and src/app/api/cron/**); ids only.
// Every read throws on error: the callers fail closed (nothing is sent) rather than send to a wrong audience.
import { adminClient } from "@/lib/supabase/admin";
import { loadDirectory } from "@/lib/escalation/run";
import { loadProjects } from "@/lib/scorecard/measures/data";
import { fetchAll } from "@/lib/scorecard/paginate";
import { buildCustomerOwnerIds, type DeskDirectory } from "./recipients";

export async function loadAdminIds(): Promise<string[]> {
  const rows = await fetchAll<{ id: string }>("profiles", (from, to) => adminClient.from("profiles").select("id").in("role", ["admin", "super_admin"]).order("id").range(from, to));
  return rows.map((r) => r.id);
}

/**
 * `projectIds` are the projects of project tickets; `customerIds` the customers of Desk tickets (their PMs and owners come from the customer's non-test projects).
 * With no customer ids, no extra read happens beyond the admins.
 */
export async function loadDeskDirectory(projectIds: readonly string[], customerIds: readonly string[] = []): Promise<DeskDirectory> {
  const dir = await loadDirectory(projectIds, customerIds);
  const adminIds = await loadAdminIds();
  let customerOwnerIds: Map<string, string[]> | undefined;
  if (customerIds.length > 0) {
    const wanted = new Set(customerIds);
    const projects = [...(await loadProjects()).values()].filter((p) => p.customer_id && wanted.has(p.customer_id)).map((p) => ({ id: p.id, customer_id: p.customer_id }));
    customerOwnerIds = buildCustomerOwnerIds(projects, dir.projectOwnerIds);
  }
  return { ...dir, adminIds, customerOwnerIds };
}
