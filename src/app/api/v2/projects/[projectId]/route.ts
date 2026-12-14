import { asTestRole } from "@/lib/test-data";
import { hasPermission } from "@/lib/permissions/can";
import { loadPermissions } from "@/lib/permissions/load";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { withTaskAliases } from "@/lib/tasks/work-breakdown-names";
import type { Database } from "@/types/database";
import { MILESTONE_COLS, visiblePhases } from "@/lib/projects/work-breakdown-visibility";

const VALID_STATUS = ["active", "on_hold", "completed", "archived"] as const;
type ProjectUpdate = Database["public"]["Tables"]["projects"]["Update"];

// Task 501 — current status + merged flag. select("*") so merged_into_project_id (migration 180)
// is read when present without a 42703 when it isn't (same as stackshift-orders link-project).
async function loadArchiveState(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string
): Promise<{ status: string; merged: boolean } | null> {
  const { data } = await supabase.from("projects").select("*").eq("project_id", projectId).neq("status", "deleted").maybeSingle();
  if (!data) return null;
  return { status: data.status, merged: !!(data as { merged_into_project_id?: string | null }).merged_into_project_id };
}

// GET /api/v2/projects/[projectId]  — project + milestones + tasks
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const projectRes = await supabase.from("projects").select("*").eq("project_id", projectId).neq("status", "deleted").single();

  if (projectRes.error || !projectRes.data) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const [milestonesRes, tasksRes] = await Promise.all([
    visiblePhases(supabase.from("project_phases").select(MILESTONE_COLS).eq("project_id", projectRes.data.id)).order("position", { ascending: true, nullsFirst: false }),
    excludingChecklist((exclude) => {
      const q = supabase
        .from("tasks")
        .select("*")
        .eq("project_id", projectRes.data.id)
        .is("parent_task_id", null)
        .order("position", { ascending: true, nullsFirst: false });
      return exclude ? q.eq("kind", "task") : q;
    }),
  ]);

  return NextResponse.json({
    project: projectRes.data,
    milestones: milestonesRes.data ?? [],
    tasks: withTaskAliases(tasksRes.data ?? []),
  });
}

// PATCH /api/v2/projects/[projectId]  — update project. Task 509a: `projects.edit` for details, `projects.manage_tags`
// for tags, `projects.archive` for archive/restore; RLS and the projects_guard_update trigger (migration 201) repeat the checks.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const patch: ProjectUpdate = { updated_at: new Date().toISOString() };
  const { data: roleRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const actor = await asTestRole(roleRow, user.id, { projectId }); // task 476
  const perms = await loadPermissions(actor?.role);
  if (Array.isArray(body.tags) && !hasPermission(perms, "projects.manage_tags")) {
    return NextResponse.json({ error: "Not permitted to change project tags" }, { status: 403 });
  }
  if (Object.keys(body).some((k) => k !== "tags" && k !== "status") && !hasPermission(perms, "projects.edit")) {
    return NextResponse.json({ error: "Not permitted to edit projects" }, { status: 403 });
  }
  if (typeof body.name === "string") patch.name = body.name.trim();
  if (typeof body.description === "string") patch.description = body.description.trim() || null;
  if (typeof body.project_type === "string") patch.project_type = body.project_type;
  if (Array.isArray(body.tags)) patch.tags = body.tags.filter((t: unknown): t is string => typeof t === "string");
  if (typeof body.status === "string") {
    if (!(VALID_STATUS as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: "invalid status" }, { status: 400 });
    }
    patch.status = body.status as (typeof VALID_STATUS)[number];

    // Task 501 — moving a project into or out of `archived` is gated like DELETE, and a merged
    // project (archived by the task 468 merge flow) can't be restored.
    const current = await loadArchiveState(supabase, projectId);
    if (!current) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const crossesArchive = (current.status === "archived") !== (patch.status === "archived");
    if (crossesArchive) {
      if (!hasPermission(perms, "projects.archive")) {
        return NextResponse.json({ error: "Not permitted to archive projects" }, { status: 403 });
      }
      if (current.status === "archived" && current.merged) {
        return NextResponse.json({ error: "Merged projects can't be restored" }, { status: 409 });
      }
    } else if (!hasPermission(perms, "projects.edit")) {
      return NextResponse.json({ error: "Not permitted to edit projects" }, { status: 403 });
    }
  }

  // Task 268 — card-title rename (hover-to-edit + kebab "Rename Project"): reject an empty name
  // outright, and reject a name that collides with any other non-deleted project (case-
  // insensitive) so the UI can offer a "search for the existing one" action instead of a
  // confusing DB-level failure.
  if (patch.name !== undefined) {
    if (!patch.name) {
      return NextResponse.json({ error: "Project name cannot be empty" }, { status: 400 });
    }
    const { data: dupe } = await supabase
      .from("projects")
      .select("id")
      .ilike("name", patch.name)
      .neq("project_id", projectId)
      .neq("status", "deleted")
      .maybeSingle();
    if (dupe) {
      return NextResponse.json({ error: "duplicate_name", name: patch.name }, { status: 409 });
    }
  }

  const { data, error } = await supabase
    .from("projects")
    .update(patch)
    .eq("project_id", projectId)
    .select()
    .single();

  if (error) {
    console.error("[api/v2/projects/[id]] patch failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json(data);
}

// DELETE /api/v2/projects/[projectId]  — soft delete (task 231): sets status = "deleted",
// never removes the row. Tasks/issues/time logs/onboarding data stay intact for recovery/audit.
// Task 247: also renames the project, appending `_deleted_<YYYY-MM-DD>` — makes a soft-deleted
// row unambiguous on any surface that doesn't filter status = "deleted" (task 231's own
// documented out-of-scope list), and frees the clean name for reuse by a new project.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { projectId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profileRow } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const profile = await asTestRole(profileRow, user.id, { projectId }); // task 476
  if (!profile?.role || !hasPermission(await loadPermissions(profile.role), "projects.delete")) {
    return NextResponse.json({ error: "Not permitted to delete projects" }, { status: 403 });
  }

  const { data: existing, error: existingError } = await supabase
    .from("projects")
    .select("status, name")
    .eq("project_id", projectId)
    .single();
  if (existingError || !existing) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  if (existing.status === "deleted") {
    return NextResponse.json({ error: "Project already deleted" }, { status: 400 });
  }

  const deletedName = `${existing.name}_deleted_${new Date().toISOString().slice(0, 10)}`;
  const { data, error } = await supabase
    .from("projects")
    .update({ status: "deleted", name: deletedName, updated_at: new Date().toISOString() })
    .eq("project_id", projectId)
    .select()
    .single();

  if (error) {
    console.error("[api/v2/projects/[id]] delete failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json(data);
}
