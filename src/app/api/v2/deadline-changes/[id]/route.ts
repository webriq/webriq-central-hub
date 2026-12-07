import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { mapDeadlineRpcError } from "@/lib/scorecard/deadline-rpc";

// PATCH /api/v2/deadline-changes/[id] { reason, note?, linked_task_id? } (task 512) — adds a reason afterwards to a change that was
// logged without one (import / poll / MCP rows). admin / super_admin / pm only, only while the row has no reason and no decision;
// reason_set_at = now(), so a late reason is never "in time". add_deadline_reason() (migration 219) enforces all of it.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  if (typeof body?.reason !== "string") return NextResponse.json({ error: "reason is required" }, { status: 400 });
  const dc = parseDateChange({ reason: body.reason, note: body.note, linked_task_id: body.linked_task_id });
  if (!dc.ok || !dc.value) return NextResponse.json({ error: dc.ok ? "reason is required" : dc.error }, { status: 400 });

  const { error } = await supabase.rpc("add_deadline_reason", {
    p_id: Number(id),
    p_reason: dc.value.reason,
    p_note: dc.value.note ?? null,
    p_linked_task_id: dc.value.linked_task_id ?? null,
  });
  if (error) {
    const mapped = mapDeadlineRpcError(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
  return NextResponse.json({ ok: true });
}
