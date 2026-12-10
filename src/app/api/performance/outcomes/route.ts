import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardPerformance } from "@/lib/scorecard/guard";
import { viewerProjectFilter } from "@/lib/scorecard/visibility";
import { MeasureUnavailable } from "@/lib/scorecard/paginate";
import { loadMissingOutcomes } from "@/lib/scorecard/measures/missing-outcomes";
import { scoreUnavailable } from "@/lib/scorecard/score-error";
import { parseAcceptance } from "@/lib/scorecard/acceptance";
import { currentScopeQuarter, loadPageScope } from "@/lib/scorecard/page-scope-data";
import { splitByScope } from "@/lib/scorecard/project-scope";

const PER_PAGE = 50;

// GET /api/performance/outcomes?status=missing&page=1 (task 523; UI/UX 526 "Client outcomes to record" on /performance/exceptions#outcomes).
// Exits from for_client_approval with no client outcome yet, newest first, test data excluded. R19: only rows from projects the caller can
// open, plus `hidden_count`; nothing from hidden projects is in the response. `can_record` = the caller is an admin or the project's
// owner PM (D5): the same rule the POST (and migration 223's guard) enforces. The overview's `outcomes_missing` stays team-wide.
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const url = new URL(req.url);
  if (url.searchParams.get("status") !== "missing") return NextResponse.json({ error: "status=missing is required" }, { status: 400 });
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);

  let all;
  try {
    all = await loadMissingOutcomes();
  } catch (e) {
    if (e instanceof MeasureUnavailable) return NextResponse.json({ items: [], hidden_count: 0, outside_count: 0, page, per_page: PER_PAGE, total: 0, unavailable: true });
    return scoreUnavailable("api/performance/outcomes", e); // task 581: a failed read (incl. the test scope) → JSON 503, not a bare 500
  }
  // Task 612 — counted projects only (today's period list); uncounted outcomes don't affect the score and are only counted. Test data is
  // already out of loadMissingOutcomes for everyone.
  const scoped = splitByScope(all, (r) => ({ kind: "project", projectId: r.project_id }), await loadPageScope(currentScopeQuarter()));
  const filter = await viewerProjectFilter(guard.userId, guard.role);
  const visible = scoped.kept.filter((r) => filter === null || filter.has(r.project_id));
  const isAdmin = guard.role === "admin" || guard.role === "super_admin";
  const items = visible.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(({ project_id: _p, owner_ids, ...row }) => ({
    ...row,
    can_record: isAdmin || owner_ids.includes(guard.userId),
  }));
  return NextResponse.json({ items, hidden_count: scoped.kept.length - visible.length, outside_count: scoped.outside, page, per_page: PER_PAGE, total: visible.length });
}

// POST /api/performance/outcomes { exit_event_id, outcome, return_reason?, note? } records a missing outcome later.
// Written with the CALLER's session: migration 223's insert policy and guard decide who (admin, the person who made the exit, or the
// project's owner PM), compute submission_no and stamp recorded_by. 409 when that exit already has an outcome.
export async function POST(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const body = await req.json().catch(() => ({}));
  const exitId = Number(body?.exit_event_id);
  if (!Number.isInteger(exitId) || exitId <= 0) return NextResponse.json({ error: "exit_event_id must be a positive integer" }, { status: 400 });
  const acc = parseAcceptance({ outcome: body?.outcome, return_reason: body?.return_reason, note: body?.note });
  if (!acc.ok || !acc.value) return NextResponse.json({ error: acc.ok ? "outcome is required" : acc.error }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("acceptance_reviews")
    .insert({
      exit_event_id: exitId,
      outcome: acc.value.outcome,
      return_reason: acc.value.return_reason ?? null,
      note: acc.value.note ?? null,
    })
    .select("id, submission_no")
    .single();
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "That exit already has an outcome" }, { status: 409 });
    if (error.code === "42501") return NextResponse.json({ error: "Only an admin or the project's owner PM can record this outcome" }, { status: 403 });
    if (error.code === "22023") return NextResponse.json({ error: "That is not an exit from for_client_approval" }, { status: 404 });
    console.error("[POST /api/performance/outcomes] failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true, id: data.id, submission_no: data.submission_no }, { status: 201 });
}
