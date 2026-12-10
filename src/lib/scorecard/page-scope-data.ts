// Task 612 — the project scope a Team Performance PAGE filters by: the period's list (597) plus the customers that have a counted project (for
// Desk tickets, the SLA rule). One loader for every page and API, so the rule is never copied per route. Pages only: the escalation run, its
// alerts and the risk chips keep covering every project (they never call this).
import { loadProjects } from "./measures/data";
import { loadProjectScope } from "./project-scope-data";
import { PAGE_NO_LIST, scopeQuarterOf, type PageScope } from "./project-scope";
import { manilaDate } from "./deadline";

/** The quarter key a page shows when it has no picker: today's period (the December trial, then calendar quarters). */
export const currentScopeQuarter = (now: Date = new Date()): string | null => scopeQuarterOf(manilaDate(now.toISOString()));

export async function loadPageScope(quarter: string | null | undefined): Promise<PageScope> {
  if (!quarter) return PAGE_NO_LIST;
  const scope = await loadProjectScope(quarter);
  if (!scope.listed) return PAGE_NO_LIST;
  const counted = await loadProjects({ quarter });
  return { scope, countedCustomers: new Set([...counted.values()].map((p) => p.customer_id).filter((c): c is string => !!c)) };
}
