import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope } from "@/lib/test-data";
import { withKindFallback, withoutNonTickets } from "@/lib/desk/ticket-kind";
import { loadProjectScope } from "../project-scope-data";
import { scopeQuarterOf, withinCustomerScope } from "../project-scope";
import { loadProjects } from "./data";
import { manilaDate } from "../deadline";
import { firstDelivered } from "../ontime";
import { fetchAll, MeasureUnavailable } from "../paginate";
import { finalClose, pausesFromEvents, slaDeadline, type SlaStatusEvent } from "../sla-deadline";
import { loadSlaPolicies } from "../sla-policies";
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
  noHistory: boolean;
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
  const policies = await loadSlaPolicies(adminClient);
  if (!policies) throw new MeasureUnavailable("sla_policies: not set up (migration 218)");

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
  const holidays = await loadHolidaySet(period.start, manilaDate(nowIso) > period.end ? manilaDate(nowIso) : period.end);

  return inScope.map((r) => {
    const ev: (SlaStatusEvent & { to_status: string | null })[] = (events.get(r.id) ?? []).map((e) => ({ at: e.at, to: e.to_status, to_status: e.to_status, reason: e.reason }));
    const severity = toSlaSeverity("inbox", r.priority);
    const policy = policies[severity];
    const window = { startMinute: toMinute(policy.window_start), endMinute: toMinute(policy.window_end) };
    const dl = (value: number, unit: "window_minutes" | "business_days", evs: SlaStatusEvent[]) =>
      slaDeadline({ createdAt: r.created_at, value, unit, holidays, window, pauses: pausesFromEvents(evs, nowIso) });

    const hasHistory = ev.length > 0;
    const closedNow = r.status === "closed";
    const closeByEvents = hasHistory ? finalClose(ev) : null;
    const resolvedFallback = r.resolved_at ?? r.updated_at;
    const noHistory = closedNow && closeByEvents == null;
    const final = closedNow ? (closeByEvents ?? resolvedFallback) : null;
    const first = firstDelivered(ev, "ticket") ?? (noHistory ? resolvedFallback : null);
    const upToFirst = first ? ev.filter((e) => Date.parse(e.at) <= Date.parse(first)) : ev;
    const lastHold = [...ev].reverse().find((e) => e.to === "on_hold");

    return {
      id: r.id, ticket_id: r.ticket_id, subject: r.subject, severity, status: r.status, created_at: r.created_at,
      first_response_at: r.first_response_at,
      responseDeadline: slaDeadline({ createdAt: r.created_at, value: policy.response_value, unit: policy.response_unit, holidays, window }),
      resolutionDeadline: dl(policy.resolution_value, policy.resolution_unit, ev),
      firstCloseDeadline: dl(policy.resolution_value, policy.resolution_unit, upToFirst),
      firstClose: first, finalClose: final, noHistory,
      holdWithoutReason: r.status === "on_hold" && !!lastHold && !lastHold.reason,
    };
  });
}

/** "07:00:00" → minutes after midnight. */
function toMinute(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}
