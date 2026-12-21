// Task 641 — the server read behind the morning "due today" reminder. adminClient: cron service job (documented exception, like src/lib/escalation/**
// and src/app/api/cron/**): it reads ONLY the still-open Desk tickets (status not closed, not deleted), their status_events, the customers' names, and the same
// scoring scope the SLA page uses. It returns derived deadline facts for the run; nothing is returned to a browser.
// Same exclusions as the SLA page: deleted, tagged not-a-ticket, test customers, and customers with no project that counts in the quarter the ticket is counted
// in (the quarter rule of the ticket card: the date of its closing deadline while open). A ticket with the December trial "Counted as Met" override is left out too.
import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope } from "@/lib/test-data";
import { withKindFallback, withoutNonTickets } from "@/lib/desk/ticket-kind";
import { fetchAll, fetchByIds, MeasureUnavailable } from "@/lib/scorecard/paginate";
import { loadStatusEvents, loadProjects } from "@/lib/scorecard/measures/data";
import { loadProjectScope } from "@/lib/scorecard/project-scope-data";
import { loadTicketOverrides } from "@/lib/scorecard/ticket-override-data";
import { loadSlaRules } from "@/lib/scorecard/sla-policies";
import { SLA_DEADLINE_MODE } from "@/lib/scorecard/sla-deadline";
import { quarterOf } from "@/lib/scorecard/quarter";
import { overrideApplies } from "@/lib/scorecard/ticket-override";
import { ticketFacts, type TicketSlaRow } from "@/lib/scorecard/ticket-sla";
import { quarterDateOf } from "@/lib/scorecard/ticket-sla-card";
import { withinCustomerScope } from "@/lib/scorecard/project-scope";
import type { DueItem } from "./due-today";

type Row = TicketSlaRow & { customer_id: string | null; not_a_ticket_kind?: string | null };

export async function loadOpenDueItems(now: Date): Promise<DueItem[]> {
  // The page and the score only use the calendar-day rule; never print numbers the card would not show.
  if (SLA_DEADLINE_MODE !== "calendar_days") throw new Error("desk-due-today supports the calendar-day SLA rule only");
  const nowIso = now.toISOString();
  const rules = await loadSlaRules(adminClient);
  if (!rules) throw new MeasureUnavailable("sla_policies: not set up (migration 218)");
  const scope = await loadTestScope(); // fails closed (throws)

  const base = "id, ticket_id, subject, priority, status, created_at, updated_at, first_response_at, resolved_at, customer_id";
  const all = await withKindFallback((withKind) => fetchAll<Row>("inbox", (from, to) =>
    adminClient.from("inbox").select(withKind ? `${base}, not_a_ticket_kind` : base).is("deleted_at", null).neq("status", "closed").order("id").range(from, to) as never));
  const testCustomers = new Set(scope.customerIds);
  const rows = withoutNonTickets(all).filter((r) => !(r.customer_id && testCustomers.has(r.customer_id)));
  if (!rows.length) return [];

  const events = await loadStatusEvents("inbox", rows.map((r) => r.id));
  const facts = rows.map((r) => ({ row: r, f: ticketFacts({ row: r, events: events.get(r.id) ?? [], forTicket: rules.forTicket, holidays: new Set(), nowIso, lastReply: null, override: null }) }));
  const quarterOfTicket = new Map(facts.map(({ row, f }) => [row.id, quarterOf(quarterDateOf(f))]));

  // Projects that count: one list per quarter the open tickets are counted in.
  const counted = new Set<string>();
  for (const q of new Set(quarterOfTicket.values())) {
    const list = await loadProjectScope(q);
    const customers = list.listed ? new Set([...(await loadProjects({ quarter: q })).values()].map((p) => p.customer_id).filter((c): c is string => !!c)) : new Set<string>();
    const mine = facts.filter(({ row }) => quarterOfTicket.get(row.id) === q).map(({ row }) => row);
    for (const r of withinCustomerScope(mine, list, customers)) counted.add(r.id);
  }

  // The trial's "Counted as Met" override (only for tickets counted in the trial month).
  const trial = facts.some(({ row }) => overrideApplies({ key: quarterOfTicket.get(row.id) ?? undefined }));
  const overrides = trial ? await loadTicketOverrides() : new Map<string, unknown>();

  const kept = facts.filter(({ row }) => counted.has(row.id) && !(overrideApplies({ key: quarterOfTicket.get(row.id) ?? undefined }) && overrides.has(row.id)));
  const names = new Map<string, string | null>();
  const customerIds = [...new Set(kept.map(({ row }) => row.customer_id).filter((c): c is string => !!c))];
  for (const c of await fetchByIds<{ customer_id: string; company_name: string | null }>("customers", customerIds, (chunk, from, to) =>
    adminClient.from("customers").select("customer_id, company_name").in("customer_id", chunk).order("customer_id").range(from, to))) names.set(c.customer_id, c.company_name);
  return kept.map(({ row, f }) => ({ facts: f, customerName: row.customer_id ? names.get(row.customer_id) ?? null : null, customerId: row.customer_id }));
}
