import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { loadTestScope, notInList } from "@/lib/test-data";
import { manilaDate } from "@/lib/scorecard/deadline";
import { fetchAll } from "@/lib/scorecard/paginate";
import { loadScopeRows } from "@/lib/scorecard/project-scope-data";
import { guardProjectScope } from "@/lib/scorecard/project-scope-guard";
import { defaultEditQuarter, editableQuarters, planScopeEdit, previousQuarterKey, quarterLabel } from "@/lib/scorecard/project-scope";
import { quarterOf } from "@/lib/scorecard/quarter";
import { periodForKey } from "@/lib/scorecard/compose";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CHANGES = 3000;

type ProjectRow = { id: string; name: string; project_id: string | null; status: string; customer_id: string | null; customers: { company_name: string } | null };

// Task 597 — GET ?quarter=&summary=1: the quarter's project list (admins and PMs). `summary=1` returns only the counts for the measure pages' line.
// A project's `counts` is null when the quarter has a list and the project has no row yet (new: it counts from the next quarter on).
export async function GET(req: NextRequest) {
  const guard = await guardProjectScope();
  if (guard instanceof NextResponse) return guard;
  const today = manilaDate(new Date().toISOString());
  const sp = req.nextUrl.searchParams;
  const asked = sp.get("quarter");
  const quarter = asked && periodForKey(asked) ? asked : sp.get("summary") === "1" ? quarterOf(today) : defaultEditQuarter(today);
  if (!quarter) return NextResponse.json({ quarter: null });

  const scope = await loadTestScope();
  // The session client: admins and PMs read every project (and its customer name) under RLS, so no service read is needed for the list.
  const supabase = await createClient();
  const projects = await fetchAll<ProjectRow>("projects", (from, to) =>
    supabase.from("projects").select("id, name, project_id, status, customer_id, customers(company_name)")
      .not("id", "in", notInList(scope.projectIds)).neq("status", "deleted").order("name").order("id").range(from, to) as never);
  const testCustomers = new Set(scope.customerIds);
  const live = projects.filter((p) => !(p.customer_id && testCustomers.has(p.customer_id)));
  const rows = await loadScopeRows(quarter);
  const listed = !!rows && rows.length > 0;
  const state = new Map((rows ?? []).map((r) => [r.project_id, r]));
  const counted = live.filter((p) => (listed ? state.get(p.id)?.counts === true : true)).length;
  const head = { quarter, label: quarterLabel(quarter), migrated: rows !== null, listed, counted, total: live.length };
  if (sp.get("summary") === "1") return NextResponse.json(head);

  const prev = previousQuarterKey(quarter);
  const prevRows = prev ? await loadScopeRows(prev) : null;
  const plan = planScopeEdit(today, quarter, null);
  return NextResponse.json({
    ...head,
    today,
    quarters: editableQuarters(today),
    can_edit: guard.canEdit,
    lock: plan.ok ? (plan.needsReason ? "reason" : "free") : plan.error === "reason_required" ? "reason" : "locked",
    previous_quarter: prev,
    previous_has_list: !!prevRows && prevRows.length > 0,
    previous_counts: (prevRows ?? []).filter((r) => r.counts).map((r) => r.project_id),
    projects: live.map((p) => ({
      id: p.id, name: p.name, display_id: p.project_id, status: p.status, customer: p.customers?.company_name ?? null,
      counts: listed ? (state.get(p.id)?.counts ?? null) : null,
      set_at: state.get(p.id)?.set_at ?? null, reason: state.get(p.id)?.reason ?? null,
    })),
  });
}

// PATCH { quarter, changes: [{ project_id, counts }], reason? } — admins only. The quarter lock (planScopeEdit): free before the quarter starts,
// a reason (≥ 10 characters) while it runs, locked after. Rows already at the requested value are skipped, so the log only holds real changes.
export async function PATCH(req: NextRequest) {
  const guard = await guardProjectScope();
  if (guard instanceof NextResponse) return guard;
  if (!guard.canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { quarter?: unknown; changes?: unknown; reason?: unknown };
  const quarter = typeof body.quarter === "string" ? body.quarter : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!Array.isArray(body.changes) || body.changes.length === 0 || body.changes.length > MAX_CHANGES) return NextResponse.json({ error: "Invalid changes" }, { status: 400 });
  const changes = body.changes as { project_id?: unknown; counts?: unknown }[];
  if (!changes.every((c) => typeof c.project_id === "string" && UUID.test(c.project_id) && typeof c.counts === "boolean")) return NextResponse.json({ error: "Invalid changes" }, { status: 400 });

  const plan = planScopeEdit(manilaDate(new Date().toISOString()), quarter, reason);
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.error === "bad_quarter" ? 400 : plan.error === "locked" ? 409 : 422 });

  const existing = await loadScopeRows(quarter);
  if (existing === null) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
  const have = new Map(existing.map((r) => [r.project_id, r.counts]));
  const todo = (changes as { project_id: string; counts: boolean }[]).filter((c) => have.get(c.project_id) !== c.counts);
  const now = new Date().toISOString();
  const table = adminClient as unknown as { from: (t: string) => { upsert: (v: unknown[], o: { onConflict: string }) => PromiseLike<{ error: { code?: string; message: string } | null }> } };
  for (let i = 0; i < todo.length; i += 500) {
    const { error } = await table.from("performance_project_scope").upsert(
      todo.slice(i, i + 500).map((c) => ({ quarter, project_id: c.project_id, counts: c.counts, set_by: guard.userId, set_at: now, reason: plan.needsReason ? reason : null })),
      { onConflict: "quarter,project_id" },
    );
    if (error) {
      if (error.code === "23503") return NextResponse.json({ error: "Unknown project" }, { status: 400 });
      console.error("[api/performance/project-scope] upsert failed:", error.message);
      return NextResponse.json({ error: "Failed to save the list" }, { status: 500 });
    }
  }
  // Task 598: the cached team scorecard (overview.ts, tag "scorecard") would show the old list for up to 5 minutes. Only after every write succeeded; expire: 0 = the next read recomputes.
  if (todo.length > 0) revalidateTag("scorecard", { expire: 0 });
  return NextResponse.json({ ok: true, changed: todo.length });
}
