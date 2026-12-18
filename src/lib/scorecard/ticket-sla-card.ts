// Task 640 — what the Desk ticket page shows for a ticket's SLA: pure view model over the shared facts (ticket-sla.ts). No server imports.
import { manilaDate } from "./deadline";
import { slaCalendarDays, type SlaUnit } from "./sla-deadline";
import { slaLegs, type TicketFacts } from "./ticket-sla";
import { overrideNote } from "./ticket-override";
import { SLA_SEVERITY_LABEL, daysText } from "./sla-versions";
import { quarterLabel } from "./project-scope";

export type LegState = "met" | "missed" | "due_today" | "due_in" | "overdue";
export type Leg = { dueDate: string; state: LegState; days: number; text: string };

/** Task 640: the card's wording of the 600 rule (the measure keeps its own TRIAL_RESOLUTION_NOTE). */
export const TRIAL_NOTE = "Closed counted at the last staff reply (December trial rule).";

const DAY = 86_400_000;
const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);
const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** One leg: done (met / missed by the same comparison the score uses) or open (due today / in N days / overdue by N days, on Manila dates). */
export function legOf(dueIso: string, done: boolean, met: boolean, nowIso: string): Leg {
  const dueDate = manilaDate(dueIso);
  if (done) return { dueDate, state: met ? "met" : "missed", days: 0, text: met ? "Met" : "Missed" };
  const d = dayDiff(dueDate, manilaDate(nowIso));
  if (d === 0) return { dueDate, state: "due_today", days: 0, text: "Due today" };
  if (d > 0) return { dueDate, state: "due_in", days: d, text: `Due in ${plural(d)}` };
  return { dueDate, state: "overdue", days: -d, text: `Overdue by ${plural(-d)}` };
}

export type NotCounted = "not_a_ticket" | "deleted" | "test" | "outside_projects";
const NOT_COUNTED_TEXT: Record<NotCounted, string> = {
  not_a_ticket: "tagged as not a ticket (for example spam or marketing)",
  deleted: "the ticket is deleted",
  test: "test data",
  outside_projects: "its customer has no project in Projects that count",
};

/** Task 640 (Allen): admins, super admins and PMs see the override and why a ticket isn't counted; everyone else sees only the verdict. */
export const SLA_DETAIL_ROLES: readonly string[] = ["admin", "super_admin", "pm"];
export const seesSlaDetail = (role: string | null | undefined): boolean => !!role && SLA_DETAIL_ROLES.includes(role);

/**
 * What the page hands the browser. The server builds it from the viewer's role, so a developer's props never carry the override, who set it, its
 * note or the reason a ticket isn't counted.
 */
export type SlaView =
  | { kind: "unavailable" }
  | { kind: "not_counted"; text: string }
  | { kind: "met_only" }
  | {
      kind: "deadlines";
      severityLabel: string;
      replyDays: string;
      closeDays: string;
      reply: Leg;
      close: Leg;
      /** A waiting-on-client hold running now: its Manila start date, and whether it moves the closing deadline (only when it began on or before the due day). */
      hold: { sinceDate: string; moves: boolean } | null;
      trialNote: string | null;
      /** Managers only. */
      overrideText: string | null;
      /** Managers only (Team Performance is management-only): the SLA measure page. */
      slaHref: string | null;
      /** Managers only: the quarter the ticket is counted in (null when none applies). */
      quarterNote: string | null;
    };

export const UNAVAILABLE_VIEW: SlaView = { kind: "unavailable" };

export function notCountedView(reason: NotCounted, role: string | null | undefined, quarterKey: string | null): SlaView {
  if (!seesSlaDetail(role)) return { kind: "not_counted", text: "Not counted for SLA" };
  const why = reason === "outside_projects" ? `project not in Projects that count${quarterKey ? ` for ${quarterLabel(quarterKey)}` : ""}` : NOT_COUNTED_TEXT[reason];
  return { kind: "not_counted", text: `Not counted for SLA: ${why}` };
}

export type SlaCard = Extract<SlaView, { kind: "deadlines" }> & { hasOverride: boolean };

export type CardInput = {
  facts: TicketFacts;
  nowIso: string;
  /** Days in force at creation, from the same rules the facts used. */
  replyValue: number; replyUnit: SlaUnit; closeValue: number; closeUnit: SlaUnit;
  /** From runningHold(): the hold running now, if any. */
  hold: { since: string; moves: boolean } | null;
};

/**
 * The Manila date the ticket is counted in picks the quarter whose project list and trial rules apply: the date of its final close when closed,
 * otherwise the date of its resolution deadline (the same quarter the SLA measure counts it in).
 */
export function quarterDateOf(t: Pick<TicketFacts, "realFinalClose" | "finalClose" | "resolutionDeadline">): string {
  return manilaDate(t.realFinalClose ?? t.finalClose ?? t.resolutionDeadline);
}

export function buildCard({ facts: t, nowIso, replyValue, replyUnit, closeValue, closeUnit, hold }: CardInput, quarterKey: string | null): SlaCard {
  const { responseMet, resolutionMet } = slaLegs(t);
  return {
    kind: "deadlines", hasOverride: !!t.override,
    severityLabel: SLA_SEVERITY_LABEL[t.severity],
    replyDays: daysText(slaCalendarDays(replyValue, replyUnit)), closeDays: daysText(slaCalendarDays(closeValue, closeUnit)),
    reply: legOf(t.responseDeadline, t.first_response_at != null, responseMet, nowIso),
    close: legOf(t.resolutionDeadline, t.finalClose != null, resolutionMet, nowIso),
    hold: hold && t.finalClose == null ? { sinceDate: manilaDate(hold.since), moves: hold.moves } : null,
    trialNote: t.trialResolution ? TRIAL_NOTE : null,
    overrideText: t.override ? overrideNote(t.override) : null,
    slaHref: "/performance/sla",
    quarterNote: quarterKey ? `Counted in ${quarterKey.endsWith("trial") ? "the " : ""}${quarterLabel(quarterKey)}.` : null,
  };
}

/** The role filter: the only way a card reaches the browser. Builds each shape field by field, so nothing extra can ride along. */
export function viewFor(card: SlaCard, role: string | null | undefined): SlaView {
  const manager = seesSlaDetail(role);
  if (!manager && card.hasOverride) return { kind: "met_only" }; // an overridden ticket shows just "Met"
  return {
    kind: "deadlines",
    severityLabel: card.severityLabel, replyDays: card.replyDays, closeDays: card.closeDays,
    reply: card.reply, close: card.close, hold: card.hold, trialNote: card.trialNote,
    quarterNote: manager ? card.quarterNote : null,
    overrideText: manager ? card.overrideText : null,
    slaHref: manager ? card.slaHref : null,
  };
}
