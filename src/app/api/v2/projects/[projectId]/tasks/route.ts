import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { addProjectMember } from "@/lib/programme/phase-membership";
import { touchProject } from "@/lib/projects/touch-project";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { milestoneForNewTask } from "@/lib/tasks/phase-tasklist";
import { readDeliverableId, readPhaseId, withTaskAliases } from "@/lib/tasks/work-breakdown-names";

const VALID_STATUS = ["open", "in_progress", "ready_for_qa", "testing_completed", "for_client_approval", "ready_to_merge", "post_live_qa", "closed"] as const;
const VALID_PRIORITY = ["low", "normal", "high", "critical"] as const;

// GET /api/v2/projects/[projectId]/tasks  — top-level tasks (no subtasks);
// `?include_subtasks=1` returns subtasks too (task 469 — Time Logs task picker).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase.from("projects").select("id").eq("project_id", projectId).single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const includeSubtasks = req.nextUrl.searchParams.get("include_subtasks") === "1";
  // Paged: with subtasks a large (Zoho-imported) project can exceed PostgREST's 1000-row cap.
  const all: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await excludingChecklist((exclude) => {
      let q = supabase
        .from("tasks")
        .select("*")
        .eq("project_id", project.id)
        .order("position", { ascending: true, nullsFirst: false })
        .order("id")
        .range(from, from + 999);
      if (!includeSubtasks) q = q.is("parent_task_id", null);
      return exclude ? q.eq("kind", "task") : q;
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json(withTaskAliases(all));
}

// POST /api/v2/projects/[projectId]/tasks  — create a task (PM/Admin via RLS)
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase.from("projects").select("id").eq("project_id", projectId).single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  if (!body.title?.trim()) {
    return NextResponse.json({ error: "title is required" }, { status: 400 });
  }
  // Task 211 — required at creation time only; editing an existing task (PATCH) still allows
  // either date to be cleared back to null.
  if (!body.start_date) {
    return NextResponse.json({ error: "start_date is required" }, { status: 400 });
  }
  if (!body.due_date) {
    return NextResponse.json({ error: "due_date is required" }, { status: 400 });
  }
  if (body.status && !VALID_STATUS.includes(body.status)) {
    return NextResponse.json({ error: "invalid status" }, { status: 400 });
  }
  if (body.priority && !VALID_PRIORITY.includes(body.priority)) {
    return NextResponse.json({ error: "invalid priority" }, { status: 400 });
  }

  // Task 547 — a list in a phase puts the task in that phase; an explicit phase (phase_id, or its old name milestone_id) still wins.
  // Task 430 PR A: the new names (phase_id / deliverable_id) win over the old ones; the columns are phase_id / deliverable_id (migration 248; the mirror fills the old ones).
  const phase = readPhaseId(body);
  const deliverable = readDeliverableId(body);
  const milestoneId = await milestoneForNewTask(supabase, project.id, phase.value, deliverable.value);

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      project_id: project.id,
      title: body.title.trim(),
      description: body.description?.trim() || null,
      status: body.status || "backlog",
      priority: body.priority || "normal",
      phase_id: milestoneId,
      deliverable_id: deliverable.value,
      start_date: body.start_date,
      due_date: body.due_date,
      start_time: body.start_time || null,
      due_time: body.due_time || null,
      notes: body.notes?.trim() || null,
      assignees: Array.isArray(body.assignees) ? body.assignees : null,
      labels: Array.isArray(body.labels) ? body.labels : null,
      position: typeof body.position === "number" ? body.position : Date.now(),
      created_by: user.id,
    })
    .select()
    .single();

  if (error) {
    console.error("[api/v2/projects/[id]/tasks] create failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Task 287 — assigning a task grants the assignee persistent project access (project_members),
  // so it survives the task being deleted later. Best-effort: never fail task creation over this.
  if (Array.isArray(body.assignees) && body.assignees.length > 0) {
    await Promise.all(
      body.assignees.map((assigneeId: string) => addProjectMember(project.id, assigneeId, user.id))
    ).catch((err) => console.error("[api/v2/projects/[id]/tasks] project_members sync failed:", err));
  }

  touchProject(project.id);
  return NextResponse.json(withTaskAliases(data), { status: 201 });
}
