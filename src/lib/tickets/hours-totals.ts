import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

// Task 509e — hours logged per ticket for the tickets the caller can read. Migration 214 narrowed a developer's time_logs read to
// their own rows plus rows on work assigned to them, so a plain `select issue_id, hours from time_logs` under-counts for them
// (a developer widened to desk.view_inbox would see partial ticket totals). `ticket_hours_totals(ticket_ids)` returns only
// ticket_id + sum(hours) for tickets the caller can read, so totals stay whole without exposing who logged what. Session client
// only (the function answers about auth.uid()). Until migration 216 is applied the function doesn't exist (42883 / PGRST202):
// fall back to the direct read, which still sees whatever the caller's RLS allows.
type RpcClient = { rpc: (fn: string, args: { ticket_ids: string[] }) => PromiseLike<{ data: { ticket_id: string; hours: number | string }[] | null; error: { code?: string; message: string } | null }> };

const CHUNK = 500; // a response is at most one row per id, so each call stays under PostgREST's 1000-row cap

export async function loadTicketHours(supabase: SupabaseClient<Database>, ticketIds: string[]): Promise<{ hours: Record<string, number>; error: string | null }> {
  const hours: Record<string, number> = {};
  const unique = [...new Set(ticketIds)];
  let useFallback = false;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    if (!useFallback) {
      const { data, error } = await (supabase as unknown as RpcClient).rpc("ticket_hours_totals", { ticket_ids: chunk });
      if (!error) {
        for (const r of data ?? []) hours[r.ticket_id] = Number(r.hours);
        continue;
      }
      if (error.code !== "42883" && error.code !== "PGRST202") return { hours, error: error.message };
      useFallback = true; // migration 216 not applied yet
    }
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("time_logs").select("issue_id, hours").in("issue_id", chunk).order("id").range(from, from + 999);
      if (error) return { hours, error: error.message };
      for (const l of data ?? []) if (l.issue_id) hours[l.issue_id] = (hours[l.issue_id] ?? 0) + Number(l.hours);
      if (!data || data.length < 1000) break;
    }
  }
  return { hours, error: null };
}
