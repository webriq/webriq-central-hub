// Task 640 — the per-ticket part of the SLA facts, pulled out of the all-tickets loader (measures/inbox-facts.ts) so the score and the Desk
// ticket page run the exact same code. Pure: every read (events, rules, holidays, last staff reply, override) is passed in.
import { firstDelivered } from "./ontime";
import { finalClose, pauseMovesDeadline, pausesFromEvents, slaDeadlineFor, type SlaStatusEvent, type SlaUnit, type SlaWindow } from "./sla-deadline";
import { isAutoReply, resolutionTimeForTrial } from "./trial-resolution";
import type { TicketOverride } from "./ticket-override";
import { toSlaSeverity, type SlaSeverity } from "./severity";

export type TicketSlaRow = {
  id: string; ticket_id: string; subject: string; priority: string; status: string; created_at: string; updated_at: string;
  first_response_at: string | null; resolved_at: string | null;
};

export type TicketFacts = {
  id: string;
  ticket_id: string;
  subject: string;
  severity: SlaSeverity;
  status: string;
  created_at: string;
  first_response_at: string | null;
  responseDeadline: string;
  /** Resolution deadline with every pause applied up to the final close (SLA, R9). */
  resolutionDeadline: string;
  /** Resolution deadline with the pauses that began before the FIRST close (on-time, R5, R11). */
  firstCloseDeadline: string;
  firstClose: string | null;
  finalClose: string | null;
  /** Task 600: the real final close (finalClose may be moved back to the last staff reply in the trial); the SLA period test uses this one. */
  realFinalClose: string | null;
  noHistory: boolean;
  /** Task 600: the trial rule moved the resolution time back to the last staff reply (note it on the item). */
  trialResolution: boolean;
  /** Task 601: an admin counted this ticket as Met / on time (trial only). Never set for escalation (no period key). */
  override: TicketOverride | null;
  /** Open ticket whose latest on_hold carries no reason (needs attention). */
  holdWithoutReason: boolean;
};

export type SlaRuleLike = { value: number; unit: SlaUnit };
export type SlaRulesFor = (severity: SlaSeverity, createdAt: string) => { response: SlaRuleLike; resolution: SlaRuleLike; window: SlaWindow };
export type StatusEventRow = SlaStatusEvent & { to_status: string | null };

export type TicketFactsInput = {
  row: TicketSlaRow;
  /** status_events of the ticket, oldest first, as { at, to_status, reason }. */
  events: readonly { at: string; to_status: string | null; reason: string | null }[];
  forTicket: SlaRulesFor;
  holidays: ReadonlySet<string>;
  nowIso: string;
  /** Task 600: last public staff reply (only passed in the trial and for a closed ticket); null = rule skipped. */
  lastReply: string | null;
  override: TicketOverride | null;
};

export function ticketFacts(input: TicketFactsInput): TicketFacts {
  const { row: r, forTicket, holidays, nowIso, lastReply, override } = input;
  const ev: StatusEventRow[] = input.events.map((e) => ({ at: e.at, to: e.to_status, to_status: e.to_status, reason: e.reason }));
  const severity = toSlaSeverity("inbox", r.priority);
  const { response, resolution, window } = forTicket(severity, r.created_at);
  const dl = (value: number, unit: SlaUnit, evs: SlaStatusEvent[]) =>
    // Task 605: calendar-day deadlines (end of the Manila day), behind SLA_DEADLINE_MODE; holidays/window only matter for the old rule.
    slaDeadlineFor({ createdAt: r.created_at, value, unit, holidays, window, pauses: pausesFromEvents(evs, nowIso) });

  const hasHistory = ev.length > 0;
  const closedNow = r.status === "closed";
  const closeByEvents = hasHistory ? finalClose(ev) : null;
  const resolvedFallback = r.resolved_at ?? r.updated_at;
  const noHistory = closedNow && closeByEvents == null;
  const realFinal = closedNow ? (closeByEvents ?? resolvedFallback) : null;
  const realFirst = firstDelivered(ev, "ticket") ?? (noHistory ? resolvedFallback : null);
  // Task 600 (trial): the resolution time is the last public staff reply when that is earlier than the close.
  const final = resolutionTimeForTrial(realFinal, lastReply, r.first_response_at);
  const first = resolutionTimeForTrial(realFirst, lastReply, r.first_response_at);
  const upToFirst = first ? ev.filter((e) => Date.parse(e.at) <= Date.parse(first)) : ev;
  const lastHold = [...ev].reverse().find((e) => e.to === "on_hold");

  return {
    id: r.id, ticket_id: r.ticket_id, subject: r.subject, severity, status: r.status, created_at: r.created_at,
    first_response_at: r.first_response_at,
    responseDeadline: slaDeadlineFor({ createdAt: r.created_at, value: response.value, unit: response.unit, holidays, window }),
    resolutionDeadline: dl(resolution.value, resolution.unit, ev),
    firstCloseDeadline: dl(resolution.value, resolution.unit, upToFirst),
    firstClose: first, finalClose: final, realFinalClose: realFinal, noHistory,
    trialResolution: final !== realFinal || first !== realFirst,
    override,
    holdWithoutReason: r.status === "on_hold" && !!lastHold && !lastHold.reason,
  };
}

/** Task 519 SLA verdict legs, as the SLA measure computes them (measures/sla.ts uses these too). */
export function slaLegs(t: Pick<TicketFacts, "first_response_at" | "responseDeadline" | "finalClose" | "resolutionDeadline">) {
  return {
    responseMet: t.first_response_at != null && Date.parse(t.first_response_at) <= Date.parse(t.responseDeadline),
    resolutionMet: t.finalClose != null && Date.parse(t.finalClose) <= Date.parse(t.resolutionDeadline),
  };
}



export type StaffMessage = { author_type: string; visibility: string; created_at: string; source_meta: Record<string, unknown> | null };

/** The last public, undeleted, non-automatic staff message (the trial rule), from messages the page already loaded. */
export function lastStaffReply(messages: readonly StaffMessage[]): string | null {
  let best: string | null = null;
  for (const m of messages) {
    if (m.author_type !== "staff" || m.visibility !== "public" || isAutoReply(m.source_meta)) continue;
    if (!best || Date.parse(m.created_at) > Date.parse(best)) best = m.created_at;
  }
  return best;
}

/**
 * Task 640: the waiting-on-client hold running right now, if any, and whether it moves the closing deadline. It does only when it started on or before the
 * deadline day in force WITHOUT it (the rule slaDeadlineByDay applies, via pauseMovesDeadline); a hold that started later changes nothing.
 */
export function runningHold(input: { status: string; events: readonly { at: string; to_status: string | null; reason: string | null }[]; createdAt: string; rule: { value: number; unit: SlaUnit }; window: SlaWindow; holidays: ReadonlySet<string>; nowIso: string }): { since: string; moves: boolean } | null {
  const last = input.events[input.events.length - 1];
  if (input.status !== "on_hold" || !last || last.to_status !== "on_hold" || last.reason !== "waiting_on_client") return null;
  // every pause EXCEPT the running one (it is the one that starts at the last event): the deadline in force when the hold began
  const all = input.events.map((e) => ({ at: e.at, to: e.to_status, reason: e.reason }));
  const others = pausesFromEvents(all, input.nowIso).filter(([start]) => start !== last.at);
  const deadline = slaDeadlineFor({ createdAt: input.createdAt, value: input.rule.value, unit: input.rule.unit, holidays: input.holidays, window: input.window, pauses: others });
  return { since: last.at, moves: pauseMovesDeadline(last.at, deadline) };
}
