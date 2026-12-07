// Task 524 — the escalation ladder (spec D10, R10, R15). Pure: no database, no server imports, run by escalation.check.ts.
// A separate RISK LEVEL (it never touches the priority a person set), raised by the daily and all-hands crons and alerted once per raise.
//
//   stale      in_progress and no time log, comment or status change for 2 business days (the SLA business-time clock)
//   high_risk  ≤ 2 business days to the committed date
//   critical   ≤ 1 business day to it (due today counts)
//   overdue    past it
//   all_hands  inbox ticket, priority critical, unresolved 2 wall-clock hours after creation, any time of day (R10)
// The highest applicable level is stored: all_hands > overdue > critical > high_risk > stale.
import { RISK_CLEARED_STATUSES } from "@/lib/list-filters/params";
import { manilaDate } from "./deadline";
import { slaDeadline } from "./sla-deadline";
import { toSlaSeverity } from "./severity";

export const RISK_LEVELS = ["stale", "high_risk", "critical", "overdue", "all_hands"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

const RANK: Record<RiskLevel, number> = { stale: 1, high_risk: 2, critical: 3, overdue: 4, all_hands: 5 };
export const rankOf = (level: RiskLevel | null | undefined): number => (level ? RANK[level] : 0);

/** R15: an item alerts once per raise. A lower level, the same level or a clear never alerts; clear then re-raise alerts again. */
export function shouldAlert(old: RiskLevel | null | undefined, next: RiskLevel | null | undefined): boolean {
  return next != null && rankOf(next) > rankOf(old);
}

const isBusinessDate = (ymd: string, holidays: ReadonlySet<string>) => {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(ymd);
};
/** True on Mon–Fri outside the HR holidays (Manila date of `now`): the daily run only works on these. */
export const isBusinessDay = (now: Date, holidays: ReadonlySet<string>) => isBusinessDate(manilaDate(now.toISOString()), holidays);

const addDay = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Business days in (from, to]: the days still to come after `from` up to and including `to`. 0 when `to` is not after `from`. */
export function businessDaysUntil(from: string, to: string, holidays: ReadonlySet<string>): number {
  let n = 0;
  for (let d = addDay(from); d <= to; d = addDay(d)) if (isBusinessDate(d, holidays)) n++;
  return n;
}

export type TaskItem = {
  kind: "task";
  status: string;
  /** Committed date in force (512 committedDate), YYYY-MM-DD. */
  committed: string | null;
  /** Latest time log (end of its date), comment or status change; the caller falls back to created_at. */
  lastActivityAt: string | null;
  /** Fallback for stale when lastActivityAt is null. */
  createdAt?: string | null;
};
export type TicketItem = {
  kind: "ticket";
  status: string;
  priority: string;
  createdAt: string;
  /** inbox.hold_reason while on hold (null otherwise): a waiting_on_client hold pauses the all-hands clock like the SLA pause. */
  holdReason?: string | null;
  /** The SLA resolution deadline instant (519), pauses applied. */
  resolutionDeadline: string | null;
};
export type EscalationItem = TaskItem | TicketItem;

export const isClearedStatus = (status: string | null | undefined) => (RISK_CLEARED_STATUSES as readonly string[]).includes((status ?? "").toLowerCase());

function dueLevel(today: string, committed: string, holidays: ReadonlySet<string>): RiskLevel | null {
  if (today > committed) return "overdue";
  const n = businessDaysUntil(today, committed, holidays);
  if (n <= 1) return "critical";
  if (n <= 2) return "high_risk";
  return null;
}

const pick = (levels: (RiskLevel | null)[]): RiskLevel | null =>
  levels.reduce<RiskLevel | null>((best, l) => (rankOf(l) > rankOf(best) ? l : best), null);

/** The risk level an item is at right now (null = none). `holidays` are Manila YYYY-MM-DD dates. */
export function riskLevel(item: EscalationItem, now: Date, holidays: ReadonlySet<string>): RiskLevel | null {
  const today = manilaDate(now.toISOString());
  if (item.kind === "task") {
    if (isClearedStatus(item.status)) return null;
    const due = item.committed ? dueLevel(today, item.committed, holidays) : null;
    const since = item.lastActivityAt ?? item.createdAt ?? null;
    const stale =
      item.status.toLowerCase() === "in_progress" && since != null &&
      now.getTime() >= Date.parse(slaDeadline({ createdAt: since, value: 2, unit: "business_days", holidays }))
        ? "stale"
        : null;
    return pick([due, stale]);
  }
  if (item.status.toLowerCase() === "closed") return null;
  const waitingOnClient = (item.holdReason ?? "").toLowerCase() === "waiting_on_client" && item.status.toLowerCase() === "on_hold";
  const allHands = toSlaSeverity("inbox", item.priority) === "critical" && !waitingOnClient && now.getTime() >= Date.parse(item.createdAt) + 2 * 3_600_000 ? "all_hands" : null;
  let due: RiskLevel | null = null;
  if (item.resolutionDeadline) {
    due = now.getTime() > Date.parse(item.resolutionDeadline) ? "overdue" : dueLevel(today, manilaDate(item.resolutionDeadline), holidays);
  }
  return pick([due, allHands]);
}

/**
 * F1 day-one flood guard: only items whose committed date (a ticket's resolution-deadline date) is on or after the go-live date escalate.
 * A null go-live date means escalation is off: nothing escalates.
 */
export function isEscalatable(committed: string | null, goLiveDate: string | null): boolean {
  return goLiveDate != null && committed != null && committed >= goLiveDate;
}

/** Go-live guard for all_hands: judged by the ticket's creation date (Manila), not a committed date. Null go-live = off. */
export function isAllHandsEscalatable(createdAt: string, goLiveDate: string | null): boolean {
  return goLiveDate != null && manilaDate(createdAt) >= goLiveDate;
}

/** Last activity instant of a task: the latest of its time logs (a date counts as the END of that day, Manila), comments and status changes. */
export function lastActivity(opts: { logDates: readonly string[]; commentAts: readonly string[]; statusAts: readonly string[]; createdAt: string }): string {
  const times = [
    Date.parse(opts.createdAt),
    ...opts.logDates.map((d) => Date.parse(`${d}T23:59:59+08:00`)),
    ...opts.commentAts.map((t) => Date.parse(t)),
    ...opts.statusAts.map((t) => Date.parse(t)),
  ].filter((t) => Number.isFinite(t));
  return new Date(Math.max(...times)).toISOString();
}
