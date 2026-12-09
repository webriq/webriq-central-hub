// Task 601 — server read of the trial's ticket overrides (adminClient, like every scorecard loader). A missing table (migration 237 not applied)
// means no overrides. One small table, so all of the period's rows are read in pages and keyed by ticket.
import { adminClient } from "@/lib/supabase/admin";
import { fetchAll, fetchByIds, MeasureUnavailable } from "./paginate";
import { OVERRIDE_QUARTER, type TicketOverride } from "./ticket-override";

type Db = { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { order: (c: string) => { range: (a: number, b: number) => PromiseLike<{ data: never[] | null; error: { code?: string; message: string } | null }> } } } } };

export async function loadTicketOverrides(): Promise<Map<string, TicketOverride>> {
  const out = new Map<string, TicketOverride>();
  try {
    const rows = await fetchAll<{ inbox_id: string; reason: string; set_by: string | null }>("performance_ticket_override", (from, to) =>
      (adminClient as unknown as Db).from("performance_ticket_override").select("inbox_id, reason, set_by").eq("quarter", OVERRIDE_QUARTER).order("inbox_id").range(from, to) as never);
    const ids = [...new Set(rows.map((r) => r.set_by).filter((x): x is string => !!x))];
    const names = new Map(
      (await fetchByIds<{ id: string; full_name: string | null }>("profiles", ids, (chunk, from, to) =>
        adminClient.from("profiles").select("id, full_name").in("id", chunk).order("id").range(from, to))).map((p) => [p.id, p.full_name]),
    );
    for (const r of rows) out.set(r.inbox_id, { reason: r.reason, by: (r.set_by && names.get(r.set_by)) || null });
  } catch (e) {
    if (e instanceof MeasureUnavailable) return new Map(); // migration 237 not applied
    throw e;
  }
  return out;
}
