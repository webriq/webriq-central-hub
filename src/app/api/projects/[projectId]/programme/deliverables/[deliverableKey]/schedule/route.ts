import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { asDisplayDay, displayDayToYmd } from "@/lib/programme/calendar";
import { getProgrammeDeliverable, getProgrammePhase, saveDeliverableSchedule } from "@/lib/programme/store";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { loadCommittedDate } from "@/lib/scorecard/set-due-date";


export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; deliverableKey: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profileRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()

    const profile = await asTestRole(profileRow, user.id, { projectId: (await params).projectId }); // task 476
    if (!profile?.role || can(await loadPermissions(profile.role), "programme.reschedule") !== "all") {
      return NextResponse.json({ error: "Not permitted to update programme deliverables" }, { status: 403 });
    }

    const body = await request.json();
    // Task 532: after the kickoff is confirmed a LATER day_end needs { reason, note } (422 date_change_required once task 514 enforces it);
    // earlier or day_start-only changes never do.
    const dateChange = parseDateChange(body?.date_change);
    if (!dateChange.ok) return NextResponse.json({ error: dateChange.error }, { status: 400 });
    const phaseNumber = Number(body?.phase_number);
    const dayStart = Number(body?.day_start);
    const dayEnd = Number(body?.day_end);

    if (!Number.isInteger(phaseNumber) || phaseNumber <= 0) {
      return NextResponse.json({ error: "phase_number must be a positive integer" }, { status: 400 });
    }
    if (!Number.isInteger(dayStart) || !Number.isInteger(dayEnd)) {
      return NextResponse.json({ error: "day_start and day_end must be integers" }, { status: 400 });
    }
    if (dayStart > dayEnd) {
      return NextResponse.json({ error: "day_start must be less than or equal to day_end" }, { status: 400 });
    }

    const { projectId, deliverableKey } = await params;
    // Task 429 (WP4, decision D-B): body days are DISPLAY-scale — exactly what the Timeline shows — and are stored as-is. The bound is
    // the owning phase's own stored display window (already skip-compressed and duration-scaled), so no calendar maths is needed.
    const phase = await getProgrammePhase(supabase, projectId, phaseNumber);
    if (!phase) {
      return NextResponse.json({ error: "Unknown phase for that project" }, { status: 400 });
    }
    const deliverable = await getProgrammeDeliverable(supabase, projectId, phaseNumber, deliverableKey);
    if (!deliverable) {
      return NextResponse.json({ error: "Unknown deliverable for that phase" }, { status: 400 });
    }
    if (phase.day_start === null || phase.day_end === null) {
      return NextResponse.json({ error: `Phase ${phaseNumber} has no scheduled day range` }, { status: 400 });
    }
    if (dayStart < phase.day_start || dayEnd > phase.day_end) {
      return NextResponse.json(
        { error: `day_start/day_end must fall within phase ${phaseNumber}'s range (${phase.day_start}-${phase.day_end})` },
        { status: 400 }
      );
    }

    // The derived calendar dates move with the days (null while the programme has no start date).
    const { data: project } = await supabase.from("projects").select("programme_started_at").eq("id", projectId).maybeSingle();
    const startedAt = project?.programme_started_at ?? null;
    // One transaction through apply_programme_dates() (caller's client; the RPC re-checks the role). Logged in deadline_changes with the
    // reason when the kickoff is confirmed.
    const saved = await saveDeliverableSchedule(
      supabase,
      projectId,
      deliverable.id,
      {
        dayStart,
        dayEnd,
        startDate: startedAt ? displayDayToYmd(startedAt, asDisplayDay(dayStart)) : null,
        dueDate: startedAt ? displayDayToYmd(startedAt, asDisplayDay(dayEnd)) : null,
      },
      dateChange.value
    );
    if (!saved.ok) {
      if (saved.failure.status === 500) console.error("PATCH .../deliverables/[deliverableKey]/schedule error:", saved.failure.body.error);
      return NextResponse.json(saved.failure.body, { status: saved.failure.status });
    }
    const { data, error } = await supabase.from("project_deliverables").select("*").eq("id", deliverable.id).single();
    if (error || !data) {
      console.error("PATCH .../deliverables/[deliverableKey]/schedule reload error:", error);
      return NextResponse.json({ error: "Schedule saved, but it could not be reloaded" }, { status: 500 });
    }
    const committed_date = await loadCommittedDate(supabase, "project_deliverable", deliverable.id);
    return NextResponse.json({ ...data, committed_date });
  } catch (err) {
    console.error("PATCH .../deliverables/[deliverableKey]/schedule unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
