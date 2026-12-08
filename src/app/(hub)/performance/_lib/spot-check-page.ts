// Task 527 — pure view logic for /performance/spot-checks. No server imports (the page is a client component; spot-check.ts pulls in node:crypto).
// The API (task 525) decides who may mark and what is locked; this file only turns its payload into text and states.

export type LineResult = "pass" | "fail";
export type ItemResult = "pass" | "fail" | "to_review";

export type SpotLine = { key: string; label: string; required: boolean; result: LineResult | null; auto: boolean; auto_reason: string | null };
export type SpotItem = {
  id: string; entity_type: string; entity_id: string; display_id: string | null; title: string; work_type: string; project: string | null; href: string | null;
  can_mark: boolean; blocked_reason: null | "own_project" | "own_ticket" | "not_reviewer"; lines: SpotLine[]; note: string | null; result: ItemResult;
};
export type SpotData = {
  month: string; source_month?: string; quarter?: string | null; drawn: boolean; unavailable?: boolean; drawn_on?: string | null; due_on?: string | null;
  locked?: boolean; total: number; reviewed: number; passing: number; hidden_count: number; items: SpotItem[]; can_review?: boolean;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const RULE_LINE = "An item passes only if every line passes. Items not reviewed by the due date count as failed.";
export const REVIEWER_RULE = "Reviewer: a PM or admin not on the project";
export const NOT_REVIEWER_LINE = "PMs and admins not on the project mark spot-checks.";
export const OWN_PROJECT_LINE = "You're on this project, so another reviewer marks it.";
/** Task 581 — a Desk ticket the viewer replied on or wrote a note on (migration 230). */
export const OWN_TICKET_LINE = "You worked on this ticket, so another reviewer marks it.";
export const NOTE_PENDING_LINE = "Add a note to save";
export const UNAVAILABLE_LINE = "Spot-checks aren't set up yet. They appear here once the spot-check migration is applied.";
export const ALL_HIDDEN_LINE = "This month's sample is from projects you can't open. Another reviewer marks it.";

// ── Months ───────────────────────────────────────────────────────────────────

export const isMonthKey = (v: string | null | undefined): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export function shiftMonth(month: string, delta: number): string {
  const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The month the page opens: a valid `?month=` no later than the current Manila month, else the current month. */
export function clampMonth(param: string | null | undefined, current: string): string {
  return isMonthKey(param) && param <= current ? param : current;
}

/** Previous month always; next month only up to the current one. */
export function monthNav(month: string, current: string): { prev: string; next: string | null } {
  const next = shiftMonth(month, 1);
  return { prev: shiftMonth(month, -1), next: next <= current ? next : null };
}

export const monthLabel = (month: string) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
const monthName = (month: string) => MONTHS[+month.slice(5, 7) - 1];

/** "2027-02-11" → "Feb 11" */
export const shortDate = (ymd: string) => `${MONTHS[+ymd.slice(5, 7) - 1].slice(0, 3)} ${+ymd.slice(8, 10)}`;

/** "2027-Q1" → "Q1 2027"; anything else → null (never guessed). */
export function quarterLabel(key: string | null | undefined): string | null {
  const m = key ? /^(\d{4})-Q([1-4])$/.exec(key) : null;
  return m ? `Q${m[2]} ${m[1]}` : null;
}

// ── Header ───────────────────────────────────────────────────────────────────

export const headerTitle = (month: string) => `Spot-check · ${monthLabel(month)}`;

/** "10 items drawn from January's closed work on Feb 1 · due Feb 11". Dates come from the API; a missing one is left out, not invented. */
export function drawnLine(d: SpotData): string {
  const source = monthName(d.source_month ?? shiftMonth(d.month, -1));
  const parts = [`${d.total} ${d.total === 1 ? "item" : "items"} drawn from ${source}'s closed work${d.drawn_on ? ` on ${shortDate(d.drawn_on)}` : ""}`];
  if (d.due_on) parts.push(`due ${shortDate(d.due_on)}`);
  return parts.join(" · ");
}

export function quarterLine(d: SpotData): string | null {
  const q = quarterLabel(d.quarter);
  return q ? `Counts toward ${q}` : null;
}

export const progressText = (d: Pick<SpotData, "reviewed" | "total" | "passing">) => `${d.reviewed} of ${d.total} reviewed · ${d.passing} passing`;

/** What the header says about who marks. A viewer who can't review sees the developer line. */
export const reviewerLine = (canReview: boolean | undefined) => (canReview ? REVIEWER_RULE : NOT_REVIEWER_LINE);

export type EmptyKind = "unavailable" | "not_drawn" | "all_hidden" | null;
export function emptyKind(d: SpotData): EmptyKind {
  if (d.unavailable) return "unavailable";
  if (!d.drawn) return "not_drawn";
  if (d.items.length === 0 && d.hidden_count > 0) return "all_hidden";
  return null;
}

export function notDrawnLine(month: string, current: string): string {
  if (month < current) return `No spot-check was drawn for ${monthLabel(month)}.`;
  return `No spot-check has been drawn for ${monthLabel(month)}. It is drawn on the 1st of the month from the closed work of the month before.`;
}

export const hiddenLine = (n: number) => `${n} more sampled ${n === 1 ? "item" : "items"} from projects you can't open.`;

// ── Items ────────────────────────────────────────────────────────────────────

/** Null until every line has a result; then pass only if every REQUIRED line passed. Same rule as the database. */
export function resultOf(lines: readonly SpotLine[]): ItemResult {
  if (lines.length === 0 || lines.some((l) => l.result === null)) return "to_review";
  return lines.every((l) => !l.required || l.result === "pass") ? "pass" : "fail";
}

/** What the status pill says. After the lock an unreviewed item reads "Not reviewed · counted as fail" (R7). */
export function pillText(result: ItemResult, locked: boolean): string {
  if (result === "to_review") return locked ? "Not reviewed · counted as fail" : "To review";
  return result === "pass" ? "Pass" : "Fail";
}
export type PillTone = "pass" | "fail" | "todo";
export const pillTone = (result: ItemResult, locked: boolean): PillTone => (result === "pass" ? "pass" : result === "fail" || locked ? "fail" : "todo");

/** editable: toggles on. own_project / own_ticket: toggles shown but disabled, with the reason. readonly: results as text (locked month, or the viewer can't mark). */
export type ItemMode = "editable" | "own_project" | "own_ticket" | "readonly";
export function itemMode(item: Pick<SpotItem, "can_mark" | "blocked_reason">, locked: boolean): ItemMode {
  if (locked) return "readonly";
  if (item.can_mark) return "editable";
  return item.blocked_reason === "own_project" || item.blocked_reason === "own_ticket" ? item.blocked_reason : "readonly";
}

const WORK_TYPE: Record<string, string> = { support_fix: "Support fix", stackshift_i_build: "StackShift I build", general_task: "General task" };
export const workTypeLabel = (t: string) => WORK_TYPE[t] ?? t.replace(/_/g, " ");

const AUTO_REASON: Record<string, string> = { r8_no_due_date: "No due date was set; counts as a process fail" };
export const autoReasonText = (reason: string | null) => (reason && AUTO_REASON[reason]) || "Decided by the system; counts as a fail";

/** A line the system decided (R8) is never a toggle. */
export const lineLocked = (line: SpotLine) => line.auto;

export function setLine(item: SpotItem, key: string, result: LineResult | null): SpotItem {
  const lines = item.lines.map((l) => (l.key === key ? { ...l, result } : l));
  return { ...item, lines, result: resultOf(lines) };
}

export type Pending = Readonly<Record<string, LineResult>>;

/** The lines as the reviewer sees them: saved results with held (unsaved) fails laid over. */
export function withPending(lines: readonly SpotLine[], pending: Pending): SpotLine[] {
  return lines.map((l) => (pending[l.key] ? { ...l, result: pending[l.key] } : l));
}

/** Every line has a result, at least one failed, and there is no note: the database would answer 422 note_required. */
export function noteRequired(lines: readonly SpotLine[], note: string | null | undefined): boolean {
  return resultOf(lines) !== "to_review" && lines.some((l) => l.result === "fail") && !(note && note.trim());
}

export type ClickPlan =
  | { kind: "none" }
  | { kind: "save"; body: { line: string; result: LineResult; note?: string } }
  | { kind: "hold"; pending: Pending };

/**
 * What a Pass / Fail click does. Marking the same value again does nothing. A click that would complete the item with a failed line while
 * the note is empty is held on the page (no request): it is saved with the note, in one PATCH, once the note is written. Anything else saves now.
 */
export function planClick(item: SpotItem, pending: Pending, key: string, result: LineResult, noteDraft: string): ClickPlan {
  const shown = withPending(item.lines, pending).find((l) => l.key === key);
  if (!shown || shown.auto || shown.result === result) return { kind: "none" };
  const nextPending: Record<string, LineResult> = { ...pending };
  delete nextPending[key];
  const saved = item.lines.find((l) => l.key === key)?.result ?? null;
  const next = withPending(item.lines.map((l) => (l.key === key ? { ...l, result } : l)), nextPending);
  // Clicking a held line back to its saved value just drops the hold.
  if (key in pending && saved === result) return { kind: "hold", pending: nextPending };
  if (noteRequired(next, noteDraft)) return { kind: "hold", pending: { ...nextPending, [key]: result } };
  const note = noteDraft.trim();
  return { kind: "save", body: { line: key, result, ...(note && note !== (item.note ?? "").trim() ? { note } : {}) } };
}

/** The Save button next to the note is live when there is something to send. */
export function noteDirty(saved: string | null, draft: string, pending: Pending): boolean {
  return Object.keys(pending).length > 0 || draft.trim() !== (saved ?? "").trim();
}

/** Held fails need a non-empty note to go out. */
export const canSaveNote = (draft: string, pending: Pending) => Object.keys(pending).length === 0 || draft.trim().length > 0;

export const ERROR_TEXT: Record<string, string> = {
  not_reviewer: "Only PMs and admins can mark spot-checks.",
  own_project: OWN_PROJECT_LINE,
  own_ticket: OWN_TICKET_LINE,
  locked: "This month is closed, so it can't be changed.",
  note_required: "A note is required when a line fails: what was missing?",
  not_found: "This item no longer exists.",
  invalid_line: "That line isn't part of this item.",
  invalid_result: "That result isn't valid.",
  auto_line: "The system decided this line; it can't be changed.",
};
export const errorText = (code: string | null | undefined) => (code && ERROR_TEXT[code]) || "Couldn't save. Check your connection and try again.";
