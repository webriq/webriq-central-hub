import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { getTaskEditPermission } from "@/lib/tasks/permissions";
import { addProjectMember } from "@/lib/programme/phase-membership";
import { touchProject } from "@/lib/projects/touch-project";
import { loadPermissions } from "@/lib/permissions/load";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { applyDueDate, loadCommittedDate } from "@/lib/scorecard/set-due-date";
import { FOR_CLIENT_APPROVAL, parseAcceptance } from "@/lib/scorecard/acceptance";
import { applyStatus } from "@/lib/scorecard/acceptance-rpc";
import { readPhaseId, withTaskAliases } from "@/lib/tasks/work-breakdown-names";
import { scheduleTaskStatusDm } from "@/lib/cliq/notify";

const VALID_STATUS = ["open", "in_progress", "ready_for_qa", "testing_completed", "for_client_approval", "ready_to_merge", "post_live_qa", "closed"] as const;
const VALID_PRIORITY = ["low", "normal", "high", "critical"] as const;
type TaskUpdate = Database["public"]["Tables"]["tasks"]["Update"];

// Task 209 — fields an assignee-only developer (not the creator) may still touch: status
// (value-restricted separately, see getTaskEditPermission) and position, since drag-and-drop
// board moves always send both together and position alone is cosmetic ordering, not a "detail".
const ASSIGNEE_ALLOWED_FIELDS = new Set(["status", "position"]);

// PATCH /api/v2/tasks/[taskId]
// Partial update — also the drag-and-drop endpoint (status + position).
// RLS: PM/Admin full write; developers may write to tasks they created or are assigned to
// (migration 092) — but field/value restriction for the assignee-only case is enforced here,
// via getTaskEditPermission (single source of truth, shared with the client-side UI gating).
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ taskId: string }> }
) {
  const { taskId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: existingTask }, { data: profileRow }] = await Promise.all([
    supabase.from("tasks").select("created_by, assignees, project_id, status").eq("id", taskId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  if (!existingTask) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  // Task 476 — a Test User acts as pm on a test project (D4).
  const profile = await asTestRole(profileRow, user.id, { projectId: existingTask.project_id });
  const perm = getTaskEditPermission(profile?.role, user.id, existingTask, await loadPermissions(profile?.role));
  if (!perm.canChangeStatus && !perm.canEditDetails && !perm.canAssign) {
    return NextResponse.json({ error: "You don't have permission to edit this task" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));

  // Task 509d — `assignees` is its own key (`tasks.assign`), independent of the edit tier: the edit tier no longer
  // covers it, and a role with only `tasks.assign` may set just that field (plus what a status-only assignee may).
  const disallowed = Object.keys(body).filter((f) =>
    f === "assignees" ? !perm.canAssign : !perm.canEditDetails && !ASSIGNEE_ALLOWED_FIELDS.has(f)
  );
  if (disallowed.length > 0) {
    return NextResponse.json({ error: `Not permitted to edit: ${disallowed.join(", ")}` }, { status: 403 });
  }

  // Task 512 — a due-date change goes through set_due_date() (date + reason in one transaction, logged in deadline_changes;
  // baseline set once). Whether a later / cleared date needs a reason is DATE_CHANGE_REASON_REQUIRED (src/lib/scorecard/deadline.ts).
  let dueDateSaved = false;
  if (perm.canEditDetails && "due_date" in body) {
    const dc = parseDateChange(body.date_change);
    if (!dc.ok) return NextResponse.json({ error: dc.error }, { status: 400 });
    const applied = await applyDueDate(supabase, "task", taskId, body.due_date || null, dc.value);
    if (!applied.ok) return NextResponse.json(applied.body, { status: applied.status });
    dueDateSaved = true;
  }

  const patch: TaskUpdate = { updated_at: new Date().toISOString() };

  if (perm.canEditDetails) {
    if (typeof body.title === "string") patch.title = body.title.trim();
    if ("description" in body) patch.description = body.description?.trim?.() || null;
    const phase = readPhaseId(body); // Task 430 PR A: phase_id (wins) or milestone_id
    if (phase.has) patch.milestone_id = phase.value;
    // Task 338 — `start_date` and `estimate_hours` were already being sent by the Task Detail
    // page (`_task-detail.tsx`) but were silently dropped here (never mapped into `patch`),
    // so those edits no-op'd. Also surface `start_time` / `due_time` / `notes` (task 274's
    // migration-110 columns) now that Task Detail edits them.
    if ("start_date" in body) patch.start_date = body.start_date || null;
    if ("start_time" in body) patch.start_time = body.start_time || null;
    if ("due_time" in body) patch.due_time = body.due_time || null;
    if ("notes" in body) patch.notes = body.notes?.trim?.() || null;
    if ("estimate_hours" in body) {
      patch.estimate_hours = typeof body.estimate_hours === "number" && Number.isFinite(body.estimate_hours)
        ? body.estimate_hours
        : null;
    }
    if ("labels" in body) patch.labels = Array.isArray(body.labels) ? body.labels : null;
    if (typeof body.priority === "string") {
      if (!(VALID_PRIORITY as readonly string[]).includes(body.priority)) {
        return NextResponse.json({ error: "invalid priority" }, { status: 400 });
      }
      patch.priority = body.priority as (typeof VALID_PRIORITY)[number];
    }
  }
  if ("assignees" in body) {
    patch.assignees = Array.isArray(body.assignees) ? body.assignees : null;
    // Task 287 — reassigning a task grants each new assignee persistent project access
    // (project_members), so it survives the task being unassigned/deleted later.
    if (patch.assignees && patch.assignees.length > 0) {
      void Promise.all(
        patch.assignees.map((assigneeId) => addProjectMember(existingTask.project_id, assigneeId, user.id))
      ).catch((err) => console.error("[api/v2/tasks/[id]] project_members sync failed:", err));
    }
  }
  if (typeof body.position === "number") patch.position = body.position;
  if (typeof body.status === "string") {
    if (!(VALID_STATUS as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: "invalid status" }, { status: 400 });
    }
    if (perm.allowedStatusValues !== "all" && !perm.allowedStatusValues.includes(body.status as (typeof VALID_STATUS)[number])) {
      return NextResponse.json({ error: "Not permitted to set this status" }, { status: 403 });
    }
    patch.status = body.status as (typeof VALID_STATUS)[number];
  }

  // Task 523 — leaving for_client_approval goes through set_status_with_acceptance() (status + the client's outcome in one
  // transaction). Whether a pm / admin MUST give the outcome is ACCEPTANCE_OUTCOME_REQUIRED (src/lib/scorecard/acceptance.ts).
  // Every other status change stays in the plain update below.
  let statusSaved = false;
  if (patch.status && existingTask.status === FOR_CLIENT_APPROVAL && patch.status !== FOR_CLIENT_APPROVAL) {
    const acc = parseAcceptance(body.acceptance);
    if (!acc.ok) return NextResponse.json({ error: acc.error }, { status: 400 });
    const applied = await applyStatus(supabase, "task", taskId, patch.status, existingTask.status, acc.value, profile?.role, "tasks");
    if (!applied.ok) return NextResponse.json(applied.body, { status: applied.status });
    delete patch.status;
    statusSaved = true;
  }

  const { data, error } = await supabase
    .from("tasks")
    .update(patch)
    .eq("id", taskId)
    .select()
    .single();

  if (error || !data) {
    if (error) console.error("[api/v2/tasks/[id]] patch failed:", error.message);
    if (dueDateSaved || statusSaved) {
      // The date (with its reason) and the status (with the client's outcome) are already saved in their own transactions; name what was not.
      const notSaved = Object.keys(patch).filter((k) => k !== "updated_at");
      const saved = [...(dueDateSaved ? ["due_date"] : []), ...(statusSaved ? ["status"] : [])];
      return NextResponse.json({ error: `${saved.includes("due_date") ? "Due date" : "Status"} saved, but the other fields were not`, saved, not_saved: notSaved }, { status: 500 });
    }
    return NextResponse.json({ error: error?.message ?? "Task not found or not permitted" }, { status: 403 });
  }
  // Task 417 — a position-only PATCH is cosmetic board reordering, not work on the project.
  if (Object.keys(body).some((k) => k !== "position")) touchProject(existingTask.project_id);
  // Task 460 — Cliq DM on a real status change (same-status and position-only PATCHes send nothing).
  if (data.status !== existingTask.status) scheduleTaskStatusDm({ actorId: user.id, taskId, from: existingTask.status, to: data.status });
  return NextResponse.json(withTaskAliases(dueDateSaved ? { ...data, committed_date: await loadCommittedDate(supabase, "task", taskId) } : data));
}

// DELETE /api/v2/tasks/[taskId]  — delete (cascades subtasks). Task 509d: `tasks.delete` (defaults: pm all, developer
// own = tasks they created; migration 111 is the RLS backstop). The old route had no API check, so a row RLS filtered out
// deleted nothing and still answered {ok:true}; now the key is checked first and a zero-row delete is a 403.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ taskId: string }> }
) {
  const { taskId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: existingTask }, { data: profileRow }] = await Promise.all([
    supabase.from("tasks").select("created_by, assignees, project_id").eq("id", taskId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  if (!existingTask) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  const profile = await asTestRole(profileRow, user.id, { projectId: existingTask.project_id });
  const perm = getTaskEditPermission(profile?.role, user.id, existingTask, await loadPermissions(profile?.role));
  if (!perm.canDelete) {
    return NextResponse.json({ error: "You don't have permission to delete this task" }, { status: 403 });
  }

  const { data: deleted, error } = await supabase.from("tasks").delete().eq("id", taskId).select("id");
  if (error) {
    console.error("[api/v2/tasks/[id]] delete failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!deleted || deleted.length === 0) {
    return NextResponse.json({ error: "Task not found or not permitted" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
