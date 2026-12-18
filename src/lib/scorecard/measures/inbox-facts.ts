import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope } from "@/lib/test-data";
import { withKindFallback, withoutNonTickets } from "@/lib/desk/ticket-kind";
import { loadProjectScope } from "../project-scope-data";
import { scopeQuarterOf, withinCustomerScope } from "../project-scope";
import { loadProjects } from "./data";
import { manilaDate } from "../deadline";
import { fetchAll, fetchByIds, MeasureUnavailable } from "../paginate";
import { overrideApplies, type TicketOverride } from "../ticket-override";
import { loadTicketOverrides } from "../ticket-override-data";
import { appliesTrialResolution, isAutoReply } from "../trial-resolution";
import { loadSlaRules } from "../sla-policies";
import { ticketFacts, type TicketFacts } from "../ticket-sla";
import { loadHolidaySet, loadStatusEvents } from "./data";
import type { MeasurePeriod } from "./types";

// Task 519 — one pass over the Desk Inbox tickets that both the SLA and the on-time loaders read (D2: the same ticket feeds both).
// Only `inbox` rows count (D11); the Zoho-era `tickets` table is not an item.

export type { TicketFacts };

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
  const periodEnd = `${period.end}T23:59:59+08:00`;
  const all = await withKindFallback(async (withKind) => {
    const cols = withKind ? `${base}, not_a_ticket_kind` : base;
    // Task 640: closing a ticket does not always bump updated_at, so a ticket closed inside the horizon could drop out; resolved_at is kept in the filter too.
    const main = await fetchAll<InboxRow & { customer_id: string | null }>("inbox", (from, to) =>
      adminClient
        .from("inbox")
        .select(cols)
        .is("deleted_at", null)
        .lte("created_at", periodEnd)
        .or(`created_at.gte.${horizon},status.neq.closed,updated_at.gte.${horizon},resolved_at.gte.${horizon}`)
        .order("id")
        .range(from, to) as never,
    );
    // ... and a close recorded only in status_events (resolved_at and updated_at both old) is found by id: one narrow, paged read of the closes inside the horizon.
    const seen = new Set(main.map((r) => r.id));
    const closes = await fetchAll<{ entity_id: string }>("status_events", (from, to) =>
      adminClient.from("status_events").select("entity_id").eq("entity_type", "inbox").eq("to_status", "closed").gte("at", horizon).lte("at", periodEnd).order("id").range(from, to));
    const missing = [...new Set(closes.map((c) => c.entity_id))].filter((id) => !seen.has(id));
    const extra = await fetchByIds<InboxRow & { customer_id: string | null }>("inbox", missing, (chunk, from, to) =>
      adminClient.from("inbox").select(cols).in("id", chunk).is("deleted_at", null).lte("created_at", periodEnd).order("id").range(from, to) as never);
    return [...main, ...extra];
  });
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

  return inScope.map((r) => ticketFacts({
    row: r, events: events.get(r.id) ?? [], forTicket: rules.forTicket, holidays, nowIso,
    lastReply: lastReplies.get(r.id) ?? null, override: overrides.get(r.id) ?? null,
  }));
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
