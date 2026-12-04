// Task 516 — expected values the score lib (task 518, src/lib/scorecard/score.ts) must reproduce.
// Data only: 518's score.check.ts imports these and asserts each one. Source: spec "Scoring" table + deck slides 7–10.
// Compare with round1(points) === expected (one decimal, as displayed). No peso values: the Hub never shows payout (D8).
// Rule questions are settled (R1–R15, spec 2026-12-03; slaDeadline definition agreed by Backend and Orchestrator).
// If a rule changes, change the fixture (not the lib).

export type MeasureKey = "ontime" | "sla" | "firstpass" | "rework" | "process" | "improve";

/** good = on time / met / accepted / reworked / passed / verified; total = denominator (unused for improve). */
export type PointsFixture = { id: string; measure: MeasureKey; good: number; total: number; points: number; note: string; open?: string };

export const POINTS_FIXTURES: PointsFixture[] = [
  // Deck: on-time, 20 deliveries, target 90% = 18
  { id: "deck-ontime-0-late", measure: "ontime", good: 20, total: 20, points: 30, note: "0 late" },
  { id: "deck-ontime-1-late", measure: "ontime", good: 19, total: 20, points: 30, note: "1 late, over target, capped" },
  { id: "deck-ontime-2-late", measure: "ontime", good: 18, total: 20, points: 30, note: "2 late = exactly target" },
  { id: "deck-ontime-3-late", measure: "ontime", good: 17, total: 20, points: 28.3, note: "17 ÷ 18 × 30" },
  { id: "deck-ontime-4-late", measure: "ontime", good: 16, total: 20, points: 26.7, note: "16 ÷ 18 × 30 (slide 7)" },
  { id: "deck-ontime-5-late", measure: "ontime", good: 15, total: 20, points: 25, note: "15 ÷ 18 × 30" },
  // Deck: rework, 40 deliverables, 10% allowed = 4 (lower is better)
  { id: "deck-rework-4", measure: "rework", good: 4, total: 40, points: 10, note: "at the limit" },
  { id: "deck-rework-5", measure: "rework", good: 5, total: 40, points: 8, note: "4 ÷ 5 × 10 (slide 8)" },
  { id: "deck-rework-6", measure: "rework", good: 6, total: 40, points: 6.7, note: "4 ÷ 6 × 10" },
  { id: "deck-rework-8", measure: "rework", good: 8, total: 40, points: 5, note: "4 ÷ 8 × 10" },
  // Other measures at and under target
  { id: "sla-at-target", measure: "sla", good: 95, total: 100, points: 20, note: "95% = target" },
  { id: "sla-short", measure: "sla", good: 90, total: 100, points: 18.9, note: "90 ÷ 95 × 20" },
  { id: "firstpass-short", measure: "firstpass", good: 34, total: 40, points: 18.9, note: "34 ÷ 36 × 20" },
  { id: "process-8-of-10", measure: "process", good: 8, total: 10, points: 8.9, note: "8 ÷ 9 × 10" },
  { id: "improve-3", measure: "improve", good: 3, total: 0, points: 10, note: "3 of 3" },
  { id: "improve-4", measure: "improve", good: 4, total: 0, points: 10, note: "over target, capped" },
  { id: "improve-1", measure: "improve", good: 1, total: 0, points: 3.3, note: "1 ÷ 3 × 10" },
  // Edge: zero items in the quarter (decision D7: full points, labelled "nothing due")
  { id: "d7-ontime-none-due", measure: "ontime", good: 0, total: 0, points: 30, note: "D7, no divide-by-zero" },
  { id: "d7-sla-no-tickets", measure: "sla", good: 0, total: 0, points: 20, note: "D7" },
  { id: "d7-firstpass-no-outcomes", measure: "firstpass", good: 0, total: 0, points: 20, note: "D7; also when every outcome is 'new request'" },
  { id: "d7-rework-no-deliverables", measure: "rework", good: 0, total: 0, points: 10, note: "D7" },
  { id: "d7-process-empty-sample", measure: "process", good: 0, total: 0, points: 10, note: "D7" },
  { id: "improve-zero-is-zero", measure: "improve", good: 0, total: 0, points: 0, note: "NOT D7: the target is an absolute count, nothing verified = 0" },
  // Edge: zero rework with work delivered
  { id: "rework-zero-of-40", measure: "rework", good: 0, total: 40, points: 10, note: "0 reworked = 10, no divide-by-zero" },
  { id: "rework-1-of-3", measure: "rework", good: 1, total: 3, points: 3, note: "allowed 0.3 ÷ 1 × 10; small quarters punish one rework hard" },
];

/** Team score (0–100, one decimal) → "Below 70" state. The Hub shows no payout, pool or peso amounts (D8). */
export const BELOW_70_FIXTURES: { id: string; score: number; below70: boolean }[] = [
  { id: "deck-93.7", score: 93.7, below70: false },
  { id: "deck-86", score: 86, below70: false },
  { id: "exactly-70", score: 70, below70: false },
  { id: "69.9", score: 69.9, below70: true },
  { id: "zero", score: 0, below70: true },
];

/** Sum the six measures UNROUNDED, then round to one decimal once (approved). The 70 minimum reads that rounded score (R4). */
export const TOTAL_FIXTURES: { id: string; points: Record<MeasureKey, number>; score: number; below70: boolean; open?: string }[] = [
  {
    id: "prototype-stable", // 16/20, 96/100, 34/40, 5 of 40 reworked, 9/10, 3 verified
    points: { ontime: 80 / 3, sla: 20, firstpass: 170 / 9, rework: 8, process: 10, improve: 10 },
    score: 93.6,
    below70: false,
  },
  {
    id: "rounding-order", // 16/20, 95/100, 34/40, 0 reworked, 8/10, 3 verified
    points: { ontime: 80 / 3, sla: 20, firstpass: 170 / 9, rework: 10, process: 80 / 9, improve: 10 },
    score: 94.4, // raw 94.44; summing the displayed 26.7 + 18.9 + 8.9 … would wrongly give 94.5
    below70: false,
  },
  {
    id: "rounds-up-to-70",
    points: { ontime: 20, sla: 15, firstpass: 14.98, rework: 5, process: 5, improve: 10 }, // raw 69.98
    score: 70,
    below70: false,
    // R4: the displayed score decides, so raw 69.98 is not "Below 70"
  },
];

/** On-time items (D1, revised 2026-12-03): every task with a due date, every programme deliverable with a due date, the 14 Phase 1
 * checklist tasks (each due on Phase 1's committed date) and inbox tickets (D2). Phases and handover are not items.
 * On time if the FIRST completion / delivery to the client (R5; Manila date) ≤ committed date; later reopen-and-redo is ignored.
 * committed = baseline + approved excused extensions logged on or before the deadline date (R6). A date move with no
 * reason (reason null) never moves the committed date. Subtasks: R17, see SUBTASK_FIXTURES. */
/** recordedOn: Manila date, or Manila date-time where the minute matters (R6 edge). */
export type Extension = { newDate: string; reason: "scope_change" | "client_delay" | "internal" | null; recordedOn: string; approved: boolean };
export type OnTimeKind = "task" | "deliverable" | "checklist";
export const ONTIME_ITEM_FIXTURES: { id: string; kind?: OnTimeKind; baseline: string; extensions: Extension[]; firstDeliveredOn: string | null; finalAcceptedOn?: string; redoneOn?: string; quarterEndedOn?: string; onTime: boolean; note?: string }[] = [
  { id: "delivered-on-deadline-day", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-15", onTime: true },
  { id: "delivered-day-after", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-16", onTime: false },
  { id: "excused-logged-before", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-12", approved: true }], firstDeliveredOn: "2027-01-20", onTime: true },
  { id: "extension-logged-after-deadline", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-18", approved: true }], firstDeliveredOn: "2027-01-20", onTime: false },
  { id: "extension-logged-on-deadline-day", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "scope_change", recordedOn: "2027-01-15", approved: true }], firstDeliveredOn: "2027-01-20", onTime: true }, // R6: any time that Manila date counts as before
  { id: "r6-logged-2359-deadline-day", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-15T23:59", approved: true }], firstDeliveredOn: "2027-01-20", onTime: true }, // = 15:59Z
  { id: "r6-logged-0001-next-day", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-16T00:01", approved: true }], firstDeliveredOn: "2027-01-20", onTime: false }, // = 01-15T16:01Z: a UTC-date bug would excuse it
  { id: "internal-reason-never-excuses", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "internal", recordedOn: "2027-01-10", approved: true }], firstDeliveredOn: "2027-01-20", onTime: false },
  { id: "pending-extension-not-applied", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-10", approved: false }], firstDeliveredOn: "2027-01-20", onTime: false },
  { id: "two-excused-extensions-chain", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-10", approved: true }, { newDate: "2027-01-29", reason: "scope_change", recordedOn: "2027-01-20", approved: true }], firstDeliveredOn: "2027-01-28", onTime: true },
  { id: "second-extension-after-moved-deadline", baseline: "2027-01-15", extensions: [{ newDate: "2027-01-22", reason: "client_delay", recordedOn: "2027-01-10", approved: true }, { newDate: "2027-01-29", reason: "scope_change", recordedOn: "2027-01-25", approved: true }], firstDeliveredOn: "2027-01-28", onTime: false },
  { id: "rework-judged-on-first-delivery", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-14", finalAcceptedOn: "2027-01-21", onTime: true }, // R5: rework doesn't also make it late
  { id: "late-first-delivery-then-accepted", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-18", finalAcceptedOn: "2027-01-18", onTime: false },
  // D1 revised: tasks reopened, checklist tasks, deliverables
  { id: "task-late-reopened-redone", kind: "task", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-18", redoneOn: "2027-01-25", onTime: false, note: "first completion was late; the redo doesn't change it" },
  { id: "task-on-time-reopened-redone-late", kind: "task", baseline: "2027-01-15", extensions: [], firstDeliveredOn: "2027-01-14", redoneOn: "2027-01-20", onTime: true, note: "first completion on time; reopening doesn't make it late" },
  { id: "checklist-done-on-phase1-date", kind: "checklist", baseline: "2027-01-29", extensions: [], firstDeliveredOn: "2027-01-29", onTime: true, note: "baseline = Phase 1's committed date" },
  { id: "checklist-done-after-phase1-date", kind: "checklist", baseline: "2027-01-29", extensions: [], firstDeliveredOn: "2027-01-30", onTime: false, note: "" },
  { id: "deliverable-moved-without-reason", kind: "deliverable", baseline: "2027-02-12", extensions: [{ newDate: "2027-02-19", reason: null, recordedOn: "2027-02-08", approved: false }], firstDeliveredOn: "2027-02-17", onTime: false, note: "a log-only move (reason null) never moves the committed date: judged against Feb 12" },
  { id: "not-delivered-by-quarter-end", baseline: "2027-03-26", extensions: [], firstDeliveredOn: null, quarterEndedOn: "2027-03-31", onTime: false },
];

/** Expected values for 519's slaDeadline(createdAt, value, unit, holidays). Times are Asia/Manila local.
 * Policy (513, R1): critical 60 / 240 window_minutes; high 240 window_minutes / 1 business_days; normal 1 / 3 business_days;
 * low 1 / 5 business_days. window_minutes count only inside 07:00–19:00 Mon–Fri, hr_holidays skipped.
 * business_days (final, Backend + Orchestrator): B(t) = business time up to t (wall clock Mon–Fri, not hr_holidays, 24h/day);
 * due = B⁻¹(B(created) + N × 24h + Σ paused/closed business time). Created on a weekend/holiday = received 00:00 next business day. */
export type SlaUnit = "window_minutes" | "business_days";
export const SLA_DEADLINE_FIXTURES: { id: string; createdAt: string; value: number; unit: SlaUnit; holidays?: string[]; pauses?: [string, string][]; due: string; note: string }[] = [
  // created inside the window
  { id: "inside-critical-response", createdAt: "2027-01-11T09:00", value: 60, unit: "window_minutes", due: "2027-01-11T10:00", note: "Mon" },
  { id: "inside-critical-resolution", createdAt: "2027-01-11T09:00", value: 240, unit: "window_minutes", due: "2027-01-11T13:00", note: "" },
  { id: "inside-normal-response", createdAt: "2027-01-11T09:00", value: 1, unit: "business_days", due: "2027-01-12T09:00", note: "same time next business day" },
  { id: "inside-normal-resolution", createdAt: "2027-01-11T09:00", value: 3, unit: "business_days", due: "2027-01-14T09:00", note: "" },
  // window edges
  { id: "1830-critical-response", createdAt: "2027-01-11T18:30", value: 60, unit: "window_minutes", due: "2027-01-12T07:30", note: "30 min left Mon, 30 min Tue (Backend's example)" },
  { id: "1830-high-response", createdAt: "2027-01-11T18:30", value: 240, unit: "window_minutes", due: "2027-01-12T10:30", note: "30 min Mon + 210 min Tue" },
  { id: "at-1900-critical-response", createdAt: "2027-01-11T19:00", value: 60, unit: "window_minutes", due: "2027-01-12T08:00", note: "19:00 is outside the window" },
  { id: "before-0700-critical-response", createdAt: "2027-01-11T06:30", value: 60, unit: "window_minutes", due: "2027-01-11T08:00", note: "clock starts 07:00" },
  // created after 19:00, both units
  { id: "after-1900-window-minutes", createdAt: "2027-01-11T20:00", value: 60, unit: "window_minutes", due: "2027-01-12T08:00", note: "" },
  { id: "after-1900-business-days", createdAt: "2027-01-11T20:00", value: 1, unit: "business_days", due: "2027-01-12T20:00", note: "keeps 20:00; 720 window minutes would wrongly give Tue 19:00" },
  // Friday
  { id: "friday-2200-business-day", createdAt: "2027-01-08T22:00", value: 1, unit: "business_days", due: "2027-01-11T22:00", note: "Backend's example: Fri 22:00 → Mon 22:00" },
  { id: "friday-1830-window-minutes", createdAt: "2027-01-08T18:30", value: 60, unit: "window_minutes", due: "2027-01-11T07:30", note: "weekend skipped" },
  { id: "low-5-business-days-from-friday", createdAt: "2027-01-08T14:00", value: 5, unit: "business_days", due: "2027-01-15T14:00", note: "" },
  // weekend creation
  { id: "saturday-window-minutes", createdAt: "2027-01-09T10:00", value: 60, unit: "window_minutes", due: "2027-01-11T08:00", note: "" },
  { id: "saturday-business-day", createdAt: "2027-01-09T10:00", value: 1, unit: "business_days", due: "2027-01-12T00:00", note: "received Mon 00:00, + 24h business time" },
  // real 2026 year-end holidays (hr_holidays: Dec 24–25, Dec 30–Jan 1)
  { id: "dec23-1830-critical-response", createdAt: "2026-12-23T18:30", value: 60, unit: "window_minutes", holidays: ["2026-12-24", "2026-12-25", "2026-12-30", "2026-12-31", "2027-01-01"], due: "2026-12-28T07:30", note: "30 min Wed, rest Mon after Christmas" },
  { id: "dec23-normal-response", createdAt: "2026-12-23T10:00", value: 1, unit: "business_days", holidays: ["2026-12-24", "2026-12-25", "2026-12-30", "2026-12-31", "2027-01-01"], due: "2026-12-28T10:00", note: "" },
  { id: "created-on-christmas-eve", createdAt: "2026-12-24T10:00", value: 1, unit: "business_days", holidays: ["2026-12-24", "2026-12-25", "2026-12-30", "2026-12-31", "2027-01-01"], due: "2026-12-29T00:00", note: "received Mon Dec 28 00:00" },
  { id: "low-5-days-over-new-year", createdAt: "2026-12-28T14:00", value: 5, unit: "business_days", holidays: ["2026-12-24", "2026-12-25", "2026-12-30", "2026-12-31", "2027-01-01"], due: "2027-01-07T14:00", note: "skips Dec 30–Jan 1 and the weekend" },
  // monotonicity: a later creation never gets an earlier deadline
  { id: "monotonic-friday-2300", createdAt: "2027-01-08T23:00", value: 1, unit: "business_days", due: "2027-01-11T23:00", note: "" },
  { id: "monotonic-saturday-0100", createdAt: "2027-01-09T01:00", value: 1, unit: "business_days", due: "2027-01-12T00:00", note: "after Fri 23:00 → due after Mon 23:00" },
  // pauses / closed gaps extend business_days deadlines by the business time they cover
  { id: "pause-mon-to-tue", createdAt: "2027-01-11T15:00", value: 1, unit: "business_days", pauses: [["2027-01-11T15:00", "2027-01-12T11:00"]], due: "2027-01-13T11:00", note: "pause adds 20h: Tue 15:00 → Wed 11:00" },
  { id: "pause-fri-to-mon", createdAt: "2027-01-08T15:00", value: 1, unit: "business_days", pauses: [["2027-01-08T15:00", "2027-01-11T11:00"]], due: "2027-01-12T11:00", note: "Fri 15–24 + Mon 0–11 = 20h; weekend adds nothing: Mon 15:00 → Tue 11:00" },
  // before a holiday (synthetic Fri 2027-01-15)
  { id: "before-holiday-business-day", createdAt: "2027-01-14T10:00", value: 1, unit: "business_days", holidays: ["2027-01-15"], due: "2027-01-18T10:00", note: "" },
  { id: "before-holiday-window-minutes", createdAt: "2027-01-14T18:30", value: 60, unit: "window_minutes", holidays: ["2027-01-15"], due: "2027-01-18T07:30", note: "" },
  { id: "low-5-business-days-over-holiday", createdAt: "2027-01-08T14:00", value: 5, unit: "business_days", holidays: ["2027-01-15"], due: "2027-01-18T14:00", note: "" },
];

/** D12: on_hold needs a reason (task 533; 513 O2 lists waiting_on_client | third_party | internal_blocker). Only waiting_on_client pauses. */
export type HoldReason = "waiting_on_client" | "third_party" | "internal_blocker";
/** Status timelines on inbox, Critical resolution (240 window_minutes) so the result is fully decided. usedHours = window time counted. */
export const SLA_TICKET_FIXTURES: { id: string; events: { at: string; to: "open" | "on_hold" | "escalated" | "closed"; reason?: HoldReason }[]; usedHours: number; wrongIfHours: number; met: boolean; due?: string; note: string }[] = [
  {
    id: "reopened-resumes-not-restarts",
    events: [{ at: "2027-01-11T09:00", to: "open" }, { at: "2027-01-11T10:00", to: "closed" }, { at: "2027-01-12T09:00", to: "open" }, { at: "2027-01-12T11:30", to: "closed" }],
    usedHours: 3.5, wrongIfHours: 14.5, met: true, note: "R9: closed Mon 10:00 → Tue 09:00 doesn't count; created→final close would miss",
  },
  {
    id: "reopened-resume-pushes-over",
    events: [{ at: "2027-01-11T09:00", to: "open" }, { at: "2027-01-11T12:00", to: "closed" }, { at: "2027-01-11T15:00", to: "open" }, { at: "2027-01-11T16:30", to: "closed" }],
    usedHours: 4.5, wrongIfHours: 1.5, met: false, note: "3h + 1.5h; restarting at reopen would wrongly pass",
  },
  {
    id: "waiting-on-client-paused",
    events: [{ at: "2027-01-11T09:00", to: "open" }, { at: "2027-01-11T10:00", to: "on_hold", reason: "waiting_on_client" }, { at: "2027-01-12T08:00", to: "open" }, { at: "2027-01-12T10:30", to: "closed" }],
    usedHours: 3.5, wrongIfHours: 13.5, met: true, note: "D12",
  },
  {
    id: "internal-blocker-not-paused",
    events: [{ at: "2027-01-11T09:00", to: "open" }, { at: "2027-01-11T10:00", to: "on_hold", reason: "internal_blocker" }, { at: "2027-01-12T08:00", to: "open" }, { at: "2027-01-12T10:30", to: "closed" }],
    usedHours: 13.5, wrongIfHours: 3.5, met: false, note: "D12: same timeline; Mon 09–19 + Tue 07–10:30",
  },
  {
    id: "hold-without-reason-not-paused",
    events: [{ at: "2027-01-11T09:00", to: "open" }, { at: "2027-01-11T10:00", to: "on_hold" }, { at: "2027-01-12T08:00", to: "open" }, { at: "2027-01-12T10:30", to: "closed" }],
    usedHours: 13.5, wrongIfHours: 3.5, met: false, note: "513 O2: Desk-polled / pre-533 holds with no reason never pause",
  },
  {
    id: "pause-spans-window-boundary",
    events: [{ at: "2027-01-11T16:00", to: "open" }, { at: "2027-01-11T18:00", to: "on_hold", reason: "waiting_on_client" }, { at: "2027-01-12T08:00", to: "open" }],
    usedHours: 2, wrongIfHours: 4, met: true, due: "2027-01-12T10:00",
    note: "pause covers Mon 18–19 and Tue 07–08: due moves from Tue 08:00 (no pause) to Tue 10:00",
  },
];

/** D2 (both measures): every inbox ticket also counts toward on-time, against its resolution deadline.
 * Quarter: 10 tasks and deliverables (8 on time) + 10 inbox tickets; SLA counts the same 10 tickets. One ticket changes between rows. */
export const D2_DOUBLE_EFFECT_FIXTURES: { id: string; ticket: string; ontime: { good: number; total: number; points: number }; sla: { good: number; total: number; points: number }; note: string }[] = [
  { id: "ticket-resolved-on-time", ticket: "response and resolution within target", ontime: { good: 18, total: 20, points: 30 }, sla: { good: 10, total: 10, points: 20 }, note: "baseline: 8 + 10 on time = target" },
  { id: "ticket-resolved-late", ticket: "resolution late", ontime: { good: 17, total: 20, points: 28.3 }, sla: { good: 9, total: 10, points: 18.9 }, note: "one late ticket loses points in BOTH measures (accepted double effect)" },
  { id: "ticket-response-late-only", ticket: "first response late, resolution on time", ontime: { good: 18, total: 20, points: 30 }, sla: { good: 9, total: 10, points: 18.9 }, note: "response leg is SLA-only; on-time reads the resolution deadline" },
];

/** D1 (revised): which rows are on-time items. Non-programme deliverables are task groups whose tasks already count,
 * so counting the group would count the work twice. Subtasks: R17, see SUBTASK_FIXTURES. */
export const ONTIME_INCLUSION_FIXTURES: { id: string; table: "tasks" | "project_deliverables" | "project_phases" | "inbox"; source?: "programme" | "manual" | "zoho_import"; kind?: "task" | "checklist"; hasDueDate: boolean; counted: boolean; note: string }[] = [
  { id: "programme-deliverable", table: "project_deliverables", source: "programme", hasDueDate: true, counted: true, note: "" },
  { id: "manual-deliverable-not-counted", table: "project_deliverables", source: "manual", hasDueDate: true, counted: false, note: "task group; its tasks count instead" },
  { id: "zoho-import-deliverable-not-counted", table: "project_deliverables", source: "zoho_import", hasDueDate: true, counted: false, note: "task group" },
  { id: "task-with-due-date", table: "tasks", kind: "task", hasDueDate: true, counted: true, note: "" },
  { id: "task-without-due-date", table: "tasks", kind: "task", hasDueDate: false, counted: false, note: "R8: flagged for the process spot-check instead" },
  { id: "phase1-checklist-task", table: "tasks", kind: "checklist", hasDueDate: true, counted: true, note: "due on Phase 1's committed date" },
  { id: "phase-not-counted", table: "project_phases", source: "programme", hasDueDate: true, counted: false, note: "phases and handover are no longer items" },
  { id: "inbox-ticket", table: "inbox", hasDueDate: true, counted: true, note: "D2: committed = resolution deadline" },
];

/** R17: the lowest dated level counts. A task is an item if it has a due date and no dated task anywhere below it;
 * an undated subtask is ignored and its dated parent counts. R8 flags only LEAVES (tasks with no subtasks) that have no date
 * and no dated ancestor: flags mirror items one-to-one, so a parent never weighs more than its work items (Orchestrator, R17). */
export type TaskNode = { id: string; due?: string; children?: TaskNode[] };
export const SUBTASK_FIXTURES: { id: string; tree: TaskNode; items: string[]; r8Flagged: string[]; note: string }[] = [
  { id: "parent-two-dated-subtasks", tree: { id: "P", due: "2027-01-29", children: [{ id: "A", due: "2027-01-20" }, { id: "B", due: "2027-01-27" }] }, items: ["A", "B"], r8Flagged: [], note: "2 items; the parent is judged through them" },
  { id: "parent-only-undated-subtasks", tree: { id: "P", due: "2027-01-29", children: [{ id: "A" }, { id: "B" }] }, items: ["P"], r8Flagged: [], note: "1 item; undated subtasks ignored" },
  { id: "parent-mixed-subtasks", tree: { id: "P", due: "2027-01-29", children: [{ id: "A", due: "2027-01-20" }, { id: "B" }] }, items: ["A"], r8Flagged: [], note: "only the dated subtask; B ignored, not flagged" },
  { id: "undated-parent-dated-subtask", tree: { id: "P", children: [{ id: "A", due: "2027-01-20" }] }, items: ["A"], r8Flagged: [], note: "parent isn't flagged: its chain has a date" },
  { id: "nested-grandchild-through-undated-child", tree: { id: "P", due: "2027-01-29", children: [{ id: "C", children: [{ id: "G", due: "2027-01-22" }] }] }, items: ["G"], r8Flagged: [], note: "lowest dated level is the grandchild" },
  { id: "nested-all-dated", tree: { id: "P", due: "2027-01-29", children: [{ id: "C", due: "2027-01-25", children: [{ id: "G", due: "2027-01-22" }] }] }, items: ["G"], r8Flagged: [], note: "neither P nor C counts" },
  { id: "chain-with-no-dates", tree: { id: "P", children: [{ id: "A" }, { id: "B" }] }, items: [], r8Flagged: ["A", "B"], note: "R8: the leaves are flagged, not the parent" },
  { id: "single-undated-task", tree: { id: "T" }, items: [], r8Flagged: ["T"], note: "a one-task chain gives exactly one flag" },
  { id: "undated-parent-mixed-leaves", tree: { id: "P", children: [{ id: "A", due: "2027-01-20" }, { id: "B" }] }, items: ["A"], r8Flagged: ["B"], note: "B would be an item if dated and has no dated ancestor, so it is flagged" },
];

/** R18 + D15: expected values for 518's pure periodFor(now). now is UTC; boundaries are Manila midnight (UTC+8).
 * newQuarterDay = first Manila day of a quarter: the "since yesterday" delta is hidden and "New quarter" shown. */
export const PERIOD_FIXTURES: { id: string; now: string; kind: "none" | "trial" | "quarter"; label: string; start: string; end: string; newQuarterDay: boolean }[] = [
  { id: "before-trial", now: "2026-11-30T15:59:00Z", kind: "none", label: "", start: "", end: "", newQuarterDay: false },
  { id: "trial-dec-1-manila", now: "2026-11-30T16:05:00Z", kind: "trial", label: "Trial · December 2026", start: "2026-12-01", end: "2026-12-31", newQuarterDay: false },
  { id: "trial-mid-december", now: "2026-12-15T03:00:00Z", kind: "trial", label: "Trial · December 2026", start: "2026-12-01", end: "2026-12-31", newQuarterDay: false },
  { id: "trial-last-minutes", now: "2026-12-31T15:55:00Z", kind: "trial", label: "Trial · December 2026", start: "2026-12-01", end: "2026-12-31", newQuarterDay: false },
  { id: "q1-just-after-switch", now: "2026-12-31T16:05:00Z", kind: "quarter", label: "Q1 2027", start: "2027-01-01", end: "2027-03-31", newQuarterDay: true },
  { id: "q1-second-day", now: "2027-01-01T16:00:00Z", kind: "quarter", label: "Q1 2027", start: "2027-01-01", end: "2027-03-31", newQuarterDay: false },
  { id: "q1-last-second", now: "2027-03-31T15:59:59Z", kind: "quarter", label: "Q1 2027", start: "2027-01-01", end: "2027-03-31", newQuarterDay: false },
  { id: "q2-first-instant", now: "2027-03-31T16:00:00Z", kind: "quarter", label: "Q2 2027", start: "2027-04-01", end: "2027-06-30", newQuarterDay: true },
];

/** D15 + 518 quarterPhase(period, now, holidays): provisional for 5 business days after quarter end (Manila), freezing at
 * 23:59:59 Manila on the 5th; final after. Holidays here are synthetic unless noted. */
export const QUARTER_PHASE_FIXTURES: { id: string; period: string; now: string; holidays: string[]; phase: "trial" | "in_progress" | "provisional" | "final"; provisionalUntil?: string; note: string }[] = [
  { id: "trial-december", period: "trial-2026-12", now: "2026-12-15T03:00:00Z", holidays: [], phase: "trial", note: "" },
  { id: "q1-in-progress", period: "2027-Q1", now: "2027-02-10T03:00:00Z", holidays: [], phase: "in_progress", note: "" },
  { id: "q1-provisional-last-minute", period: "2027-Q1", now: "2027-04-07T15:59:00Z", holidays: [], phase: "provisional", provisionalUntil: "2027-04-07", note: "Apr 1, 2, 5, 6, 7; 23:59 Manila" },
  { id: "q1-final-after-freeze", period: "2027-Q1", now: "2027-04-07T16:00:00Z", holidays: [], phase: "final", note: "Apr 8 00:00 Manila" },
  { id: "q1-holidays-apr-1-2-apr-8-still-provisional", period: "2027-Q1", now: "2027-04-08T03:00:00Z", holidays: ["2027-04-01", "2027-04-02"], phase: "provisional", provisionalUntil: "2027-04-09", note: "window Apr 5–9; NOT final on Apr 8" },
  { id: "q1-holidays-apr-1-2-final", period: "2027-Q1", now: "2027-04-09T16:00:00Z", holidays: ["2027-04-01", "2027-04-02"], phase: "final", note: "Apr 10 00:00 Manila" },
];

/** D6 + R14, 525 sampleSize(population): all of it below 10, else max(10, ceil(10%)). */
export const SAMPLE_SIZE_FIXTURES: { population: number; sample: number }[] = [
  { population: 0, sample: 0 }, { population: 7, sample: 7 }, { population: 9, sample: 9 }, { population: 10, sample: 10 },
  { population: 99, sample: 10 }, { population: 100, sample: 10 }, { population: 101, sample: 11 }, { population: 250, sample: 25 },
];

/** R20: a spot-check counts in the quarter it is DRAWN (not the month it samples). */
export const SPOT_CHECK_QUARTER_FIXTURES: { drawnOn: string; samplesMonth: string; quarter: string }[] = [
  { drawnOn: "2027-01-01", samplesMonth: "2026-12", quarter: "2027-Q1" },
  { drawnOn: "2027-02-01", samplesMonth: "2027-01", quarter: "2027-Q1" },
  { drawnOn: "2027-03-01", samplesMonth: "2027-02", quarter: "2027-Q1" },
  { drawnOn: "2027-04-01", samplesMonth: "2027-03", quarter: "2027-Q2" },
];
