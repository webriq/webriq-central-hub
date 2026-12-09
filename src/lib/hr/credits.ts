// Pure credit math (A4): credits are derived at read time, never stored as counters.
import { diffDays } from "./dates";
import { countLeaveDaysWithin } from "./leave-days";
import type { AdjustmentRow, AllotmentPeriod, AllottedSource, CreditSummary, LeaveRequestRow, LeaveTypeRow, OverrideRow } from "./types";

/** Task 659 D7: only Paid time off is prorated for new hires. */
export const PRORATED_TYPE_CODE = "paid_time_off";

type RequestLite = Pick<LeaveRequestRow, "leave_type_id" | "start_date" | "end_date" | "half_day" | "status">;

interface ComputeInput {
  types: LeaveTypeRow[];
  periods: AllotmentPeriod[];
  requests: RequestLite[];
  adjustments: Pick<AdjustmentRow, "period_id" | "days_used_before">[];
  overrides: Pick<OverrideRow, "period_id" | "days_allotted">[];
  /** Employee start date (`hr_employees.date_hired`) — drives PTO proration. */
  dateHired: string | null;
  holidays: ReadonlySet<string>;
  today: string;
}

/** Period of `typeId` that contains `date`, if any. Periods of one type never overlap. */
export function periodFor(periods: AllotmentPeriod[], typeId: string, date: string): AllotmentPeriod | null {
  return periods.find((p) => p.leave_type_id === typeId && p.period_start <= date && date <= p.period_end) ?? null;
}

/**
 * Days allotted to one person for one period (task 659): override > new-hire proration > period default.
 * Proration = round(allotted × days from start date to period end ÷ days in period), PTO only;
 * a start on/before period_start gets the full amount, a start after period_end gets 0. Unlimited stays unlimited.
 */
export function allottedFor(args: {
  period: AllotmentPeriod;
  typeCode: string;
  dateHired: string | null;
  override: number | null;
}): { allotted: number | null; source: AllottedSource } {
  const { period, typeCode, dateHired, override } = args;
  if (override !== null) return { allotted: override, source: "override" };
  const base = period.days_allotted === null ? null : Number(period.days_allotted);
  if (base === null || typeCode !== PRORATED_TYPE_CODE || !dateHired || dateHired <= period.period_start) {
    return { allotted: base, source: "period" };
  }
  if (dateHired > period.period_end) return { allotted: 0, source: "prorated" };
  const total = diffDays(period.period_start, period.period_end) + 1;
  const left = diffDays(dateHired, period.period_end) + 1;
  return { allotted: Math.round((base * left) / total), source: "prorated" };
}

export function computeCredits({ types, periods, requests, adjustments, overrides, dateHired, holidays, today }: ComputeInput): CreditSummary[] {
  return types
    .filter((t) => t.active)
    .map((type) => {
      const period = periodFor(periods, type.id, today);
      if (!period) return { type, period: null, allotted: null, allottedSource: "period", used: 0, pending: 0, remaining: null };

      const sumFor = (status: RequestLite["status"]) =>
        requests
          .filter((r) => r.leave_type_id === type.id && r.status === status)
          .reduce(
            (sum, r) =>
              sum +
              countLeaveDaysWithin(
                { start: r.start_date, end: r.end_date, halfDay: r.half_day },
                period.period_start,
                period.period_end,
                holidays
              ),
            0
          );

      const before = adjustments.filter((a) => a.period_id === period.id).reduce((s, a) => s + Number(a.days_used_before), 0);
      const used = sumFor("approved") + before;
      const pending = sumFor("pending");
      const ov = overrides.find((o) => o.period_id === period.id);
      const { allotted, source } = allottedFor({ period, typeCode: type.code, dateHired, override: ov ? Number(ov.days_allotted) : null });
      return { type, period, allotted, allottedSource: source, used, pending, remaining: allotted === null ? null : allotted - used };
    });
}
