import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { asTestRole } from "@/lib/test-data";
import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { touchProject } from "@/lib/projects/touch-project";
import { adminClient } from "@/lib/supabase/admin";
import { readPhaseId, withDeliverableAliases } from "@/lib/tasks/work-breakdown-names";
import { TASKLIST_COLS, visiblePhases, isPhaseHidden } from "@/lib/projects/work-breakdown-visibility";

// PATCH /api/v2/tasklists/[tasklistId] — task 487: reorder a task list and/or move it to another phase.
// Body: { position?: number, milestone_id?: string | null } (task 430 PR A: `phase_id` is accepted too and wins). `projects.manage_tasklists` (RLS: project_deliverables_write).
// A phase change also moves the list's tasks' phase_id, keeping the "task inherits its list's phase" invariant.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ tasklistId: string }> }) {
  const { tasklistId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const hasPosition = typeof body.position === "number" && Number.isFinite(body.position);
  const phaseArg = readPhaseId(body);
  const hasMilestone = phaseArg.has;
  if (!hasPosition && !hasMilestone) return NextResponse.json({ error: "position or milestone_id (phase_id) is required" }, { status: 400 });
  if (hasMilestone && phaseArg.raw !== null && typeof phaseArg.raw !== "string") {
    return NextResponse.json({ error: "milestone_id (phase_id) must be an id or null" }, { status: 400 });
  }

  const [{ data: list }, { data: profileRow }] = await Promise.all([
    supabase.from("project_deliverables").select("project_id, milestone_id:phase_id").eq("id", tasklistId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  // The old `tasklists` view hid a list in a hidden Phase 1: that was a 404 here.
  if (!list || (list.milestone_id && (await isPhaseHidden(supabase, list.milestone_id)))) return NextResponse.json({ error: "Task list not found" }, { status: 404 });
  const profile = await asTestRole(profileRow, user.id, { projectId: list.project_id });
  if (!profile || !hasPermission(await loadPermissions(profile.role), "projects.manage_tasklists")) {
    return NextResponse.json({ error: "Not permitted to rearrange task lists" }, { status: 403 });
  }

  const milestoneId: string | null = hasMilestone ? (phaseArg.raw as string | null) : list.milestone_id;
  if (hasMilestone && milestoneId) {
    const { data: m } = await visiblePhases(supabase.from("project_phases").select("project_id").eq("id", milestoneId)).maybeSingle();
    if (m?.project_id !== list.project_id) return NextResponse.json({ error: "Phase is not in this project" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("project_deliverables")
    .update({
      ...(hasPosition ? { position: body.position } : {}),
      ...(hasMilestone ? { phase_id: milestoneId } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tasklistId)
    .select(TASKLIST_COLS)
    .single();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Not permitted" }, { status: 403 });

  if (hasMilestone && milestoneId !== list.milestone_id) {
    // Task 509d — service role: the caller already passed projects.manage_tasklists on the list above (RLS); the
    // phase sync is a consequence of that, not a task edit (tasks_guard_update, migration 214, would refuse it for a role
    // that manages lists but has no tasks.edit / tasks.move on every task in the list).
    const { error: taskErr } = await adminClient.from("tasks").update({ phase_id: milestoneId }).eq("deliverable_id", tasklistId).eq("project_id", list.project_id);
    if (taskErr) console.error("[api/v2/tasklists/[id]] task phase sync failed:", taskErr.message);
    touchProject(list.project_id);
  }
  return NextResponse.json(withDeliverableAliases(data));
}
