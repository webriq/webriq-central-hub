import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hoursRangeError, readDurationHours } from "@/lib/time-logs/duration-hours";
import { ONLY_NON_WORKING_ERROR, workedHoursForPeriod } from "@/lib/timer/period-hours";

// PATCH/DELETE a single time_logs entry (task 214; task 215 moves editing from a raw hours
// number to a start_time/end_time period, hours always recomputed server-side). Ownership is
// already enforced at the DB layer by `time_logs_developer_own` (migration 026 — employee_id =
// auth.uid()), but this route checks ownership explicitly first so a non-owner gets a clean 403
// instead of a silent 0-row update/delete. PATCH never touches `timeline` — a corrected period
// on a timer-sourced entry leaves that entry's recorded event history untouched (task 215
// Decision: edits correct the displayed period, not the historical record of what happened).
async function requireOwnRow(
  supabase: Awaited<ReturnType<typeof createClient>>,
  taskId: string,
  timeLogId: string,
  userId: string
) {
  const { data: row } = await supabase
    .from("time_logs")
    .select("id, employee_id, source, start_time, end_time, hours, timeline")
    .eq("id", timeLogId)
    .eq("task_id", taskId)
    .maybeSingle();
  if (!row) return { error: NextResponse.json({ error: "Time log not found" }, { status: 404 }) };
  if (row.employee_id !== userId) {
    return { error: NextResponse.json({ error: "You can only edit your own time logs" }, { status: 403 }) };
  }
  return { error: null, row };
}

// PATCH /api/v2/tasks/[taskId]/time-logs/[timeLogId] — owner-only edit
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ taskId: string; timeLogId: string }> }
) {
  const { taskId, timeLogId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error: ownError, row } = await requireOwnRow(supabase, taskId, timeLogId, user.id);
  if (ownError || !row) return ownError;

  const body = await req.json().catch(() => ({}));
  const dateLogged = typeof body.date_logged === "string" ? body.date_logged : "";
  const startTime = typeof body.start_time === "string" ? body.start_time : "";
  const endTime = typeof body.end_time === "string" ? body.end_time : "";
  // Task 523 — Duration mode (same rules as PATCH /api/v2/time-logs/[id]): a typed duration is
  // stored as-is with null start_time/end_time; saving a Duration-only entry in Period mode sets
  // both and computes hours from the period as before.
  const durationHours = readDurationHours(body);
  if (!dateLogged) {
    return NextResponse.json({ error: "date_logged is required" }, { status: 400 });
  }
  if (durationHours === null && (!startTime || !endTime)) {
    return NextResponse.json({ error: "start_time and end_time (or duration_hours) are required" }, { status: 400 });
  }

  // Task 440 — timer logs: subtract recorded pauses/breaks inside the new period (Period mode only).
  const period = durationHours === null ? workedHoursForPeriod({
    startIso: startTime,
    endIso: endTime,
    source: row.source,
    timeline: row.timeline,
    stored: { startIso: row.start_time, endIso: row.end_time, hours: Number(row.hours) },
  }) : null;
  if (period?.onlyNonWorking) return NextResponse.json({ error: ONLY_NON_WORKING_ERROR }, { status: 400 });
  const hours = durationHours ?? period?.hours ?? 0;
  const rangeError = hoursRangeError(hours, durationHours !== null);
  if (rangeError) return NextResponse.json({ error: rangeError }, { status: 400 });

  const patch = {
    date_logged: dateLogged,
    start_time: durationHours !== null ? null : startTime,
    end_time: durationHours !== null ? null : endTime,
    hours,
    note: typeof body.note === "string" && body.note.trim() ? body.note.trim() : null,
  };

  const { data: updated, error } = await supabase
    .from("time_logs")
    .update(patch)
    .eq("id", timeLogId)
    .select("id, date_logged, hours, note, source, start_time, end_time, timeline, created_at")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ...updated, can_edit: true });
}

// DELETE /api/v2/tasks/[taskId]/time-logs/[timeLogId] — owner-only delete
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ taskId: string; timeLogId: string }> }
) {
  const { taskId, timeLogId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error: ownError } = await requireOwnRow(supabase, taskId, timeLogId, user.id);
  if (ownError) return ownError;

  const { error } = await supabase.from("time_logs").delete().eq("id", timeLogId);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
