// Task 597 — server read of the per-quarter project list (adminClient, like every scorecard loader). A missing table (migration 234 not
// applied) means no list: everything counts, as before.
import { adminClient } from "@/lib/supabase/admin";
import { fetchAll, MeasureUnavailable } from "./paginate";
import { NO_LIST, scopeOf, type ProjectScope } from "./project-scope";

export async function loadScopeRows(quarter: string): Promise<{ project_id: string; counts: boolean; set_by: string | null; set_at: string; reason: string | null }[] | null> {
  try {
    return await fetchAll("performance_project_scope", (from, to) =>
      (adminClient as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { order: (c: string) => { range: (a: number, b: number) => PromiseLike<{ data: never[] | null; error: { code?: string; message: string } | null }> } } } } })
        .from("performance_project_scope").select("project_id, counts, set_by, set_at, reason").eq("quarter", quarter).order("project_id").range(from, to),
    );
  } catch (e) {
    if (e instanceof MeasureUnavailable) return null; // migration 234 not applied
    throw e;
  }
}

export async function loadProjectScope(quarter: string | null | undefined): Promise<ProjectScope> {
  if (!quarter) return NO_LIST;
  const rows = await loadScopeRows(quarter);
  return rows ? scopeOf(rows) : NO_LIST;
}
