import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { guardPerformance } from "@/lib/scorecard/guard";
import { manilaDate } from "@/lib/scorecard/deadline";
import { isLocked, itemPassed, noteRequired, reviewerBlock, type TemplateLine } from "@/lib/scorecard/spot-check";
import { threadsHandledBy } from "@/lib/scorecard/spot-check-handled";

// Task 525 — PATCH /api/performance/spot-checks/items/[id]  { line, result: "pass"|"fail" } | { note }.
// The decision is made by migration 229's spot_check_mark_line(), called with the CALLER's session (no adminClient): it re-checks the
// reviewer rule inside the database (role pm / admin / super_admin, the performance.spot_check key, not a member of the item's project,
// not locked, the note rule). This route runs the same checks first, only to answer cleanly:
// Task 581: a Desk item the caller wrote on is refused too (own_ticket; migration 230).
//   403 not_reviewer | own_project | own_ticket   409 locked   422 note_required   404 not_found   400 bad input (invalid_line, invalid_result, auto_line)
const MAP: Record<string, { status: number; error: string }> = {
  not_reviewer: { status: 403, error: "not_reviewer" },
  own_project: { status: 403, error: "own_project" },
  own_ticket: { status: 403, error: "own_ticket" },
  locked: { status: 409, error: "locked" },
  note_required: { status: 422, error: "note_required" },
  not_found: { status: 404, error: "not_found" },
  invalid_line: { status: 400, error: "invalid_line" },
  invalid_result: { status: 400, error: "invalid_result" },
  auto_line: { status: 400, error: "auto_line" },
};

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const line = typeof body?.line === "string" ? body.line : null;
  const result = typeof body?.result === "string" ? body.result : null;
  const note = typeof body?.note === "string" ? body.note : null;
  if (line !== null ? result !== "pass" && result !== "fail" : note === null) {
    return NextResponse.json({ error: "Send { line, result: 'pass'|'fail' } or { note }" }, { status: 400 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const supabase = await createClient();
  const { data: item } = await supabase.from("spot_check_items").select("id, month, entity_type, entity_id, project_id, lines, results, auto, note").eq("id", id).maybeSingle();
  if (!item) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Same checks as the database, in the same order, for a clean error.
  let member = false;
  if (item.project_id) {
    const { data } = await supabase.from("project_members").select("user_id").eq("project_id", item.project_id).eq("user_id", guard.userId).maybeSingle();
    member = !!data;
  }
  // Task 581 — a Desk item the caller wrote on (migration 230: own_ticket). A failed read blocks (fail closed).
  let handled = false;
  if (item.entity_type === "inbox") {
    handled = await threadsHandledBy(guard.userId, [item.entity_id]).then((s) => s.has(item.entity_id), (e) => {
      console.error("[spot-checks/items] handled-thread read failed, blocked:", e instanceof Error ? e.message : e);
      return true;
    });
  }
  const keyGranted = can(await loadPermissions(guard.role), "performance.spot_check") !== "none";
  const block = reviewerBlock(guard.role, member, keyGranted, handled);
  if (block) return NextResponse.json({ error: block }, { status: 403 });
  const { data: check } = await supabase.from("spot_checks").select("due_on").eq("month", item.month).maybeSingle();
  if (check && isLocked(manilaDate(new Date().toISOString()), check.due_on)) return NextResponse.json({ error: "locked" }, { status: 409 });
  const lines = (item.lines as TemplateLine[]) ?? [];
  if (line !== null && (!lines.some((l) => l.key === line))) return NextResponse.json({ error: "invalid_line" }, { status: 400 });
  if (line !== null && line in ((item.auto as Record<string, string>) ?? {})) return NextResponse.json({ error: "auto_line" }, { status: 400 });
  const nextResults = { ...((item.results as Record<string, string>) ?? {}), ...(line !== null ? { [line]: result as string } : {}) };
  const nextNote = note !== null ? note : item.note;
  if (itemPassed(lines, nextResults) !== null && noteRequired(lines, nextResults, nextNote)) return NextResponse.json({ error: "note_required" }, { status: 422 });

  const { data, error } = await supabase.rpc("spot_check_mark_line", { p_item: id, p_line: line, p_result: result, p_note: note });
  if (error) {
    const mapped = MAP[error.message.trim()];
    if (mapped) return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    if (error.code === "42883" || error.code === "PGRST202") return NextResponse.json({ error: "Spot-checks are not set up yet" }, { status: 503 });
    console.error("[spot-check PATCH]", error);
    return NextResponse.json({ error: "Could not save" }, { status: 500 });
  }
  return NextResponse.json(data);
}
