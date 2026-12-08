import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { mapDeadlineRpcError } from "@/lib/scorecard/deadline-rpc";
import { guardPerformance } from "@/lib/scorecard/guard";

const DECISIONS = ["approve", "acknowledge", "reject"] as const;

// POST /api/performance/exceptions/[id]/decision { decision, note? } (tasks 512 / 526) — D5. The rules live in the database:
// decide_deadline_change() (migration 219, replaced by 221 and 224) needs `performance.approve_exception`, refuses the project's owner
// (403 own_project) and the person who recorded the change (403 own_change), makes a decision final (409), and pairs approve with excusable
// rows and acknowledge with the rest (422 otherwise). Excusable = scope_change / client_delay whose reason was logged on or before the
// deadline IN FORCE when the change was made (rule B, migration 224): the baseline moved by the entity's earlier APPROVED extensions, so a
// chained extension can be approved only after its predecessor. Same rule as committedDate() in src/lib/scorecard/deadline.ts.
// Task 581: guardPerformance() first (session, staff role, nav.team_performance), like every Team Performance route; the RPC still re-checks.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const supabase = await createClient();

  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  if (!(DECISIONS as readonly string[]).includes(body?.decision)) {
    return NextResponse.json({ error: `decision must be one of: ${DECISIONS.join(", ")}` }, { status: 400 });
  }
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return NextResponse.json({ error: "note must be a string" }, { status: 400 });

  const { error } = await supabase.rpc("decide_deadline_change", { p_id: Number(id), p_decision: body.decision, p_note: body.note ?? null });
  if (error) {
    const mapped = mapDeadlineRpcError(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
  return NextResponse.json({ ok: true });
}
