// Task 519 — on-time rules (D1, D2, R5, R6, R8, R17). Pure: no server imports, run by ontime.check.ts.
import { committedDate, manilaDate, type DeadlineChangeRow } from "./deadline";
import { isRiskCleared } from "./escalation";
import { RISK_CLEARED_STATUSES } from "@/lib/list-filters/params";

export { committedDate };

export type TreeRow = { id: string; parent_task_id: string | null; due_date: string | null };

function childrenOf(tasks: readonly TreeRow[]) {
  const byParent = new Map<string, TreeRow[]>();
  for (const t of tasks) {
    if (!t.parent_task_id) continue;
    const list = byParent.get(t.parent_task_id) ?? [];
    list.push(t);
    byParent.set(t.parent_task_id, list);
  }
  return byParent;
}

/** True when the task has a dated descendant (cycle-safe). */
function hasDatedDescendant(id: string, byParent: Map<string, TreeRow[]>, seen = new Set<string>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  return (byParent.get(id) ?? []).some((c) => c.due_date != null || hasDatedDescendant(c.id, byParent, seen));
}

/** R17: a task is an item if it has a due date and no dated task anywhere below it. Undated subtasks are ignored. */
export function itemsFromTree(tasks: readonly TreeRow[]): string[] {
  const byParent = childrenOf(tasks);
  return tasks.filter((t) => t.due_date != null && !hasDatedDescendant(t.id, byParent)).map((t) => t.id);
}

/**
 * Task 590 — whether an R8 flag (no due date) is worth showing: the task is not finished or cancelled (isRiskCleared, the escalation run's own
 * rule) and was created on or after `recentFrom` (a Manila YYYY-MM-DD; today the scored period's start). A null or unreadable created_at is not
 * flagged: it can't be shown to be recent. `recentFrom` is a parameter so a rolling window is a one-line change at the call site.
 */
export function r8Actionable(task: { status: string; created_at: string | null }, recentFrom: string): boolean {
  if (isRiskCleared("task", task.status)) return false;
  if (!task.created_at || Number.isNaN(Date.parse(task.created_at))) return false;
  return manilaDate(task.created_at) >= recentFrom;
}

/** R8: flag a LEAF (no subtasks) with no date when no ancestor has one either. Parents with subtasks are never flagged. */
export function r8Flags(tasks: readonly TreeRow[]): string[] {
  const byParent = childrenOf(tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const datedAncestor = (t: TreeRow) => {
    const seen = new Set<string>([t.id]);
    let p = t.parent_task_id ? byId.get(t.parent_task_id) : undefined;
    while (p && !seen.has(p.id)) {
      if (p.due_date != null) return true;
      seen.add(p.id);
      p = p.parent_task_id ? byId.get(p.parent_task_id) : undefined;
    }
    return false;
  };
  return tasks.filter((t) => t.due_date == null && !byParent.has(t.id) && !datedAncestor(t)).map((t) => t.id);
}

// ── R5: first delivery ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Task 593: whether programme deliverables are On-time items. OFF for now: their statuses aren't maintained (all of December's are still
 * "pending"), so every past-due one would count as Late. Turn it back on (one line) once deliverable statuses are kept up.
 * The rules page, Guide and measure copy are built from this.
 */
export const ONTIME_COUNTS_PROGRAMME_DELIVERABLES = false;

/**
 * Task 602: whether Desk tickets are On-time items. OFF: Allen 2026-12-09, tickets are scored in SLA (first response and resolution), so On-time
 * counted the same ticket twice. Tickets stay in SLA, the attention queues and escalation. Turn it back on (one line) to list them again.
 */
export const ONTIME_COUNTS_TICKETS = false;

/** `task_qa` (task 593): On-time's own task set: first move into ready_for_qa or any later status (the escalation run's cleared set, minus cancelled). */
export type DeliveryKind = "task" | "deliverable" | "ticket" | "task_qa";
/** Statuses that count as delivered (O3). Task statuses are free text (migration 042); 034's set. `cancelled` is excluded upstream. */
const DELIVERED: Record<DeliveryKind, ReadonlySet<string>> = {
  task: new Set(["for_client_approval", "closed", "Closed", "done"]),
  deliverable: new Set(["done"]),
  ticket: new Set(["closed"]),
  // Lower-case: matched case-insensitively (see inSet). Spot-check draw keeps `task` above (it must not sample work still in QA).
  task_qa: new Set(RISK_CLEARED_STATUSES.filter((s) => s !== "cancelled")),
};
const inSet = (kind: DeliveryKind, status: string): boolean => DELIVERED[kind].has(kind === "task_qa" ? status.toLowerCase() : status);

/** True when `status` is a delivered status for the kind (see DELIVERED). */
export function isDeliveredStatus(kind: DeliveryKind, status: string | null | undefined): boolean {
  return !!status && inSet(kind, status);
}

export type StatusEventLite = { to_status: string | null; at: string };

/** R5: the earliest status_events transition into a delivered status (ISO instant), or null. `completed_on` is never used. */
export function firstDelivered(events: readonly StatusEventLite[], kind: DeliveryKind): string | null {
  let best: string | null = null;
  for (const e of events) {
    if (!e.to_status || !inSet(kind, e.to_status)) continue;
    if (best === null || Date.parse(e.at) < Date.parse(best)) best = e.at;
  }
  return best;
}

/**
 * R5 with a fallback for rows that were delivered before status_events existed (217 has no back-fill): when the row is NOW in a delivered
 * status and no event records its delivery, the delivery time is `completed_on` (tasks) or `completed_at` (deliverables), then
 * `updated_at`, and `noHistory` is true so the item can say "no event history". A row not currently delivered never falls back.
 */
export function deliveryOf(
  events: readonly StatusEventLite[],
  kind: DeliveryKind,
  row: { status: string | null | undefined; completedAt?: string | null; updatedAt?: string | null },
): { at: string | null; noHistory: boolean } {
  const fromEvents = firstDelivered(events, kind);
  if (fromEvents) return { at: fromEvents, noHistory: false };
  if (!isDeliveredStatus(kind, row.status)) return { at: null, noHistory: false };
  const at = row.completedAt ?? row.updatedAt ?? null;
  return { at, noHistory: at != null };
}

export type OnTimeVerdict = "good" | "late" | "pending";

/**
 * On time if the first delivery (Manila date) is on or before the committed date (end of day Manila).
 * Not delivered: late once the committed date has passed (`asOf`, a Manila date, is after it), otherwise pending (O2).
 * No committed date → null (not an item).
 */
export function judgeOnTime(committed: string | null, firstDeliveredAt: string | null, asOf: string): OnTimeVerdict | null {
  if (!committed) return null;
  if (firstDeliveredAt) return manilaDate(firstDeliveredAt) <= committed ? "good" : "late";
  return asOf > committed ? "late" : "pending";
}

/** D1: which rows are on-time items. Phases and non-programme deliverables never are; every inbox ticket is. */
export function countsAsOnTimeItem(row: {
  table: "tasks" | "project_deliverables" | "project_phases" | "inbox";
  source?: string | null;
  hasDueDate: boolean;
}): boolean {
  switch (row.table) {
    case "tasks": return row.hasDueDate; // kind task (after R17) and kind checklist (due on Phase 1's committed date)
    case "project_deliverables": return row.source === "programme" && row.hasDueDate;
    case "inbox": return true; // D2: committed = its SLA resolution deadline
    default: return false;
  }
}

export type { DeadlineChangeRow };
