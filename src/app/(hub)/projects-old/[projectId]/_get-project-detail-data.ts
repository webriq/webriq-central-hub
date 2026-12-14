import { loadTaskHours } from "@/lib/tasks/hours-totals";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { isProjectVisibleToCurrentUser } from "../_project-access";
import type { Project, Milestone, Tasklist, Task, Ticket } from "../_pm-shared";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { asMilestones, asTasklists, MILESTONE_COLS, TASKLIST_COLS, visiblePhases, visibleDeliverables, hiddenPhaseIds } from "@/lib/projects/work-breakdown-visibility";

export type ProjectDetailData = {
  project: Project;
  companyName: string;
  initialMilestones: Milestone[];
  initialTasklists: Tasklist[];
  initialTasks: Task[];
  initialIssues: Ticket[];
  currentUserId: string;
  currentUserRole: string | null;
  profilesById: Record<string, { full_name: string; avatar_url: string | null }>;
  allMembers: { id: string; full_name: string | null; avatar_url: string | null; role: string }[];
  initialHoursById: Record<string, number>;
};

export async function getProjectDetailData(projectId: string): Promise<ProjectDetailData | null> {
  const supabase = await createClient();

  const { data: project } = await supabase
    .from("projects")
    .select("*")
    .eq("project_id", projectId)
    // Soft-deleted projects (task 231) 404 through this loader — direct/bookmarked links stop
    // resolving once a project is deleted.
    .neq("status", "deleted")
    .single();

  if (!project) return null;
  if (!(await isProjectVisibleToCurrentUser(project.id))) return null;

  const { data: claimsData } = await supabase.auth.getClaims();
  const currentUserId = (claimsData?.claims?.sub as string | undefined) ?? "";

  const hiddenIds = await hiddenPhaseIds(supabase, project.id); // task 430 C2: explicit Phase 1 filter instead of the views
  const [milestonesRes, tasklistsRes, tasksRes, issuesRes, customerRes, profilesRes] = await Promise.all([
    visiblePhases(supabase
      .from("project_phases")
      .select(MILESTONE_COLS)
      .eq("project_id", project.id))
      .order("position", { ascending: true, nullsFirst: false }),
    visibleDeliverables(supabase
      .from("project_deliverables")
      .select(TASKLIST_COLS)
      .eq("project_id", project.id), hiddenIds)
      .order("created_at", { ascending: true }),
    excludingChecklist((exclude) => {
      const q = supabase.from("tasks").select("*").eq("project_id", project.id).order("position", { ascending: true, nullsFirst: false });
      return exclude ? q.eq("kind", "task") : q;
    }),
    supabase
      .from("tickets")
      .select("*")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false }),
    supabase.from("customers").select("company_name").eq("customer_id", project.customer_id).single(),
    // profiles' own RLS (profiles_read_own) only lets a caller read their own row —
    // adminClient bypasses that for this read-only display lookup (assignee/member names).
    adminClient.from("profiles").select("id, full_name, avatar_url, role").in("role", ["developer", "pm", "admin", "super_admin"]).order("full_name", { ascending: true }),
  ]);

  const profilesById: Record<string, { full_name: string; avatar_url: string | null }> = {};
  for (const p of (profilesRes.data ?? [])) {
    profilesById[p.id] = { full_name: p.full_name ?? "", avatar_url: p.avatar_url ?? null };
  }

  // Task 509d — per-task totals through task_hours_totals() (a developer reads only their own and assigned rows after 214).
  const { hours: hoursById, error: hoursError } = await loadTaskHours(supabase, (tasksRes.data ?? []).map((t) => t.id));
  if (hoursError) console.warn("[project-detail] hours totals unavailable:", hoursError);

  // Task 209 — derived from allMembers (already fetched above), no extra query.
  const currentUserRole = (profilesRes.data ?? []).find((p) => p.id === currentUserId)?.role ?? null;

  return {
    project,
    companyName: customerRes.data?.company_name ?? project.customer_id,
    initialMilestones: asMilestones(milestonesRes.data),
    initialTasklists: asTasklists(tasklistsRes.data),
    initialTasks: tasksRes.data ?? [],
    initialIssues: issuesRes.data ?? [],
    currentUserId,
    currentUserRole,
    profilesById,
    allMembers: profilesRes.data ?? [],
    initialHoursById: hoursById,
  };
}
