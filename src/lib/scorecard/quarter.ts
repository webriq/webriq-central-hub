// Task 529 — the two quarter helpers named in the task doc (A1). Pure; thin, named wrappers over 518's score.ts so the D15 maths lives in
// one place (provisionalUntil / quarterPhase) and the periods in one place (periodFor / periodForKey).
import { periodForKey } from "./compose";
import { provisionalUntil, type Period } from "./score";

/** The scored period key a Manila date (YYYY-MM-DD) belongs to: "2026-12-trial", "2027-Q1", … or null before the trial. */
export function quarterOf(ymd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) throw new RangeError(`quarterOf needs YYYY-MM-DD (got ${ymd})`);
  if (ymd >= "2027-01-01") return `${ymd.slice(0, 4)}-Q${Math.floor((+ymd.slice(5, 7) - 1) / 3) + 1}`;
  if (ymd >= "2026-12-01") return "2026-12-trial";
  return null;
}

/** The scored Period of a Manila date, or the `none` period before the trial. */
export function periodOfDate(ymd: string): Period {
  const key = quarterOf(ymd);
  return (key && periodForKey(key)) || { kind: "none", key: "", label: "", start: "", end: "", newQuarterDay: false };
}

/**
 * D15: the last Manila day of a quarter's provisional window (the 5th business day after it ends, `holidays` skipped). The quarter
 * freezes when that day is over (quarterPhase → `final` from 00:00 Manila the next day). null for the trial (never frozen, R18).
 */
export function freezeDate(quarterKey: string, holidays: readonly string[] = []): string | null {
  const p = periodForKey(quarterKey);
  if (!p || p.kind !== "quarter") return null;
  return provisionalUntil(p.end, holidays);
}
