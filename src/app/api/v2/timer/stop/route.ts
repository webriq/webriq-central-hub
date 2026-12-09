import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { attachTaskTitle } from "@/lib/timer/serialize";
import { loadReconciledTimer } from "@/lib/timer/reconcile-apply";
import { linkBreaksToLog } from "@/lib/timer/breaks";
import { appendTimerEvent, type TimerEvent } from "@/lib/timer/timeline";
import { touchProject } from "@/lib/projects/touch-project";

// POST /api/v2/timer/stop — computes final hours server-side (never trust a client-supplied
// duration), logs to time_logs (task_id or issue_id, task 234 widens this from task-only), then
// clears the timer portion of the row. If a break is still active, the row survives with only
// its break_* fields (a break can outlive the task/issue timer that triggered it); otherwise the
// row is deleted.
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Task 439 — reconcile first so a break that already expired is closed at its real expiry.
  const existing = await loadReconciledTimer(supabase, user.id);

  if (!existing || (!existing.task_id && !existing.issue_id) || !existing.project_id) {
    return NextResponse.json({ error: "No active timer to stop" }, { status: 400 });
  }

  const runningSeconds =
    existing.status === "running" && existing.segment_started_at
      ? Math.max(0, (Date.now() - new Date(existing.segment_started_at).getTime()) / 1000)
      : 0;
  const totalSeconds = existing.accumulated_seconds + runningSeconds;
  const hours = totalSeconds / 3600;

  const now = new Date().toISOString();
  const timeline = appendTimerEvent(existing.timeline, { type: "stopped", at: now });
  const startTime = (existing.timeline as TimerEvent[] | null)?.[0]?.at ?? null;

  // Claim the timer before logging: two concurrent stops (double-click, header widget + task page, two tabs) both read the
  // same running timer and each inserted a time log. The updated_at guard lets exactly one of them through.
  const { data: claimed, error: claimError } = await supabase
    .from("active_timers")
    .update({
      task_id: null,
      issue_id: null,
      project_id: null,
      status: null,
      accumulated_seconds: 0,
      segment_started_at: null,
      updated_at: now,
    })
    .eq("id", existing.id)
    .eq("updated_at", existing.updated_at)
    .select()
    .maybeSingle();
  if (claimError) return NextResponse.json({ error: claimError.message }, { status: 400 });
  if (!claimed) return NextResponse.json({ error: "Timer already stopped" }, { status: 409 });

  if (hours > 0) {
    const { data: log, error: logError } = await supabase.from("time_logs").insert({
      task_id: existing.task_id,
      issue_id: existing.issue_id,
      project_id: existing.project_id,
      employee_id: user.id,
      date_logged: now.slice(0, 10),
      hours,
      source: "timer",
      billable: false,
      start_time: startTime,
      end_time: now,
      timeline,
    }).select("id").single();
    if (logError) {
      console.error("[api/v2/timer/stop] time_logs insert failed:", logError.message);
      // Put the timer back so the session is not lost.
      await supabase.from("active_timers").update({
        task_id: existing.task_id,
        issue_id: existing.issue_id,
        project_id: existing.project_id,
        status: existing.status,
        accumulated_seconds: existing.accumulated_seconds,
        segment_started_at: existing.segment_started_at,
        updated_at: new Date().toISOString(),
      }).eq("id", existing.id);
      return NextResponse.json({ error: logError.message }, { status: 400 });
    }
    if (startTime && log) await linkBreaksToLog(supabase, user.id, log.id, startTime);
    touchProject(existing.project_id);
  }

  // A break can outlive the task/issue timer that triggered it: keep the row with only its break_* fields.
  if (existing.break_type) return NextResponse.json({ hours, timer: await attachTaskTitle(supabase, claimed) });

  const { error: deleteError } = await supabase.from("active_timers").delete().eq("id", existing.id);
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 400 });
  return NextResponse.json({ hours, timer: null });
}
