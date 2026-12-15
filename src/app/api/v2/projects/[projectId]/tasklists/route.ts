import { asTestRole } from "@/lib/test-data";
import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withDeliverableAliases } from "@/lib/tasks/work-breakdown-names";
import { TASKLIST_COLS, visibleDeliverables, hiddenPhaseIds } from "@/lib/projects/work-breakdown-visibility";

// GET /api/v2/projects/[projectId]/tasklists — list a project's task lists (task 333's
// "Create Task from a ticket thread" flow needs them for the New Task modal's Task List
// picker; the project-detail page loads them server-side, so this route was POST-only before).
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase.from("projects").select("id").eq("project_id", projectId).single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const { data, error } = await visibleDeliverables(supabase
    .from("project_deliverables")
    .select(TASKLIST_COLS)
    .eq("project_id", project.id), await hiddenPhaseIds(supabase, project.id))
    .order("position", { ascending: true, nullsFirst: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json(withDeliverableAliases(data ?? []));
}

// POST /api/v2/projects/[projectId]/tasklists — create a tasklist (task 205's New Task modal
// "select or create a task list" flow creates one inline, before the task itself is submitted).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profileRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()

  const profile = await asTestRole(profileRow, user.id, { projectId }); // task 476
  if (!profile || !hasPermission(await loadPermissions(profile.role), "projects.manage_tasklists")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: project } = await supabase.from("projects").select("id").eq("project_id", projectId).single();
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  if (!body.name?.trim()) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }

  // Task 430 C2: written to project_deliverables; `source` takes the table default 'manual' (as the view insert did) and the list has no phase, so it is visible.
  const { data, error } = await supabase
    .from("project_deliverables")
    .insert({
      project_id: project.id,
      name: body.name.trim(),
    })
    .select(TASKLIST_COLS)
    .single();

  if (error) {
    console.error("[api/v2/projects/[id]/tasklists] create failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json(withDeliverableAliases(data), { status: 201 });
}
