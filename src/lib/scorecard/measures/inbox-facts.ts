import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope } from "@/lib/test-data";
import { withKindFallback, withoutNonTickets } from "@/lib/desk/ticket-kind";
import { loadProjectScope } from "../project-scope-data";
import { scopeQuarterOf, withinCustomerScope } from "../project-scope";
import { loadProjects } from "./data";
import { manilaDate } from "../deadline";
import { firstDelivered } from "../ontime";
import { fetchAll, fetchByIds, MeasureUnavailable } from "../paginate";
import { overrideApplies, type TicketOverride } from "../ticket-override";
import { loadTicketOverrides } from "../ticket-override-data";
import { appliesTrialResolution, isAutoReply, resolutionTimeForTrial } from "../trial-resolution";
import { finalClose, pausesFromEvents, slaDeadlineFor, type SlaStatusEvent } from "../sla-deadline";
import { loadSlaRules } from "../sla-policies";
import { toSlaSeverity, type SlaSeverity } from "../severity";
import { loadHolidaySet, loadStatusEvents } from "./data";
import type { MeasurePeriod } from "./types";

// Task 519 — one pass over the Desk Inbox tickets that both the SLA and the on-time loaders read (D2: the same ticket feeds both).
// Only `inbox` rows count (D11); the Zoho-era `tickets` table is not an item.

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

type InboxRow = {
  id: string; ticket_id: string; subject: string; priority: string; status: string; created_at: string; updated_at: string;
  first_response_at: string | null; resolved_at: string | null;
  /** Task 594: set = a non-ticket (spam, marketing, ...), left out of every measure. Absent before migration 233. */
  not_a_ticket_kind?: string | null;
};

const dayMs = 86_400_000;

/** Facts for every ticket that can land in `period` (created recently, still open, or touched since the period began). */
export async function loadTicketFacts(period: MeasurePeriod, now: Date, opts: { projectScope?: boolean } = {}): Promise<TicketFacts[]> {
  const scope = await loadTestScope();
  const nowIso = now.toISOString();
  // Task 638: the days come from the version of the ticket's severity in force when it was created (migration 257); before 257, from sla_policies as before.
  // A missing table is the only quiet fallback; any other read error throws, so the measure, the escalation run and the spot-check draw fail visibly.
  const rules = await loadSlaRules(adminClient);
  if (!rules) throw new MeasureUnavailable("sla_policies: not set up (migration 218)");

  const horizon = new Date(Date.parse(`${period.start}T00:00:00+08:00`) - 21 * dayMs).toISOString();
  const base = "id, ticket_id, subject, priority, status, created_at, updated_at, first_response_at, resolved_at, customer_id";
  const all = await withKindFallback((withKind) => fetchAll<InboxRow & { customer_id: string | null }>("inbox", (from, to) =>
    adminClient
      .from("inbox")
      .select(withKind ? `${base}, not_a_ticket_kind` : base)
      .is("deleted_at", null)
      .lte("created_at", `${period.end}T23:59:59+08:00`)
      .or(`created_at.gte.${horizon},status.neq.closed,updated_at.gte.${horizon}`)
      .order("id")
      .range(from, to) as never,
  ));
  const rows = withoutNonTickets(all); // task 594: tagged tickets are not scored (before 233 nothing is tagged)
  const testCustomers = new Set(scope.customerIds);
  const notTest = rows.filter((r) => !(r.customer_id && testCustomers.has(r.customer_id)));
  // Task 597: when the quarter has a project list, a ticket counts if it has no customer or its customer has a counted project. The escalation
  // run passes { projectScope: false }: alerts are operational, and it needs every ticket's deadline from here.
  const quarter = opts.projectScope === false ? null : scopeQuarterOf(period.end);
  const projectScope = await loadProjectScope(quarter);
  const countedCustomers = projectScope.listed
    ? new Set([...(await loadProjects({ quarter })).values()].map((p) => p.customer_id).filter((c): c is string => !!c))
    : new Set<string>();
  const inScope = withinCustomerScope(notTest, projectScope, countedCustomers);
  const events = await loadStatusEvents("inbox", inScope.map((r) => r.id));
  const lastReplies = appliesTrialResolution(period) ? await loadLastStaffReplies(inScope.filter((r) => r.status === "closed").map((r) => r.id)) : new Map<string, string>();
  // Task 601: the trial's per-ticket overrides apply AFTER the 600 rule. Tagged not-a-ticket rows are already out of `inScope`.
  const overrides = overrideApplies(period) ? await loadTicketOverrides() : new Map<string, TicketOverride>();
  const holidays = await loadHolidaySet(period.start, manilaDate(nowIso) > period.end ? manilaDate(nowIso) : period.end);

  return inScope.map((r) => {
    const ev: (SlaStatusEvent & { to_status: string | null })[] = (events.get(r.id) ?? []).map((e) => ({ at: e.at, to: e.to_status, to_status: e.to_status, reason: e.reason }));
    const severity = toSlaSeverity("inbox", r.priority);
    const { response, resolution, window } = rules.forTicket(severity, r.created_at);
    const dl = (value: number, unit: "window_minutes" | "business_days", evs: SlaStatusEvent[]) =>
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
    const lastReply = lastReplies.get(r.id) ?? null;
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
      override: overrides.get(r.id) ?? null,
      holdWithoutReason: r.status === "on_hold" && !!lastHold && !lastHold.reason,
    };
  });
}

/**
 * Task 600 — the last public, undeleted, non-automatic staff message per ticket (created_at). Paged. Any failure gives an empty map: the real
 * close time then counts, so the rule can only ever be skipped, never break a measure.
 */
async function loadLastStaffReplies(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  try {
    const rows = await fetchByIds<{ id: string; inbox_id: string; created_at: string; source_meta: Record<string, unknown> | null }>("inbox_messages", ids, (chunk, from, to) =>
      adminClient.from("inbox_messages").select("id, inbox_id, created_at, source_meta")
        .in("inbox_id", chunk).eq("author_type", "staff").eq("visibility", "public").is("deleted_at", null).order("id").range(from, to) as never);
    for (const m of rows) {
      if (isAutoReply(m.source_meta)) continue;
      const seen = out.get(m.inbox_id);
      if (!seen || Date.parse(m.created_at) > Date.parse(seen)) out.set(m.inbox_id, m.created_at);
    }
  } catch (e) {
    console.error("[scorecard/inbox-facts] last staff reply lookup failed; real close times used:", e instanceof Error ? e.message : e);
    return new Map();
  }
  return out;
}
