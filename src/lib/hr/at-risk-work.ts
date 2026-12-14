// Task 661 — pure part of the daily "Work to reassign" alert: which open tasks/tickets belong to
// someone on approved leave, and who hears about them. No I/O here (loader: at-risk-work-run.ts),
// so `_docs/task/661-at-risk-work.check.ts` can exercise it directly.
import { RISK_CLEARED_STATUSES } from "@/lib/list-filters/params";
import { formatShort } from "./dates";
import type { CalendarLeave } from "./types";

export type AlertKind = "ahead" | "day_of";

export interface WorkItem {
  kind: "task" | "ticket";
  id: string;
  displayId: string | null;
  projectId: string;
  status: string;
  /** "YYYY-MM-DD" (cut from a timestamp if needed). */
  dueDate: string;
  /** Profile ids: `assignees`, or the legacy ticket `assignee_id` when the array is empty. */
  assigneeIds: string[];
}

export interface LeaveHit {
  leave: CalendarLeave;
  alertKind: AlertKind;
  items: WorkItem[];
}

const CLEARED = new Set<string>(RISK_CLEARED_STATUSES);

/** A1/A-2: at QA or later (or closed) is no longer the assignee's to move. */
export const isOpenStatus = (status: string) => !CLEARED.has(status.toLowerCase());

/** A-1: reported once while the leave is ahead, once on its first day. */
export const alertKindFor = (leave: CalendarLeave, today: string): AlertKind => (leave.start_date <= today ? "day_of" : "ahead");

/** D3 (revised 2026-12-10): open items assigned to the person, due between the leave's first and last day. Older overdue backlog is not reported. */
export function hitsFor(leaves: CalendarLeave[], items: WorkItem[], today: string): LeaveHit[] {
  return leaves
    .filter((l) => l.profile_id)
    .map((leave) => ({
      leave,
      alertKind: alertKindFor(leave, today),
      items: items.filter((i) => i.assigneeIds.includes(leave.profile_id!) && i.dueDate >= leave.start_date && i.dueDate <= leave.end_date && isOpenStatus(i.status)),
    }))
    .filter((h) => h.items.length > 0);
}

/** Drop (leave, item, alertKind) triples already reported. Key: `${leaveId}|${kind}|${itemId}|${alertKind}`. */
export const alertKey = (leaveId: string, kind: WorkItem["kind"], itemId: string, alertKind: AlertKind) =>
  `${leaveId}|${kind}|${itemId}|${alertKind}`;

export function withoutSent(hits: LeaveHit[], sent: ReadonlySet<string>): LeaveHit[] {
  return hits
    .map((h) => ({ ...h, items: h.items.filter((i) => !sent.has(alertKey(h.leave.id, i.kind, i.id, h.alertKind))) }))
    .filter((h) => h.items.length > 0);
}

/**
 * D2: one entry list per recipient. `recipientsByProject` is already owner-or-creator and test-filtered.
 * Items whose project has no recipient are left out (the caller logs them).
 */
export function groupByRecipient(hits: LeaveHit[], recipientsByProject: ReadonlyMap<string, string[]>): Map<string, LeaveHit[]> {
  const out = new Map<string, LeaveHit[]>();
  for (const h of hits) {
    for (const item of h.items) {
      for (const r of recipientsByProject.get(item.projectId) ?? []) {
        const list = out.get(r) ?? [];
        let entry = list.find((e) => e.leave.id === h.leave.id);
        if (!entry) list.push((entry = { leave: h.leave, alertKind: h.alertKind, items: [] }));
        entry.items.push(item);
        out.set(r, list);
      }
    }
  }
  return out;
}

const MAX_IDS = 6;

/** "Ana (out today): TSK-1, TSK-2 · Ben (out 15 Dec–16 Dec): TKT-4" */
export function summaryBody(entries: LeaveHit[], today: string): string {
  return entries
    .map(({ leave, items }) => {
      const when =
        leave.start_date <= today ? "out today" : leave.start_date === leave.end_date ? `out ${formatShort(leave.start_date)}` : `out ${formatShort(leave.start_date)}–${formatShort(leave.end_date)}`;
      const ids = items.slice(0, MAX_IDS).map((i) => i.displayId ?? (i.kind === "task" ? "a task" : "a ticket"));
      const more = items.length > MAX_IDS ? ` +${items.length - MAX_IDS} more` : "";
      return `${leave.employee_name} (${when}): ${ids.join(", ")}${more}`;
    })
    .join(" · ");
}
