import { adminClient } from "@/lib/supabase/admin";
import { fetchAll, fetchByIds, guardUnavailable } from "./paginate";
import { loadProjects } from "./measures/data";

// Task 519 — the overview's `decisions` block. Only 512's count exists today; 523 (outcomes missing), 525 (spot-check) and 529
// (improvements) fill their fields when they ship, and the fields are null (not measured yet) until then.
export type Decisions = {
  /** Undecided changes that can be decided now: decision null AND a reason set. */
  exceptions_pending: number | null;
  /** Undecided changes with no reason yet (decision null, reason null): the PM must add a reason first. */
  exceptions_awaiting_reason: number | null;
  exceptions_late: number | null;
  outcomes_missing: number | null;
  spot_check: { month: string; reviewed: number; total: number; due_on: string } | null;
  improvements: { verified: number; live: number } | null;
};

const EMPTY: Decisions = { exceptions_pending: null, exceptions_awaiting_reason: null, exceptions_late: null, outcomes_missing: null, spot_check: null, improvements: null };

/** Undecided deadline changes (baseline_correction rows are audit only) on entities outside the test scope, split by whether a reason is set. */
async function exceptionCounts(): Promise<{ pending: number; awaiting: number } | null> {
  const r = await guardUnavailable(async () => {
    const rows = await fetchAll<{ entity_type: string; entity_id: string; reason: string | null }>("deadline_changes", (from, to) =>
      adminClient.from("deadline_changes").select("entity_type, entity_id, reason").is("decision", null)
        .or("reason.is.null,reason.neq.baseline_correction").order("id").range(from, to),
    );
    if (rows.length === 0) return { pending: 0, awaiting: 0 };
    const projects = await loadProjects();
    const projectOf = new Map<string, string | null>();
    const lookups: [string, string, string][] = [["task", "tasks", "project_id"], ["ticket", "tickets", "project_id"], ["project_phase", "project_phases", "project_id"], ["project_deliverable", "project_deliverables", "project_id"]];
    for (const [type, table, col] of lookups) {
      const ids = [...new Set(rows.filter((x) => x.entity_type === type).map((x) => x.entity_id))];
      const found = await fetchByIds<Record<string, string | null>>(table, ids, (chunk, from, to) =>
        // table names are fixed above; the typed client cannot take a dynamic name
        (adminClient as unknown as { from: (t: string) => { select: (c: string) => { in: (c: string, v: string[]) => { range: (a: number, b: number) => PromiseLike<{ data: Record<string, string | null>[] | null; error: { code?: string; message: string } | null }> } } } })
          .from(table).select(`id, ${col}`).in("id", chunk).range(from, to),
      );
      for (const f of found) projectOf.set(`${type}:${f.id}`, f[col]);
    }
    const inScope = rows.filter((x) => {
      const pid = projectOf.get(`${x.entity_type}:${x.entity_id}`);
      return pid != null && projects.has(pid);
    });
    return { pending: inScope.filter((x) => x.reason != null).length, awaiting: inScope.filter((x) => x.reason == null).length };
  });
  return "pending" in r ? r : null;
}

export async function loadDecisions(): Promise<Decisions> {
  const c = await exceptionCounts();
  return { ...EMPTY, exceptions_pending: c?.pending ?? null, exceptions_awaiting_reason: c?.awaiting ?? null };
}
