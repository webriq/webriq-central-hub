import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin"; // TRANSITIONAL: only the fallback while migration 221 is unapplied; can go once 221 is applied
import { saveProgrammeKickoff } from "@/lib/programme/store";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { canEditKickoff, kickoffTimestamp, parseKickoffDate } from "@/lib/programme/note-rules";

// Task 455 — set a running programme's kickoff (projects.programme_started_at) to the PM-confirmed
// date. admin/super_admin/pm. Only the kickoff and the derived phase/deliverable start/due dates
// change, plus Onboard's (phase 1) actual_start_date, which always equals the kickoff. Phase status and every other actual date
// are untouched. Task 532: written by apply_programme_kickoff() (SECURITY DEFINER, role re-checked inside) in one transaction.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profileRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()

    const profile = await asTestRole(profileRow, user.id, { projectId: (await params).projectId }); // task 476
    if (!canEditKickoff(profile?.role)) {
      return NextResponse.json({ error: "Not permitted to change the kickoff date" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    // "Today" in the furthest-ahead timezone (UTC+14), so a PM whose local date is already tomorrow relative
    // to UTC can still pick their own today.
    const latestTodayYmd = new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
    const parsed = parseKickoffDate(body?.kickoff_date, latestTodayYmd);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { projectId } = await params;
    const { data: project } = await supabase
      .from("projects")
      .select("id, programme_started_at")
      .eq("id", projectId)
      .neq("status", "deleted")
      .maybeSingle();
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (!project.programme_started_at) {
      return NextResponse.json({ error: "The programme hasn't started yet — start it first" }, { status: 409 });
    }

    // Task 532: a later change after the first confirmation carries { reason, note } (422 date_change_required once task 514 enforces it).
    const dateChange = parseDateChange(body?.date_change);
    if (!dateChange.ok) return NextResponse.json({ error: dateChange.error }, { status: 400 });

    const startedAt = kickoffTimestamp(parsed.ymd);
    // ONE transaction through apply_programme_kickoff() with the CALLER's client (role checked in the RPC; recorded_by = the person):
    // programme_started_at, phase 1's actual_start_date (the kickoff IS Onboard's start date), every derived date, and on the first
    // save the confirmation + baselines. A failure changes nothing. adminClient is only the fallback while migration 221 is unapplied.
    const saved = await saveProgrammeKickoff(supabase, adminClient, projectId, { startedAt, kickoffYmd: parsed.ymd, dateChange: dateChange.value });
    if (!saved.ok) return NextResponse.json(saved.failure.body, { status: saved.failure.status });

    return NextResponse.json({
      ok: true,
      programme_started_at: startedAt,
      phases_moved: saved.phases_moved,
      deliverables_moved: saved.deliverables_moved,
      first_confirmation: saved.first_confirmation,
    });
  } catch (err) {
    console.error("PATCH .../programme/kickoff unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
