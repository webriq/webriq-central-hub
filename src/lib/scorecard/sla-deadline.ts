// Task 519 — SLA deadline arithmetic (R1, R9, R16, D12). Pure: no server imports, run by sla-deadline.check.ts.
// Task 605 — SLA deadlines now use the calendar-day rule (slaDeadlineByDay, below, via slaDeadlineFor and SLA_DEADLINE_MODE). The business-time
// rule documented here is kept for the stale rule in escalation.ts and as the switch-back.
// Everything is computed on Manila local time (UTC+8, no DST) by shifting instants +8 h and doing plain UTC arithmetic.
//
//  * business_days  : B(t) = wall-clock time counted only on business days (Mon–Fri, not a holiday), 24 h per day.
//                     deadline = B⁻¹(B(created) + N × 24 h + Σ (B(end) − B(start)) over pauses).
//                     A ticket created on a weekend / holiday therefore starts at 00:00 of the next business day.
//  * window_minutes : same shape but only minutes inside the daily window (default 07:00–19:00) of a business day count.
// B⁻¹(b) is the EARLIEST instant at which the counted time reaches b for window_minutes (a target that lands exactly on the window end
// is 19:00, not 07:00 the next day). For business_days a target on the end of a business day is 00:00 of the NEXT business day, so
// "the same clock time N business days later" also holds at midnight.
// A pause only extends a deadline when it STARTS before the deadline in force (waiting on the client excuses time before you are late;
// it never rescues a breach). Pauses are applied in time order and the deadline is recomputed after each.

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 24 * HOUR;
const MANILA_OFFSET = 8 * HOUR;

export type SlaUnit = "window_minutes" | "business_days";
export type SlaWindow = { startMinute: number; endMinute: number };
export const DEFAULT_SLA_WINDOW: SlaWindow = { startMinute: 7 * 60, endMinute: 19 * 60 };

export type SlaDeadlineInput = {
  /** ISO instant the ticket was created. */
  createdAt: string;
  value: number;
  unit: SlaUnit;
  /** Holiday dates, YYYY-MM-DD (hr_holidays). */
  holidays?: ReadonlySet<string>;
  /** [start, end] ISO instants that stop the clock: waiting_on_client holds and closed→reopen gaps. */
  pauses?: readonly (readonly [string, string])[];
  window?: SlaWindow;
};

const toLocal = (iso: string) => Date.parse(iso) + MANILA_OFFSET;
const fromLocal = (l: number) => new Date(l - MANILA_OFFSET).toISOString();
const dayIndex = (l: number) => Math.floor(l / DAY);
/** Epoch day 0 (1970-01-01) was a Thursday. 1 = Mon … 7 = Sun. */
const weekday = (idx: number) => ((idx + 3) % 7 + 7) % 7 + 1;
const dayString = (idx: number) => new Date(idx * DAY).toISOString().slice(0, 10);

function makeClock(unit: SlaUnit, holidays: ReadonlySet<string>, win: SlaWindow) {
  const isBusiness = (idx: number) => weekday(idx) <= 5 && !holidays.has(dayString(idx));
  const winStart = win.startMinute * MINUTE;
  const winEnd = win.endMinute * MINUTE;
  const cap = (idx: number) => (!isBusiness(idx) ? 0 : unit === "business_days" ? DAY : winEnd - winStart);
  const within = (idx: number, offset: number) =>
    !isBusiness(idx) ? 0 : unit === "business_days" ? offset : Math.min(Math.max(offset - winStart, 0), winEnd - winStart);

  /** Counted time from the origin day's 00:00 up to local instant l. */
  const measure = (origin: number, l: number) => {
    const d = dayIndex(l);
    let total = 0;
    for (let i = origin; i < d; i++) total += cap(i);
    return total + within(d, l - d * DAY);
  };
  /** Earliest local instant at which `measure` reaches target. */
  const invert = (origin: number, target: number) => {
    let acc = 0;
    for (let i = origin; ; i++) {
      const c = cap(i);
      if (c > 0 && target <= acc + c) {
        const r = target - acc;
        if (unit === "business_days") {
          // Landing exactly on the end of a business day is "the same clock time, next business day": 00:00 of the next business day
          // (a Friday 00:00 + 1 day is Monday 00:00, not Saturday 00:00).
          if (r === c) {
            let n = i + 1;
            while (cap(n) === 0) n++;
            return n * DAY;
          }
          return i * DAY + r;
        }
        return i * DAY + winStart + r;
      }
      acc += c;
      if (i - origin > 20_000) throw new Error("slaDeadline: no business time found (holiday set covers everything?)");
    }
  };
  return { measure, invert };
}

/** The deadline instant (ISO, UTC) for a ticket created at `createdAt`. */
export function slaDeadline(input: SlaDeadlineInput): string {
  const { createdAt, value, unit, holidays = new Set<string>(), pauses = [], window = DEFAULT_SLA_WINDOW } = input;
  const clock = makeClock(unit, holidays, window);
  const created = toLocal(createdAt);
  const spans = pauses.map(([s, e]) => [toLocal(s), toLocal(e)] as const).filter(([s, e]) => e > s);
  const origin = Math.min(dayIndex(created), ...spans.map(([s]) => dayIndex(s)));
  let target = clock.measure(origin, created) + (unit === "business_days" ? value * DAY : value * MINUTE);
  let due = clock.invert(origin, target);
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (s >= due) continue; // starts at or after the running deadline: cannot move it
    target += clock.measure(origin, e) - clock.measure(origin, s);
    due = clock.invert(origin, target);
  }
  return fromLocal(due);
}

// ── Task 605 — calendar-day deadlines (Allen, 2026-12-09) ───────────────────────────────────────────────────────────────
// "Days (including weekend), not specific time." SLA first response and resolution are judged on the Manila calendar DATE:
//  * N = the policy's business_days value read as calendar days (weekends and holidays count); a window_minutes policy (Critical response
//    60 min, Critical resolution 4 h, High response 4 h) becomes 0 days = SAME DAY.
//  * deadline date = Manila creation date + N days (+ pause days, below); the deadline instant is the END of that Manila day,
//    23:59:59.999 +08:00, so every existing `at <= deadline` / `now > deadline` comparison and the displayed date keep working.
//  * Met = the Manila date of the response / resolution is on or before the deadline date, whatever the time.
//  * Pauses: each pause [start, end] adds (Manila date of end − Manila date of start) whole days, i.e. the calendar days it reaches past the
//    day it started (a pause that starts and ends on the same day adds 0; Mon 10:00 → Wed 09:00 adds 2). As in the business-time rule, a
//    pause counts only if it STARTS on or before the deadline date in force (before the deadline instant); pauses are applied in time
//    order and the deadline date is recomputed after each. Consecutive pauses (a hold, then a closed→reopen gap) add up without overlap.
// The business-time `slaDeadline` above stays (the escalation Stale rule still uses it): flip SLA_DEADLINE_MODE to "business_time" to go back.

export type SlaDeadlineMode = "calendar_days" | "business_time";
/** Task 605 — the one switch. "calendar_days" = Allen's 2026-12-09 decision; "business_time" = the 519 rule (07:00–19:00 Mon–Fri Manila). */
export const SLA_DEADLINE_MODE: SlaDeadlineMode = "calendar_days";

/** The policy as calendar days: business_days keep their number, minute limits are same day (0). */
export const slaCalendarDays = (value: number, unit: SlaUnit): number => (unit === "business_days" ? Math.max(0, Math.round(value)) : 0);

/** Task 605 — the calendar-day deadline: end of the Manila day N (+ pause) days after the Manila creation date. Holidays and window ignored. */
/** Task 605/640 — THE pause rule: a pause moves the deadline only when it starts on or before the deadline day in force (Manila days). */
const pauseStartsInTime = (startLocal: number, dueDay: number): boolean => dayIndex(startLocal) <= dueDay;

/** Task 640 — the same rule for a caller holding the deadline instant: does a pause that starts at `pauseStart` move `deadlineIso`? */
export function pauseMovesDeadline(pauseStart: string, deadlineIso: string): boolean {
  return pauseStartsInTime(toLocal(pauseStart), dayIndex(toLocal(deadlineIso)));
}

export function slaDeadlineByDay(input: Pick<SlaDeadlineInput, "createdAt" | "value" | "unit" | "pauses">): string {
  const { createdAt, value, unit, pauses = [] } = input;
  let dueDay = dayIndex(toLocal(createdAt)) + slaCalendarDays(value, unit);
  const spans = pauses.map(([s, e]) => [toLocal(s), toLocal(e)] as const).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  for (const [s, e] of spans) {
    if (!pauseStartsInTime(s, dueDay)) continue; // starts after the deadline day in force: cannot move it
    dueDay += dayIndex(e) - dayIndex(s);
  }
  return fromLocal((dueDay + 1) * DAY - 1);
}

/** Task 605 — what every SLA caller uses: the calendar-day rule, or the business-time rule when the switch says so. */
export function slaDeadlineFor(input: SlaDeadlineInput, mode: SlaDeadlineMode = SLA_DEADLINE_MODE): string {
  return mode === "calendar_days" ? slaDeadlineByDay(input) : slaDeadline(input);
}

/** Task 605 — the policy in words for the current rule ("same day", "3 days", or the business-time wording). */
export function slaPolicyText(value: number, unit: SlaUnit, mode: SlaDeadlineMode = SLA_DEADLINE_MODE): string {
  if (mode === "calendar_days") {
    const n = slaCalendarDays(value, unit);
    return n === 0 ? "same day" : `${n} day${n === 1 ? "" : "s"} (calendar, Manila)`;
  }
  return unit === "business_days" ? `${value} business day${value === 1 ? "" : "s"}` : `${value} minutes (07:00–19:00 Mon–Fri Manila)`;
}

/** Task 605 — the SLA clock in words, for the measure copy and the Guide. */
export const SLA_CLOCK_TEXT: string =
  SLA_DEADLINE_MODE === "calendar_days"
    ? "Deadlines are calendar days in Manila time, weekends and holidays included, with no time of day: the deadline is the end of the Manila day N days after the ticket was created, where N is the number of days set for the ticket's severity in Settings › SLA deadlines (0 means the same day). A ticket keeps the days that were in force when it was created; a later change applies only to tickets created after it. A response or close on the deadline date, at any hour, is on time. Each pause waiting on the client adds the calendar days it spans."
    : "The clock runs on business days and hours from the policy, 07:00–19:00 Mon–Fri Manila time by default.";

// ── Status timeline → pauses and final close ─────────────────────────────────────────────────────────────────────────

export type SlaStatusEvent = { at: string; to: string | null; reason?: string | null };

/**
 * The intervals that stop the clock (D12, R9): an `on_hold` event whose reason is `waiting_on_client` until the next event, and a
 * `closed` event until the next event (a reopen). A hold with no reason, third_party or internal_blocker never pauses.
 * A hold that is still running (no next event) ends at `asOf`; none is added when `asOf` is not given. A final close adds no pause.
 */
export function pausesFromEvents(events: readonly SlaStatusEvent[], asOf?: string): [string, string][] {
  const sorted = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out: [string, string][] = [];
  sorted.forEach((e, i) => {
    const hold = e.to === "on_hold" && e.reason === "waiting_on_client";
    if (!hold && e.to !== "closed") return;
    // A final close has no gap to count; only a hold that is still running is carried to asOf.
    const end = sorted[i + 1]?.at ?? (hold ? asOf : undefined);
    if (end && Date.parse(end) > Date.parse(e.at)) out.push([e.at, end]);
  });
  return out;
}

/** The final close: the last `closed` event, provided no later event reopened the ticket. null = not closed now. */
export function finalClose(events: readonly SlaStatusEvent[]): string | null {
  const sorted = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = sorted[sorted.length - 1];
  return last && last.to === "closed" ? last.at : null;
}
