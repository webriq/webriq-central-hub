import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DATE_RE, mapDeadlineRpcError, UUID_RE } from "@/lib/scorecard/deadline-rpc";

const TYPES = ["task", "ticket", "project_phase"] as const;

// POST /api/v2/deadline-changes/baseline-correction { entity_type, entity_id, new_date, note } (task 512) — fixes a wrongly typed
// baseline. admin / super_admin / pm, note required; logged as reason 'baseline_correction' (never approvable, never excused).
// correct_baseline() (migration 219) enforces the role and test-data rules; programme phases are refused (task 532).
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (!(TYPES as readonly string[]).includes(body?.entity_type) || typeof body?.entity_id !== "string" || !UUID_RE.test(body.entity_id)) {
    return NextResponse.json({ error: "entity_type (task, ticket or project_phase) and entity_id are required" }, { status: 400 });
  }
  if (typeof body.new_date !== "string" || !DATE_RE.test(body.new_date)) return NextResponse.json({ error: "new_date must be YYYY-MM-DD" }, { status: 400 });
  if (typeof body.note !== "string" || !body.note.trim()) return NextResponse.json({ error: "note is required" }, { status: 400 });

  const { data, error } = await supabase.rpc("correct_baseline", {
    p_entity_type: body.entity_type,
    p_entity_id: body.entity_id,
    p_new_date: body.new_date,
    p_note: body.note,
  });
  if (error) {
    const mapped = mapDeadlineRpcError(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
  return NextResponse.json(data);
}
