// Task 524 — pure helpers for GET /api/performance/escalations: R19 row limiting, R15 test rows, counts and the "no recipients" markers.
import { RISK_LEVELS, isRiskCleared, type RiskLevel } from "@/lib/scorecard/escalation";
import type { Rule } from "./plan";
import { splitByScope, type PageScope } from "@/lib/scorecard/project-scope";

export type RiskRowBase = { projectId: string | null; isTest: boolean; level: RiskLevel };

/**
 * Test rows (R15) are returned only to Test Users and are not even counted for anyone else. Of the rest, a row whose project the viewer cannot
 * open (R19; `filter` null = unrestricted, tickets have no project and always show) is dropped and only counted in `hidden_count`.
 */
export function visibleRows<T extends RiskRowBase>(rows: readonly T[], filter: Set<string> | null, viewerIsTest: boolean): { rows: T[]; hidden_count: number } {
  const candidates = rows.filter((r) => viewerIsTest || !r.isTest);
  const kept = candidates.filter((r) => filter === null || r.projectId === null || filter.has(r.projectId));
  return { rows: kept, hidden_count: candidates.length - kept.length };
}

/**
 * Task 612 — the Escalations PAGE shows counted projects only (the alerts themselves keep covering every project). Tasks by their project,
 * tickets by the SLA rule (no customer, or a customer with a counted project); test rows are exempt. Run BEFORE visibleRows, so hidden_count
 * ("projects you can't open") and `outside` ("projects that don't count") never overlap.
 */
export function scopedRows<T extends RiskRowBase & { entityType: "task" | "inbox"; customerId: string | null }>(rows: readonly T[], page: PageScope): { kept: T[]; outside: number } {
  return splitByScope(rows, (r) => (r.entityType === "task"
    ? { kind: "project", projectId: r.projectId, exempt: r.isTest }
    : { kind: "ticket", customerId: r.customerId, exempt: r.isTest }), page);
}

/**
 * Task 587 — rows whose status is now cleared by the run's own rule (isRiskCleared) are left out: their stored risk_level stays until the next
 * daily run clears it, but they are no longer live escalations, so they are neither listed nor counted.
 */
export function stillRaised<T extends { entityType: "task" | "inbox"; status: string }>(rows: readonly T[]): T[] {
  return rows.filter((r) => !isRiskCleared(r.entityType === "task" ? "task" : "ticket", r.status));
}

export function countsByLevel(rows: readonly { level: RiskLevel }[]): Record<RiskLevel, number> {
  const counts = Object.fromEntries(RISK_LEVELS.map((l) => [l, 0])) as Record<RiskLevel, number>;
  for (const r of rows) counts[r.level]++;
  return counts;
}

/**
 * Level × item type that can never reach anybody, whatever the item: the rule is missing or off, or has no named people and only roles that
 * cannot resolve for the type. A ticket has no project, so project_owner_pm reaches nobody; task 592: its assigned_pm is the PMs of its customer's
 * projects (or the Settings fallback), so it is "possible" per item; its `assignees` is the thread's staff authors (per item), so a rule with
 * `assignees` is only "possible". A task can resolve every role.
 */
export function neverReaches(rule: Rule | undefined, type: "task" | "inbox"): boolean {
  if (!rule || !rule.is_active) return true;
  if (rule.recipient_profile_ids.length > 0) return false;
  const usable = type === "inbox" ? rule.recipient_roles.filter((r) => r !== "project_owner_pm") : rule.recipient_roles;
  return usable.length === 0;
}

/** In-app and email are both off: a rule that reaches people over no channel tells nobody either. */
export function noChannels(rule: Rule | undefined): boolean {
  return !rule || rule.channels.length === 0;
}
