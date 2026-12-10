// Task 524 — the escalation ladder (spec D10, R10, R15). Pure: no database, no server imports, run by escalation.check.ts.
// A separate RISK LEVEL (it never touches the priority a person set), raised by the daily and all-hands crons and alerted once per raise.
//
//   stale      in_progress and no time log, comment or status change for 2 business days (the SLA business-time clock), and some activity in
//              the last 30 calendar days (task 608: a task idle longer than that is abandoned, not at risk, and has no stale level)
//   high_risk  ≤ 2 business days to the committed date
//   critical   ≤ 1 business day to it (due today counts)
//   overdue    past it
//   all_hands  inbox ticket, priority critical, unresolved 2 wall-clock hours after creation (R10). Q1 2027 (task 582): RAISED only
//              Mon–Fri 07:00–19:00 Manila outside HR holidays (ALL_HANDS_BUSINESS_HOURS_ONLY); one that passes 2 hours outside that
//              window raises at the first run inside the next one. riskLevel() still says all_hands; gateAllHands() decides when it may raise.
// The highest applicable level is stored: all_hands > overdue > critical > high_risk > stale.
import { RISK_CLEARED_STATUSES } from "@/lib/list-filters/params";
import { manilaDate } from "./deadline";
import { DEFAULT_SLA_WINDOW, slaDeadline } from "./sla-deadline";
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

/** Task 583 — parses NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY. Default ON: only "false" (trimmed, any case) turns it off, so an unset or mistyped value never lets All hands raise at night. */
export function allHandsBusinessHoursOnly(raw: string | null | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() !== "false";
}

/**
 * Task 582 — Q1 2027 (Allen, 2026-12-08): All hands is raised only inside business hours, the SLA calendar (sla-deadline.ts:
 * Mon–Fri, not an HR holiday, 07:00–19:00 Manila). Task 583: driven by the env var NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY (default on);
 * set it to false and redeploy to let All hands raise at any hour again (R10 as built in 524). NEXT_PUBLIC_ because the rule text below is
 * shown in a Client Component; the literal process.env access lets Next inline it at build time on both sides.
 */
export const ALL_HANDS_BUSINESS_HOURS_ONLY = allHandsBusinessHoursOnly(process.env.NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY);

/** Task 588 — the thresholds riskLevel() / dueLevel() use, named so the rule text below (and the Guide) is built from the same numbers. */
export const STALE_AFTER_BUSINESS_DAYS = 2;
/** Task 608 — a task whose last real activity is more than this many calendar days ago (Manila dates) is never Stale. */
export const STALE_IGNORE_AFTER_DAYS = 30;
export const HIGH_RISK_WITHIN_BUSINESS_DAYS = 2;
export const CRITICAL_WITHIN_BUSINESS_DAYS = 1;
export const ALL_HANDS_AFTER_HOURS = 2;

/** The All hands rule as shown to people for a given switch value. */
export const allHandsWhen = (businessHoursOnly: boolean): string =>
  businessHoursOnly
    ? `A critical Desk ticket still unresolved ${ALL_HANDS_AFTER_HOURS} hours after it was created. Raised only Mon–Fri 07:00–19:00 Manila, not on HR holidays; one that passes ${ALL_HANDS_AFTER_HOURS} hours outside those hours raises at 07:00 when business hours next start.`
    : `A critical Desk ticket still unresolved ${ALL_HANDS_AFTER_HOURS} hours after it was created, at any time of day.`;

/** The All hands rule as shown to people (Settings, the Escalations page); follows the switch. */
export const ALL_HANDS_WHEN = allHandsWhen(ALL_HANDS_BUSINESS_HOURS_ONLY);

const bd = (n: number) => `${n} business day${n === 1 ? "" : "s"}`;
/**
 * Task 588 — the level rules in words, built from the constants above. `when` is Settings › Escalation's wording, `short` the Escalations
 * page's, `guide` the Team Performance Guide's. "Stale" is tasks only (a ticket never goes stale in riskLevel()); a ticket is overdue past
 * its SLA resolution deadline, a task past its committed date.
 */
/** Task 591 — the data the escalation levels read (checked against escalation/run.ts), shown in the Guide. */
export const ESCALATION_DATA_USED =
  `A task's committed date (its due date after approved changes: tasks.due_date, baseline_due_date, deadline_changes). For Stale, its last time log, comment or status change (time_logs.date_logged, task_comments.created_at, status_events), which must be in the last ${STALE_IGNORE_AFTER_DAYS} days. For a Desk ticket, its SLA resolution deadline, priority, created time and hold reason (inbox.priority, created_at, status, hold_reason, with sla_policies). HR holidays set the business days (hr_holidays). Only items due on or after the go-live date escalate (escalation_settings.go_live_date). The level is kept on the item (tasks.risk_level, inbox.risk_level).`;

export const ESCALATION_RULES: readonly { level: RiskLevel; label: string; when: string; short: string; guide: string }[] = [
  {
    level: "stale", label: "Stale",
    when: `In progress with no time log, comment or status change for ${bd(STALE_AFTER_BUSINESS_DAYS)}, and active in the last ${STALE_IGNORE_AFTER_DAYS} days (tasks only).`,
    short: `Stale: in progress with no time log, comment or status change for ${bd(STALE_AFTER_BUSINESS_DAYS)}, and active in the last ${STALE_IGNORE_AFTER_DAYS} days.`,
    guide: `Stale: a task that is in progress and has had no time log, comment or status change for ${bd(STALE_AFTER_BUSINESS_DAYS)}, but did have some in the last ${STALE_IGNORE_AFTER_DAYS} days (one idle longer than that is left alone as abandoned). Tasks only.`,
  },
  {
    level: "high_risk", label: "High risk",
    when: `${bd(HIGH_RISK_WITHIN_BUSINESS_DAYS)} or less to the committed date.`,
    short: `High risk: ${bd(HIGH_RISK_WITHIN_BUSINESS_DAYS)} left to the committed date.`,
    guide: `High risk: ${bd(HIGH_RISK_WITHIN_BUSINESS_DAYS)} or less to the committed date (for a Desk ticket, its resolution deadline).`,
  },
  {
    level: "critical", label: "Critical",
    when: `${bd(CRITICAL_WITHIN_BUSINESS_DAYS)} or less to the committed date, or due today.`,
    short: `Critical: ${bd(CRITICAL_WITHIN_BUSINESS_DAYS)} left, or due today.`,
    guide: `Critical: ${bd(CRITICAL_WITHIN_BUSINESS_DAYS)} or less to the committed date, or due today.`,
  },
  {
    level: "overdue", label: "Overdue",
    when: "Past the committed date. One digest per person per day while it stays overdue.",
    short: "Overdue: past the committed date; included in the daily digest.",
    guide: "Overdue: a task past its committed date, or a Desk ticket past its resolution deadline. Overdue items come together in one daily digest.",
  },
  {
    level: "all_hands", label: "All hands",
    when: ALL_HANDS_WHEN,
    short: `All hands: ${ALL_HANDS_WHEN}`,
    guide: `All hands: ${ALL_HANDS_WHEN}`,
  },
];

const manilaMinute = (now: Date) => Math.floor((((now.getTime() + 8 * 3_600_000) % 86_400_000) + 86_400_000) % 86_400_000 / 60_000);

/** Inside the SLA clock window, [07:00, 19:00) Manila (19:00:00 is out, as in the SLA clamp). Pure: no calendar. */
export const inAllHandsHours = (now: Date) => {
  const m = manilaMinute(now);
  return m >= DEFAULT_SLA_WINDOW.startMinute && m < DEFAULT_SLA_WINDOW.endMinute;
};

/** May All hands raise at `now`? Always when the switch is off; otherwise a business day (the one calendar line) inside the hours. */
export function isAllHandsWindow(now: Date, holidays: ReadonlySet<string>, businessHoursOnly: boolean = ALL_HANDS_BUSINESS_HOURS_ONLY): boolean {
  if (!businessHoursOnly) return true;
  return inAllHandsHours(now) && isBusinessDay(now, holidays);
}

/**
 * Task 582 — holds a NEW all_hands raise outside the window. An item already at all_hands is never lowered by the clock (that would be
 * a lower outside the daily job, and re-alert at 07:00); every other level passes unchanged.
 */
export function gateAllHands(next: RiskLevel | null, old: RiskLevel | null | undefined, inWindow: boolean): "pass" | "hold" {
  return next === "all_hands" && old !== "all_hands" && !inWindow ? "hold" : "pass";
}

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
  /**
   * Task 608 — the real last activity, before run.ts's go-live floor (lastActivityAt never starts before go-live, so it can't tell an
   * abandoned task). The 30-day test reads this; absent, it reads lastActivityAt ?? createdAt.
   */
  realLastActivityAt?: string | null;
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

/** Task 587 — the run's clear rule, one definition: an item in this status has no risk level (tasks: RISK_CLEARED_STATUSES; tickets: closed).
 *  riskLevel() uses it; the escalations list uses it to hide items cleared since the last run (src/lib/escalation/list.ts stillRaised). */
export function isRiskCleared(kind: "task" | "ticket", status: string | null | undefined): boolean {
  return kind === "task" ? isClearedStatus(status) : (status ?? "").toLowerCase() === "closed";
}

function dueLevel(today: string, committed: string, holidays: ReadonlySet<string>): RiskLevel | null {
  if (today > committed) return "overdue";
  const n = businessDaysUntil(today, committed, holidays);
  if (n <= CRITICAL_WITHIN_BUSINESS_DAYS) return "critical";
  if (n <= HIGH_RISK_WITHIN_BUSINESS_DAYS) return "high_risk";
  return null;
}

/** Task 608 — the last activity is within STALE_IGNORE_AFTER_DAYS calendar days of today (Manila dates; exactly 30 days ago still counts). */
export function activeWithinStaleWindow(lastActivityIso: string, now: Date): boolean {
  const day = (iso: string) => Date.parse(`${manilaDate(iso)}T00:00:00Z`);
  const ms = Date.parse(lastActivityIso);
  if (!Number.isFinite(ms)) return false;
  return (day(now.toISOString()) - day(new Date(ms).toISOString())) / 86_400_000 <= STALE_IGNORE_AFTER_DAYS;
}

const pick = (levels: (RiskLevel | null)[]): RiskLevel | null =>
  levels.reduce<RiskLevel | null>((best, l) => (rankOf(l) > rankOf(best) ? l : best), null);

/** The risk level an item is at right now (null = none). `holidays` are Manila YYYY-MM-DD dates. */
export function riskLevel(item: EscalationItem, now: Date, holidays: ReadonlySet<string>): RiskLevel | null {
  const today = manilaDate(now.toISOString());
  // run.ts's overdueNow checks (tasks and tickets) repeat this rule inline: keep them in sync with isRiskCleared.
  if (isRiskCleared(item.kind, item.status)) return null;
  if (item.kind === "task") {
    const due = item.committed ? dueLevel(today, item.committed, holidays) : null;
    const since = item.lastActivityAt ?? item.createdAt ?? null;
    const stale =
      item.status.toLowerCase() === "in_progress" && since != null &&
      activeWithinStaleWindow(item.realLastActivityAt ?? since, now) &&
      now.getTime() >= Date.parse(slaDeadline({ createdAt: since, value: STALE_AFTER_BUSINESS_DAYS, unit: "business_days", holidays }))
        ? "stale"
        : null;
    return pick([due, stale]);
  }
  const waitingOnClient = (item.holdReason ?? "").toLowerCase() === "waiting_on_client" && item.status.toLowerCase() === "on_hold";
  const allHands = toSlaSeverity("inbox", item.priority) === "critical" && !waitingOnClient && now.getTime() >= Date.parse(item.createdAt) + ALL_HANDS_AFTER_HOURS * 3_600_000 ? "all_hands" : null;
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
