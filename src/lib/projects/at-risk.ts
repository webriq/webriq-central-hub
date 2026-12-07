// Task 534 — the navigation "at risk" signal for a project (Projects panel counts, "At risk only" filter,
// By customer view). Pure: the loader (`_nav-panel/_load-nav-counts.ts`) gathers the signals, this decides.
// Deliberately separate from Team Performance's per-task `risk_level` (task 524).

export type AtRiskThresholds = {
  /** An open ticket with no update for this many days is stale. */
  ticketStaleDays: number;
  /** An in-progress project with no activity for this many days is inactive. */
  inactiveDays: number;
};

export const DEFAULT_AT_RISK_THRESHOLDS: AtRiskThresholds = { ticketStaleDays: 3, inactiveDays: 14 };

/** Display status as the listing shows it (projects.status on_hold/archived override onboarding_status). */
export type ProjectDisplayStatus = "draft" | "scheduled" | "in_progress" | "completed" | "on_hold" | "archived";

export type ProjectRiskSignals = {
  status: ProjectDisplayStatus;
  /** Open tasks (not closed, checklist excluded) with due_date before today. */
  overdueTasks: number;
  /** Open tickets that are overdue or have had no update for `ticketStaleDays`. */
  staleTickets: number;
  /** Any task/comment/time-log/ticket activity within `inactiveDays`. */
  recentActivity: boolean;
  /** Project created within `inactiveDays` — a new project isn't "inactive". */
  createdRecently: boolean;
};

export type RiskReason = "overdue_tasks" | "stale_tickets" | "inactive";

const NOT_MONITORED: ReadonlySet<ProjectDisplayStatus> = new Set(["completed", "on_hold", "archived"]);

/** Why a project is at risk; empty = not at risk. */
export function riskReasons(s: ProjectRiskSignals): RiskReason[] {
  if (NOT_MONITORED.has(s.status)) return [];
  const reasons: RiskReason[] = [];
  if (s.overdueTasks > 0) reasons.push("overdue_tasks");
  if (s.staleTickets > 0) reasons.push("stale_tickets");
  // Inactivity only means something once work has started — a draft awaiting kickoff is quiet by design.
  if (s.status === "in_progress" && !s.recentActivity && !s.createdRecently) reasons.push("inactive");
  return reasons;
}

export function isProjectAtRisk(s: ProjectRiskSignals): boolean {
  return riskReasons(s).length > 0;
}

/** A ticket counts toward `staleTickets` when it is open and overdue or untouched past the threshold. */
export function isTicketStale(
  t: { due_date: string | null; updated_at: string | null; created_at: string },
  today: string,
  now: Date,
  thresholds: AtRiskThresholds = DEFAULT_AT_RISK_THRESHOLDS,
): boolean {
  if (t.due_date && t.due_date < today) return true;
  const last = new Date(t.updated_at ?? t.created_at).getTime();
  return now.getTime() - last > thresholds.ticketStaleDays * 86_400_000;
}

export const RISK_REASON_LABEL: Record<RiskReason, string> = {
  overdue_tasks: "Overdue tasks",
  stale_tickets: "Stale tickets",
  inactive: "No recent activity",
};
