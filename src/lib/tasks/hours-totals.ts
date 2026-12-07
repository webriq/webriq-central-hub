import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

// Task 509d PR 2 — hours logged per task for the tasks the caller can read. Migration 211 narrows a developer's time_logs
// read to their own rows plus rows on work assigned to them, so a plain `select task_id, hours from time_logs` would now
// under-count for them. `task_hours_totals(task_ids)` returns only task_id + sum(hours) for tasks the caller can read, so the
// totals stay whole without exposing who logged what. Session client only (the function answers about auth.uid()).
// Until 211 is applied the function doesn't exist (42883 / PGRST202): fall back to the direct read, which still sees every row.
type RpcClient = { rpc: (fn: string, args: { task_ids: string[] }) => PromiseLike<{ data: { task_id: string; hours: number | string }[] | null; error: { code?: string; message: string } | null }> };

const CHUNK = 500; // a response is at most one row per id, so each call stays under PostgREST's 1000-row cap

export async function loadTaskHours(supabase: SupabaseClient<Database>, taskIds: string[]): Promise<{ hours: Record<string, number>; error: string | null }> {
  const hours: Record<string, number> = {};
  const unique = [...new Set(taskIds)];
  let useFallback = false;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    if (!useFallback) {
      const { data, error } = await (supabase as unknown as RpcClient).rpc("task_hours_totals", { task_ids: chunk });
      if (!error) {
        for (const r of data ?? []) hours[r.task_id] = Number(r.hours);
        continue;
      }
      if (error.code !== "42883" && error.code !== "PGRST202") return { hours, error: error.message };
      useFallback = true; // migration 211 not applied yet
    }
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("time_logs").select("task_id, hours").in("task_id", chunk).order("id").range(from, from + 999);
      if (error) return { hours, error: error.message };
      for (const l of data ?? []) if (l.task_id) hours[l.task_id] = (hours[l.task_id] ?? 0) + Number(l.hours);
      if (!data || data.length < 1000) break;
    }
  }
  return { hours, error: null };
}
