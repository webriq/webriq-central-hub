import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { generalTasklistId } from "@/app/(hub)/projects/_shared/_tasks/_task-tree";
import { TASKLIST_COLS, visiblePhases, visibleDeliverables, hiddenPhaseIds, isPhaseHidden } from "@/lib/projects/work-breakdown-visibility";

type Tasklist = Database["public"]["Tables"]["tasklists"]["Row"];
export type PhaseTasklist =
  | { tasklistId: string; created: Tasklist | null }
  | { error: string; status: number };

// Task 502 — the task list a "move to phase" lands in. The Tasks tab derives a task's phase from its
// list (tasks.deliverable_id → project_deliverables.phase_id), so moving by phase means picking a list:
//   • milestoneId set  → that phase's first list (same order as the tree: position, then created_at);
//                        none yet → create one named after the phase (D1).
//   • milestoneId null → the project's General list (migration 183 keeps one per project).
// Runs on the caller's session. `canCreateList` is `projects.manage_tasklists` (task 509d; it replaced the hard-coded
// admin | super_admin | pm list and mirrors the tasklists RLS of migration 201); the 42501 check below is the backstop.
const PM_ONLY = { error: "Only a PM can add this phase's first task list", status: 403 } as const;

export async function resolvePhaseTasklist(
  supabase: SupabaseClient<Database>,
  projectUuid: string,
  milestoneId: string | null,
  canCreateList: boolean,
): Promise<PhaseTasklist> {
  if (milestoneId === null) {
    const { data: lists } = await visibleDeliverables(supabase.from("project_deliverables").select("id, name, milestone_id:phase_id").eq("project_id", projectUuid), await hiddenPhaseIds(supabase, projectUuid));
    const id = generalTasklistId(lists ?? []);
    return id ? { tasklistId: id, created: null } : { error: "This project has no General list", status: 409 };
  }

  const { data: milestone } = await visiblePhases(supabase.from("project_phases").select("id, name, project_id").eq("id", milestoneId)).maybeSingle();
  if (!milestone || milestone.project_id !== projectUuid) return { error: "Phase not found in this project", status: 400 };

  const { data: existing } = await supabase
    .from("project_deliverables")
    .select("id")
    .eq("phase_id", milestoneId)
    .order("position", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing) return { tasklistId: existing.id, created: null };
  if (!canCreateList) return PM_ONLY;

  const { data: created, error } = await supabase
    .from("project_deliverables")
    .insert({ project_id: projectUuid, name: milestone.name, phase_id: milestoneId, position: 1 })
    .select(TASKLIST_COLS)
    .single();
  if (error || !created) {
    if (error?.code === "42501") return PM_ONLY; // RLS denied the insert
    console.error("[resolvePhaseTasklist] create failed:", error?.message);
    return { error: error?.message ?? "Couldn't create the task list", status: 500 };
  }
  return { tasklistId: created.id, created: created as Tasklist }; // same columns as the view row (TASKLIST_COLS); only the nullability of is_default differs in the generated types
}

// Task 547 — a task's phase is its list's phase (tasks.deliverable_id → project_deliverables.phase_id), but the
// create routes saved `phase_id = null` when the form sent only a list. This resolves the list's
// phase (null when the list has none, isn't in this project, or the read fails — never throws), so the
// stored column agrees with what the Tasks tab derives. Runs on the caller's session.
export async function milestoneForTasklist(
  supabase: SupabaseClient<Database>,
  projectUuid: string,
  tasklistId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("project_deliverables")
    .select("phase_id")
    .eq("id", tasklistId)
    .eq("project_id", projectUuid)
    .maybeSingle();
  // The old `tasklists` view hid a list in a hidden Phase 1: that read answered null.
  if (!data?.phase_id || (await isPhaseHidden(supabase, data.phase_id))) return null;
  return data.phase_id;
}

// The phase a new task is stored with: an explicit phase (`phase_id`, or its old name `milestone_id`) always wins; otherwise the list's phase.
export async function milestoneForNewTask(
  supabase: SupabaseClient<Database>,
  projectUuid: string,
  explicitMilestoneId: string | null | undefined,
  tasklistId: string | null | undefined,
): Promise<string | null> {
  if (explicitMilestoneId) return explicitMilestoneId;
  return tasklistId ? milestoneForTasklist(supabase, projectUuid, tasklistId) : null;
}
