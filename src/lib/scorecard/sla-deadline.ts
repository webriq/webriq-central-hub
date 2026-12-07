// Task 519 — SLA deadline arithmetic (R1, R9, R16, D12). Pure: no server imports, run by sla-deadline.check.ts.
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
