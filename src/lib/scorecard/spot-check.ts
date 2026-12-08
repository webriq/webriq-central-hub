// Task 525 — monthly process-compliance spot-check rules (D6, R7, R8, R14, R20). Pure: no server imports beyond node:crypto, run by spot-check.check.ts.
import { createHash } from "node:crypto";
import { manilaDate } from "./deadline";

export type TemplateLine = { key: string; label: string; required: boolean };
export type LineResult = "pass" | "fail";
export type WorkType = "support_fix" | "stackshift_i_build" | "general_task";
export type SpotEntityType = "task" | "inbox" | "project_deliverable";
export type ItemState = "pass" | "fail" | "to_review";

/** D6 + R14: all of the population below 10, else max(10, ceil(10%)). */
export function sampleSize(population: number): number {
  if (population <= 0) return 0;
  if (population < 10) return population;
  return Math.max(10, Math.ceil(population * 0.1));
}

/** The first day of a month as the draw's `month` key ("YYYY-MM-01"); accepts "YYYY-MM" or "YYYY-MM-DD". */
export function monthKey(month: string): string {
  return `${month.slice(0, 7)}-01`;
}

/** The month before / after a "YYYY-MM" key. */
export function shiftMonth(month: string, delta: number): string {
  const y = +month.slice(0, 4);
  const m = +month.slice(5, 7) - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Task 581 — the daily cron (no `month`) draws last month on any Manila day from the 1st to the 10th. */
export const CRON_DRAW_LAST_DAY = 10;

export type CronDrawAction = "draw" | "already_drawn" | "outside_window";

/**
 * Task 581 — what the daily cron does today for last month (`drawn` = fully drawn: the row and every sampled item). Inside days 1–10 a month
 * that is not fully drawn is drawn or completed (a failed run on the 1st is retried the next day); a fully drawn month is a no-op. Outside the window nothing runs (a later draw needs an explicit ?month=).
 * due_on is counted from the DRAW day (drawSpotCheck: 8 business days from Manila today), so a late draw never shortens the review window.
 */
export function cronDrawAction(todayManila: string, drawn: boolean): CronDrawAction {
  if (+todayManila.slice(8, 10) > CRON_DRAW_LAST_DAY) return "outside_window";
  return drawn ? "already_drawn" : "draw";
}

/** R14: the deterministic order. Same text as the SQL `md5(entity_type || entity_id || month)`, month = "YYYY-MM-01". */
export function drawKey(entityType: string, entityId: string, month: string): string {
  return createHash("md5").update(`${entityType}${entityId}${monthKey(month)}`).digest("hex");
}

/** The sample: the first k items by md5 order (ties broken by type then id so the order is total). Re-running returns the same set. */
export function pickSample<T extends { entity_type: string; entity_id: string }>(population: readonly T[], month: string): T[] {
  const ranked = population.map((p) => ({ p, k: drawKey(p.entity_type, p.entity_id, month) }));
  ranked.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.p.entity_type + a.p.entity_id < b.p.entity_type + b.p.entity_id ? -1 : 1));
  return ranked.slice(0, sampleSize(population.length)).map((r) => r.p);
}

/** The template for an item: inbox → support_fix; checklist task or programme deliverable → stackshift_i_build; anything else → general_task. */
export function workTypeOf(entityType: SpotEntityType, isChecklist: boolean, isProgrammeDeliverable: boolean): WorkType {
  if (entityType === "inbox") return "support_fix";
  if (entityType === "project_deliverable") return isProgrammeDeliverable ? "stackshift_i_build" : "general_task";
  return isChecklist ? "stackshift_i_build" : "general_task";
}

/** R8: a flagged task fails the `has_due_date` line, decided by the system and frozen at draw. */
export const R8_LINE = "has_due_date";
export function autoLines(r8Flagged: boolean, lines: readonly TemplateLine[]): { auto: Record<string, string>; results: Record<string, LineResult> } {
  if (!r8Flagged || !lines.some((l) => l.key === R8_LINE)) return { auto: {}, results: {} };
  return { auto: { [R8_LINE]: "r8_no_due_date" }, results: { [R8_LINE]: "fail" } };
}

/** Null until every line has a result; then true only if every REQUIRED line passed. */
export function itemPassed(lines: readonly TemplateLine[], results: Readonly<Record<string, string | undefined>>): boolean | null {
  if (lines.length === 0 || !lines.every((l) => results[l.key] === "pass" || results[l.key] === "fail")) return null;
  return lines.every((l) => !l.required || results[l.key] === "pass");
}

export function itemState(passed: boolean | null): ItemState {
  return passed === true ? "pass" : passed === false ? "fail" : "to_review";
}

/** True when every line has a result and at least one failed. */
export function hasFailedLine(lines: readonly TemplateLine[], results: Readonly<Record<string, string | undefined>>): boolean {
  return itemPassed(lines, results) !== null && lines.some((l) => results[l.key] === "fail");
}

/** 422 note_required: the last line is marked (all lines have results), a line failed, and there is no note. */
export function noteRequired(lines: readonly TemplateLine[], results: Readonly<Record<string, string | undefined>>, note: string | null | undefined): boolean {
  return hasFailedLine(lines, results) && !(note && note.trim());
}

/** The month locks after due_on: Manila today > due_on (the due date itself is still open). */
export function isLocked(todayManila: string, dueOn: string): boolean {
  return todayManila > dueOn;
}

/** R7: after the lock an unreviewed item counts as a fail; before it, it is pending (left out of the score). */
export type ScoreOutcome = "good" | "missed" | "pending";
export function scoreOutcome(passed: boolean | null, locked: boolean): ScoreOutcome {
  if (passed === true) return "good";
  if (passed === false) return "missed";
  return locked ? "missed" : "pending";
}

export type ReviewerBlock = "own_project" | "own_ticket" | "not_reviewer";

/**
 * D6 (locked rule) + the configurable key: why this viewer cannot mark an item, or null. `member` = a project_members row on the item's project.
 * Task 581: `handled` = the viewer wrote a staff message (reply or internal note, deleted ones included) on the item's Desk thread; Desk items
 * have no project, so this is how "your own work" is blocked for them (migration 230, same rule in spot_check_mark_line).
 */
export function reviewerBlock(role: string | null | undefined, member: boolean, keyGranted: boolean, handled = false): ReviewerBlock | null {
  if (!role || !["pm", "admin", "super_admin"].includes(role) || !keyGranted) return "not_reviewer";
  if (member) return "own_project";
  return handled ? "own_ticket" : null;
}

// ── Dates ────────────────────────────────────────────────────────────────────────────────────────────────────────

const dayMs = 86_400_000;
const toDay = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / dayMs;
const fromDay = (n: number) => new Date(n * dayMs).toISOString().slice(0, 10);

/** `n` business days after a Manila date (Mon–Fri, not a holiday); the start day itself is day 0. */
export function addBusinessDays(start: string, n: number, holidays: ReadonlySet<string> | readonly string[] = []): string {
  const hol = holidays instanceof Set ? holidays : new Set(holidays as readonly string[]);
  let d = toDay(start);
  let left = n;
  while (left > 0) {
    d += 1;
    const dow = new Date(d * dayMs).getUTCDay();
    if (dow !== 0 && dow !== 6 && !hol.has(fromDay(d))) left -= 1;
  }
  return fromDay(d);
}

/** R20: the quarter an instant falls in, in Manila time ("2027-Q1"). */
export function quarterOf(iso: string): string {
  const ymd = manilaDate(iso);
  return `${ymd.slice(0, 4)}-Q${Math.floor((+ymd.slice(5, 7) - 1) / 3) + 1}`;
}
