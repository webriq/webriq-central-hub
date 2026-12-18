import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { appliesTrialResolution } from "./trial-resolution";
import { OVERRIDE_QUARTER, overrideApplies, type TicketOverride } from "./ticket-override";
import { SLA_DEADLINE_MODE } from "./sla-deadline";
import { periodOfDate, quarterOf } from "./quarter";
import { loadSlaRules } from "./sla-policies";
import { lastStaffReply, runningHold, ticketFacts, type StaffMessage, type TicketSlaRow } from "./ticket-sla";
import { buildCard, notCountedView, quarterDateOf, seesSlaDetail, viewFor, UNAVAILABLE_VIEW, type SlaView } from "./ticket-sla-card";

// Task 640 — the Deadlines card on the Desk ticket page, built from the SAME per-ticket helper the score uses (ticket-sla.ts).

type EventRow = { at: string; to_status: string | null; reason: string | null };

/**
 * DOCUMENTED adminClient EXCEPTION (task 640, Allen 2026-12-18): a one-ticket read for the Desk ticket page. The page's session client cannot see these rows for
 * every staff role (status_events: admin/super_admin/pm/developer only; the override and project-scope tables: admin/super_admin/pm only; a developer sees only some
 * projects), and without them the card's deadlines would differ from the score's. Limits:
 *  * only called after the page has read the ticket through the session (so the viewer can already open it), and never for a client or a missing role;
 *  * reads only THIS ticket's status_events, THIS ticket's override row, the scope rows of ONE quarter, and the project ids of THIS ticket's customer;
 *  * selects only the columns it needs and returns derived values (events for the helper, an override { reason, by }, a counts-yes/no); the caller never forwards raw rows;
 *  * any failure throws and the caller shows "Deadlines unavailable" (the page still loads); the detail is only logged on the server.
 */
export type SlaReadDb = Pick<typeof adminClient, "from">;
const MISSING = new Set(["42P01", "PGRST205", "42703", "PGRST204"]); // the loader's "table or column not there yet" codes
type DbErr = { code?: string; message: string } | null;
/** The chain the narrow reads use on tables newer than the generated types. */
interface LooseQuery extends PromiseLike<{ data: unknown; error: DbErr; count?: number | null }> {
  select(cols: string, opts?: { count: "exact"; head: boolean }): LooseQuery;
  eq(col: string, v: unknown): LooseQuery;
  in(col: string, v: unknown[]): LooseQuery;
  limit(n: number): LooseQuery;
  maybeSingle(): LooseQuery;
}

/** This ticket's status_events, oldest first. Read ONCE per page view. */
export async function loadTicketEvents(ticketId: string, db: SlaReadDb = adminClient): Promise<EventRow[]> {
  const ev = await db.from("status_events").select("to_status, reason, at").eq("entity_type", "inbox").eq("entity_id", ticketId).order("at").order("id").limit(5000);
  if (ev.error) throw new Error(`status_events: ${ev.error.message}`);
  return (ev.data ?? []) as EventRow[];
}

export async function loadTicketSlaInputs(ticketId: string, customerId: string | null, quarter: string | null, wantOverride: boolean, db: SlaReadDb = adminClient): Promise<{
  override: { reason: string; setBy: string | null } | null; customerCounts: boolean;
}> {
  const loose = db as unknown as { from: (t: string) => LooseQuery }; // tables newer than the generated types
  let override: { reason: string; setBy: string | null } | null = null;
  if (wantOverride) {
    const o = await loose.from("performance_ticket_override").select("reason, set_by").eq("quarter", OVERRIDE_QUARTER).eq("inbox_id", ticketId).maybeSingle();
    const oe = o.error as DbErr;
    if (oe && !(oe.code && MISSING.has(oe.code))) throw new Error(`performance_ticket_override: ${oe.message}`); // a missing table or column = no overrides
    const row = oe ? null : (o.data as { reason: string; set_by: string | null } | null);
    if (row) override = { reason: row.reason, setBy: row.set_by };
  }

  // The quarter's project list: does it exist at all (a count, so the 1,000-row cap can never matter), and does THIS customer have a counted project (filtered
  // by the customer's own project ids, a handful of rows).
  let customerCounts = true;
  if (quarter && customerId) {
    const total = await loose.from("performance_project_scope").select("project_id", { count: "exact", head: true }).eq("quarter", quarter);
    const te = total.error as DbErr;
    if (te && !(te.code && MISSING.has(te.code))) throw new Error(`performance_project_scope: ${te.message}`);
    const listed = !te && (total.count as number | null) != null && (total.count as number) > 0;
    if (listed) {
      const pr = await db.from("projects").select("id, is_test").eq("customer_id", customerId).limit(5000);
      if (pr.error) throw new Error(`projects: ${pr.error.message}`);
      const ids = ((pr.data ?? []) as { id: string; is_test: boolean | null }[]).filter((p) => p.is_test !== true).map((p) => p.id);
      customerCounts = false;
      for (let i = 0; i < ids.length && !customerCounts; i += 150) {
        const sc = await loose.from("performance_project_scope").select("project_id").eq("quarter", quarter).eq("counts", true).in("project_id", ids.slice(i, i + 150)).limit(1);
        if (sc.error) throw new Error(`performance_project_scope: ${(sc.error as DbErr)!.message}`);
        customerCounts = ((sc.data ?? []) as unknown[]).length > 0;
      }
    }
  }
  return { override, customerCounts };
}

export type TicketSlaContext = {
  /** The session client of the page (RLS applies). */
  supabase: SupabaseClient<Database>;
  role: string | null;
  ticket: TicketSlaRow & { customer_id: string | null };
  deleted: boolean;
  kindTagged: boolean;
  /** null = the flag could not be read (the card then says unavailable). */
  customerIsTest: boolean | null;
  /** The ticket's public messages already read by the page (author_type, visibility, source_meta, created_at). */
  messages: readonly StaffMessage[];
  now?: Date;
};

/** The card for one ticket, already filtered for the viewer's role. null = show nothing (clients, no role). Never throws: a failure gives "unavailable". */
export async function loadTicketSlaView(c: TicketSlaContext): Promise<SlaView | null> {
  if (!c.role || c.role === "client") return null;
  try {
    if (c.deleted) return notCountedView("deleted", c.role, null);
    if (c.kindTagged) return notCountedView("not_a_ticket", c.role, null);
    if (c.customerIsTest === null) return UNAVAILABLE_VIEW;
    if (c.customerIsTest) return notCountedView("test", c.role, null);
    // The business-time rule needs holidays by period; the page only supports the calendar-day rule, so it never shows other numbers.
    if (SLA_DEADLINE_MODE !== "calendar_days") return UNAVAILABLE_VIEW;
    const rules = await loadSlaRules(c.supabase);
    if (!rules) return UNAVAILABLE_VIEW;
    const nowIso = (c.now ?? new Date()).toISOString();
    const row = c.ticket;

    // Events are read once. Pass 1 finds the quarter the ticket is counted in (the final close and the deadline do not depend on the trial rules).
    const events = await loadTicketEvents(row.id);
    const base = ticketFacts({ row, events, forTicket: rules.forTicket, holidays: new Set(), nowIso, lastReply: null, override: null });
    const quarter = quarterOf(quarterDateOf(base));
    const period = periodOfDate(quarterDateOf(base));
    const second = await loadTicketSlaInputs(row.id, row.customer_id, quarter, overrideApplies(period));
    if (!second.customerCounts) return notCountedView("outside_projects", c.role, quarter);

    let override: TicketOverride | null = null;
    if (second.override) {
      let by: string | null = null;
      if (second.override.setBy && seesSlaDetail(c.role)) {
        const { data } = await c.supabase.from("profiles").select("full_name").eq("id", second.override.setBy).maybeSingle();
        by = (data as { full_name: string | null } | null)?.full_name ?? null;
      }
      override = { reason: second.override.reason, by };
    }
    const lastReply = appliesTrialResolution(period) && row.status === "closed" ? lastStaffReply(c.messages) : null;
    const facts = ticketFacts({ row, events, forTicket: rules.forTicket, holidays: new Set(), nowIso, lastReply, override });
    const rule = rules.forTicket(facts.severity, row.created_at);
    const card = buildCard({
      facts, nowIso, replyValue: rule.response.value, replyUnit: rule.response.unit, closeValue: rule.resolution.value, closeUnit: rule.resolution.unit,
      hold: runningHold({ status: row.status, events, createdAt: row.created_at, rule: rule.resolution, window: rule.window, holidays: new Set(), nowIso }),
    }, quarter);
    return viewFor(card, c.role);
  } catch (e) {
    console.error("[desk/inbox/[inboxId]] SLA deadlines unavailable:", e instanceof Error ? e.message : e);
    return UNAVAILABLE_VIEW;
  }
}
