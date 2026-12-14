import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { readPhaseId } from "@/lib/tasks/work-breakdown-names";
import { adminClient } from "@/lib/supabase/admin";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { MILESTONE_COLS, visiblePhases } from "@/lib/projects/work-breakdown-visibility";

// Task 252 — generic-engine (Access/Access Plus/FlowForge/StackShift II without the
// customer_phases opt-in) counterpart to StackShift I's PATCH .../programme/phase: "Jump to
// phase" for a project whose plan lives in milestones/tasklists instead of customer_phases. On a
// not-yet-started programme it mirrors that route's backdate math (mirrors seedAndStartProgramme's own "land today on the target's
// day_start" convention), but simpler — no skip-phase concept exists for milestones (task 252
// scope decision), so there's no compression step, just `backdated = now - (dayStart - 1)`.
// Every earlier-by-position milestone is marked "completed" (there's no "skipped" status value in
// this engine's schema); every later one stays/becomes "planned". Read-only outside this action —
// milestone/tasklist/task CRUD itself stays on the Projects module's own tabs (task 247's scope
// decision, unaffected by this route).
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profileRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()

    const profile = await asTestRole(profileRow, user.id, { projectId: (await params).projectId }); // task 476
    // Configurable role permissions (pm + marketing by default; admin/super_admin always): `programme.jump_phase`,
    // plus `programme.start` when this jump would start a not-started programme (checked below).
    const perms = await loadPermissions(profile?.role);
    if (can(perms, "programme.jump_phase") !== "all") {
      return NextResponse.json({ error: "Not permitted to override the programme phase" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const phaseArg = readPhaseId(body); // task 430: phase_id (wins) or its old name milestone_id
    const milestoneId = typeof phaseArg.raw === "string" ? phaseArg.raw : null;
    if (!milestoneId) {
      return NextResponse.json({ error: "phase_id (or milestone_id) is required" }, { status: 400 });
    }

    const { projectId } = await params;
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, uses_customer_phases_engine, programme_started_at")
      .eq("id", projectId)
      .single();
    if (projectError || !project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (!project.programme_started_at && can(perms, "programme.start") !== "all") {
      return NextResponse.json({ error: "Not permitted to start the programme" }, { status: 403 });
    }
    if (project.uses_customer_phases_engine) {
      return NextResponse.json({ error: "This project uses the StackShift I programme engine — use the phase route instead" }, { status: 400 });
    }

    const { data: milestones, error: milestonesError } = await visiblePhases(supabase
      .from("project_phases")
      .select("id, position, day_start")
      .eq("project_id", projectId));
    if (milestonesError || !milestones) {
      console.error("PATCH /api/projects/[projectId]/programme/generic-phase milestones fetch error:", milestonesError);
      return NextResponse.json({ error: "Failed to load milestones" }, { status: 500 });
    }
    const target = milestones.find((m) => m.id === milestoneId);
    if (!target) {
      return NextResponse.json({ error: "milestone_id does not belong to this project" }, { status: 400 });
    }

    // A milestone with no day range (legacy row seeded before task 252, or a manually-added one
    // with the range left blank) can still be jumped to — it just doesn't move `programme_started_at`.
    // Task 455: an already-started programme keeps its kickoff — only a first start is backdated.
    if (target.day_start != null && !project.programme_started_at) {
      const backdated = new Date();
      backdated.setDate(backdated.getDate() - (target.day_start - 1));
      const { error: dateError } = await adminClient
        .from("projects")
        .update({ programme_started_at: backdated.toISOString() })
        .eq("id", projectId);
      if (dateError) {
        console.error("PATCH /api/projects/[projectId]/programme/generic-phase backdate error:", dateError);
        return NextResponse.json({ error: "Failed to update programme start date" }, { status: 500 });
      }
    } else if (!project.programme_started_at) {
      const { error: startError } = await adminClient
        .from("projects")
        .update({ programme_started_at: new Date().toISOString() })
        .eq("id", projectId);
      if (startError) {
        console.error("PATCH /api/projects/[projectId]/programme/generic-phase start error:", startError);
        return NextResponse.json({ error: "Failed to start the programme" }, { status: 500 });
      }
    }

    const targetPosition = target.position ?? -Infinity;
    const updates = milestones.map((m) => {
      const status = m.id === milestoneId ? "active" : (m.position ?? Infinity) < targetPosition ? "completed" : "planned";
      // Task 430 C2: the milestones view's WITH CHECK also applied to service-role writes; the explicit filter keeps a hidden Phase 1 untouched.
      return visiblePhases(adminClient.from("project_phases").update({ status }).eq("id", m.id));
    });
    const results = await Promise.all(updates);
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      console.error("PATCH /api/projects/[projectId]/programme/generic-phase status update error:", failed.error);
      return NextResponse.json({ error: "Failed to update milestone statuses" }, { status: 500 });
    }

    const [{ data: updatedMilestones }, { data: updatedProject }] = await Promise.all([
      visiblePhases(supabase.from("project_phases").select(MILESTONE_COLS).eq("project_id", projectId)),
      supabase.from("projects").select("programme_started_at").eq("id", projectId).single(),
    ]);
    return NextResponse.json({ milestones: updatedMilestones ?? [], programme_started_at: updatedProject?.programme_started_at ?? null });
  } catch (err) {
    console.error("PATCH /api/projects/[projectId]/programme/generic-phase unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
