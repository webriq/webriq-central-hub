// Shared date+time helpers for the New Task / New Issue modals (task 338 — extracted from
// `_create-task-modal.tsx` where they were defined inline). Both modals use `DateTimeFieldPicker`,
// whose value shape is a local (not UTC) `"YYYY-MM-DDTHH:mm"` string; these helpers seed and
// split that value without ever round-tripping through a timezone conversion.

export function pad2(n: number): string {
  return n.toString().padStart(2, "0");
}

// Local "YYYY-MM-DDTHH:mm" for right now.
export function nowDateTimeValue(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// Due defaults to the given date (or today when none is passed — e.g. Calendar view's
// "add on day" pre-fills one) with the time fixed to 7:00 PM, per task 274's explicit
// "only the time will default to 7:00 PM" instruction.
export function dueDefaultValue(dueDate?: string | null): string {
  const datePart = dueDate || nowDateTimeValue().slice(0, 10);
  return `${datePart}T19:00`;
}

// Task 430 follow-up N1 — New Task modal defaults. The default start is "now" and the default due is today at
// 19:00, so from 19:00 on the start landed after the due and the modal's own start-after-due check blocked saving.
// From DEFAULT_DUE_TIME on, the *today* default rolls to the next calendar day (this helper has no working-day
// rule: weekends are not skipped) at the same time. A due date passed in by the caller (Calendar "add on day",
// a parent task) is the user's choice and is never rolled; before 19:00 nothing changes.
export const DEFAULT_DUE_TIME = "19:00";

export function addDays(datePart: string, n: number): string {
  const [y, m, d] = datePart.split("-").map(Number);
  const t = new Date(y, m - 1, d + n); // local calendar arithmetic, DST-safe (no ms offsets)
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
}

export function taskDueDefaultValue(dueDate?: string | null, now: Date = new Date()): string {
  if (dueDate) return dueDefaultValue(dueDate);
  const nowValue = nowDateTimeValue(now);
  const today = nowValue.slice(0, 10);
  const pastDefaultDue = nowValue.slice(11) >= DEFAULT_DUE_TIME;
  return `${pastDefaultDue ? addDays(today, 1) : today}T${DEFAULT_DUE_TIME}`;
}

// Split a `DateTimeFieldPicker` value into its date + time halves for a split-column payload.
export function splitDateTimeValue(v: string): { date: string; time: string } {
  const [date, time] = v.split("T");
  return { date: date ?? "", time: time ?? "" };
}
