// Task 526 — pure view logic for /performance/exceptions and the "Client outcomes to record" section.
import { fmtDay } from "./overview-view";

export type DeadlineRow = {
  kind: "deadline_change"; id: number; entity_type: string; entity_id: string; entity_title: string | null; project_name: string | null;
  old_date: string | null; new_date: string | null; reason: "scope_change" | "client_delay" | "internal" | "baseline_correction" | null; note: string | null;
  recorded_at: string; reason_set_at: string | null; decision: "approve" | "acknowledge" | "reject" | null; decision_note: string | null;
  approved_at: string | null; approved_by_name?: string | null;
  deadline_in_force: string | null; logged_before_deadline: boolean | null; needs_reason: boolean; excusable?: boolean;
  can_decide: boolean; blocked_reason: "own_project" | "own_change" | null;
  /** Task 578 (D15): approved after the item's quarter froze. */
  approved_after_freeze?: { quarter: string } | null;
};
export type HoldRow = { kind: "hold_reason_missing"; entity_type: "inbox"; entity_id: string; entity_title: string | null; customer_id: string | null };
/** Task 581 (578 item 1) — a Desk ticket on hold waiting on the client: the SLA pause it claims. Read-only, no decision (D12). */
export type ClaimRow = {
  kind: "client_wait_claim"; entity_type: "inbox"; entity_id: string; entity_title: string | null; customer_id: string | null;
  hold_note: string | null; hold_since: string | null; paused_days: number | null;
};
export type ExceptionsResponse = {
  items: (DeadlineRow | HoldRow | ClaimRow)[]; total: number; page: number; pageSize: number;
  /** Task 581: deadline changes only (pages the list); hold / claim totals are exact even when the rows are capped. */
  deadline_total?: number; hold_total?: number; claim_total?: number;
  /** Task 612 — rows left out because their project (a ticket: its customer) doesn't count this period. Counts only. */
  outside_count?: number; hold_outside_count?: number; claim_outside_count?: number; scope_listed?: boolean;
};

/** Pages of deadline changes: holds and claims sit on page 1 and never add pages. */
export const pageCount = (d: Pick<ExceptionsResponse, "total" | "pageSize" | "deadline_total">) => Math.max(1, Math.ceil((d.deadline_total ?? d.total) / d.pageSize));

/** "Showing 100 of 130 …" when the API capped the rows; null when every row is listed. */
export function cappedText(shown: number, total: number | undefined, what: string): string | null {
  return total !== undefined && total > shown ? `Showing ${shown} of ${total} ${what}` : null;
}

/** How long the ticket's SLA has been paused, from the current hold. */
export function pausedText(r: Pick<ClaimRow, "paused_days" | "hold_since">): string {
  if (r.paused_days === null || !r.hold_since) return "Paused, start not recorded";
  const since = fmtDay(new Date(Date.parse(r.hold_since) + 8 * 3600_000).toISOString().slice(0, 10)); // Manila day
  if (r.paused_days === 0) return `Paused since today (${since})`;
  return `Paused ${r.paused_days} day${r.paused_days === 1 ? "" : "s"} · since ${since}`;
}

export const REASON_WORD: Record<string, string> = { scope_change: "Scope change", client_delay: "Client delay", internal: "Our side", baseline_correction: "Date correction" };
export const ENTITY_WORD: Record<string, string> = { task: "Task", ticket: "Ticket", project_phase: "Phase", project_deliverable: "Deliverable", inbox: "Ticket" };

export type DecisionKind = "approve" | "acknowledge" | "reject";

/** Buttons for a row: excusable rows approve, the rest acknowledge, and every undecided row can be rejected. None when the viewer can't decide. */
export function rowActions(r: Pick<DeadlineRow, "decision" | "can_decide" | "excusable" | "needs_reason">): DecisionKind[] {
  if (r.decision || !r.can_decide || r.needs_reason) return [];
  return [r.excusable ? "approve" : "acknowledge", "reject"];
}

export function blockedText(r: Pick<DeadlineRow, "decision" | "can_decide" | "blocked_reason" | "needs_reason">): string | null {
  if (r.decision || r.can_decide) return null;
  if (r.needs_reason) return "Waiting for a reason to be added";
  if (r.blocked_reason === "own_project") return "You can't approve changes on your own project";
  if (r.blocked_reason === "own_change") return "You can't approve a change you recorded";
  return null;
}

/** Task 578 item 2 (D15) — under an approved row whose approval came after its quarter froze. null otherwise. */
export const FROZEN_APPROVAL_TEXT = "Approved after the quarter froze, so the excuse counts in no quarter.";
export function frozenApprovalLine(r: Pick<DeadlineRow, "decision" | "approved_after_freeze">): string | null {
  return r.decision === "approve" && r.approved_after_freeze ? FROZEN_APPROVAL_TEXT : null;
}

/** The note under the buttons of an undecided row. */
export function trackNote(r: Pick<DeadlineRow, "excusable" | "reason" | "logged_before_deadline" | "needs_reason">): string | null {
  if (r.needs_reason || r.excusable) return null;
  if ((r.reason === "scope_change" || r.reason === "client_delay") && r.logged_before_deadline === false) return "Logged too late to excuse";
  return "Tracked, not excused";
}

export function dateMoveText(r: Pick<DeadlineRow, "old_date" | "new_date">): string {
  const a = r.old_date ? fmtDay(r.old_date) : "no date";
  return r.new_date ? `${a} → ${fmtDay(r.new_date)}` : `${a} → no due date`;
}

export function loggedText(r: Pick<DeadlineRow, "reason_set_at" | "recorded_at" | "logged_before_deadline">): string {
  const day = fmtDay((r.reason_set_at ?? r.recorded_at).slice(0, 10));
  if (r.logged_before_deadline === null) return `${day} · no reason yet`;
  return `${day} · ${r.logged_before_deadline ? "before" : "after"} the deadline`;
}

export type StatusPill = { text: string; tone: "good" | "bad" | "neutral" | "wait" };
export function statusPill(r: Pick<DeadlineRow, "decision" | "needs_reason">): StatusPill {
  if (r.decision === "approve") return { text: "Approved", tone: "good" };
  if (r.decision === "acknowledge") return { text: "Acknowledged", tone: "neutral" };
  if (r.decision === "reject") return { text: "Rejected", tone: "bad" };
  return r.needs_reason ? { text: "Needs a reason", tone: "wait" } : { text: "Pending", tone: "wait" };
}

export function decidedText(r: Pick<DeadlineRow, "decision" | "approved_by_name" | "approved_at">): string | null {
  if (!r.decision) return null;
  const word = r.decision === "approve" ? "Approved" : r.decision === "acknowledge" ? "Acknowledged" : "Rejected";
  const who = r.approved_by_name ? ` by ${r.approved_by_name}` : "";
  const when = r.approved_at ? `, ${fmtDay(r.approved_at.slice(0, 10))}` : "";
  return `${word}${who}${when}`;
}

export const DECISION_LABEL: Record<DecisionKind, string> = { approve: "Approve", acknowledge: "Acknowledge", reject: "Reject" };

export function errorText(status: number, body: { error?: string } | null): string {
  const e = body?.error ?? "";
  if (status === 403) return e === "own_project" ? "You can't approve changes on your own project." : e === "own_change" ? "You can't approve a change you recorded." : "You don't have permission to decide this.";
  if (status === 409) return "This was already decided. Refresh to see the result.";
  if (status === 422) return e === "wrong_pairing" ? "That decision doesn't fit this change. Refresh and try again." : "That change can't be decided yet.";
  return e || "Could not save. Try again.";
}

export type OutcomeRow = {
  exit_event_id: number; type: "task" | "ticket"; id: string; display_id: string | null; title: string; project: string | null;
  moved_by: string | null; moved_at: string; to_status: string | null; can_record: boolean; href: string | null;
};
export const STATUS_WORD = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—");
