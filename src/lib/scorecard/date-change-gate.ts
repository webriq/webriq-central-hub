// Task 514 — the pure rules behind the due-date reason dialog (no imports: runs under `npx tsx`, see date-change-gate.check.ts).
// A date edit asks for a reason only when the row has a baseline and the date moves LATER or is CLEARED (R12). Earlier moves and
// a first-ever date save without a prompt (512 still logs an earlier move).

export type DateMove = "same" | "first" | "earlier" | "later" | "cleared";

const norm = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim().slice(0, 10) : null);

/** How a due date moves from the saved value to the edited one (both YYYY-MM-DD or empty). */
export function dateMove(current: string | null | undefined, next: string | null | undefined): DateMove {
  const a = norm(current);
  const b = norm(next);
  if (a === b) return "same";
  if (!a) return "first";
  if (!b) return "cleared";
  return b > a ? "later" : "earlier";
}

/** Only a later or cleared date on a row that already has a baseline needs a reason. */
export function needsReason(move: DateMove, baseline: string | null | undefined): boolean {
  return !!norm(baseline) && (move === "later" || move === "cleared");
}

/** A native date input commits only a complete, real date from year 2000 on (typing the year digit by digit emits partial dates). */
export function isCommittableDate(v: string | null | undefined): boolean {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4));
  if (y < 2000) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The calendar date (YYYY-MM-DD) of an instant in Manila (UTC+8, no DST). */
export function manilaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Late = today (Manila) is after the committed date: the change is recorded but can't excuse the delay (R6: the day itself is on time). */
export function isLate(today: string, committed: string | null | undefined): boolean {
  const c = norm(committed);
  return !!c && today > c;
}

/** The committed date to judge against: the API's value, else the baseline (before any excused extension is known). */
export function committedOrBaseline(committed: string | null | undefined, baseline: string | null | undefined): string | null {
  return norm(committed) ?? norm(baseline);
}

/** Whole days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** "+5 days" / "-1 day" / "same day" for the dialog's subject line. */
export function shiftLabel(from: string | null, to: string | null): string {
  if (!from || !to) return to ? "" : "no due date";
  const n = daysBetween(from, to);
  if (n === 0) return "same day";
  return `${n > 0 ? "+" : "-"}${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"}`;
}

export type DateDialogFacts = { baseline: string | null; committed: string | null; viewerOwnsProject: boolean };

/** Which sentence the dialog footer shows for a reason (D5): excusable + on time goes to review, anything else is only logged. */
export function footerKind(reason: string | null, late: boolean): "review" | "logged" | "none" {
  if (!reason) return "none";
  if (late || reason === "internal") return "logged";
  return "review";
}
