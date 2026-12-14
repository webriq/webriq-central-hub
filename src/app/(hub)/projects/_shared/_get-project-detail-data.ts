import { loadTaskHours } from "@/lib/tasks/hours-totals";
import { createClient } from "@/lib/supabase/server";
import { normalizeClassification } from "@/config/customer-phases";
import { getSettingsViewer } from "@/lib/test-data";
import { adminClient } from "@/lib/supabase/admin";
import { isProjectVisibleToCurrentUser } from "@/app/(hub)/projects-old/_project-access";
import { getAssignableMembers } from "@/lib/members/assignable";
import type { Project, Milestone, Tasklist, Task, Ticket } from "@/app/(hub)/projects-old/_pm-shared";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { asMilestones, asTasklists, MILESTONE_COLS, TASKLIST_COLS, visiblePhases, visibleDeliverables, hiddenPhaseIds } from "@/lib/projects/work-breakdown-visibility";

export type ProjectDetailData = {
  project: Project;
  companyName: string;
  // Task 277 — the uniform V2 header's subtitle shows the project's real classification (e.g.
  // "StackShift I") instead of the generic project_type ("Content Site"). Lives on
  // customer_products (not projects itself, see lookup below) so it's null for legacy-imported
  // v2 projects with no customer_product_id — the header falls back to project.project_type then.
  classification: string | null;
  initialMilestones: Milestone[];
  initialTasklists: Tasklist[];
  initialTasks: Task[];
  initialTickets: Ticket[];
  currentUserId: string;
  currentUserRole: string | null;
  profilesById: Record<string, { full_name: string; avatar_url: string | null }>;
  allMembers: { id: string; full_name: string | null; avatar_url: string | null; role: string }[];
  initialHoursById: Record<string, number>;
  // Task 459 — own + comment attachment count per task/ticket id; only ids with files are present.
  attachmentCountById: Record<string, number>;
  // Task 487 — comments per task (migration 184; empty until applied) and the caller's saved row density.
  commentCountById: Record<string, number>;
  tasksDensity: "comfortable" | "compact";
};

export async function getProjectDetailData(projectId: string): Promise<ProjectDetailData | null> {
  const supabase = await createClient();

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("*")
    .eq("project_id", projectId)
    // Soft-deleted projects (task 231) 404 through this loader — direct/bookmarked links stop
    // resolving once a project is deleted.
    .neq("status", "deleted")
    .maybeSingle();

  // Log why the page will 404 — a query/RLS error is otherwise indistinguishable from "not found".
  if (projectError) console.error(`[project-detail] project lookup failed for ${projectId}:`, projectError.message);
  if (!project) return null;
  if (!(await isProjectVisibleToCurrentUser(project.id))) {
    console.warn(`[project-detail] ${projectId} hidden from current user (developer without membership/assignment)`);
    return null;
  }

  const { data: claimsData } = await supabase.auth.getClaims();
  const currentUserId = (claimsData?.claims?.sub as string | undefined) ?? "";

  // Task 277 — same lookup `_load-detail-data.ts` (Timeline's own loader) already does:
  // customer_product_id has no declared FK relationship name for PostgREST to embed through, so
  // this is a separate query rather than an embed.
  let classification: string | null = null;
  if (project.customer_product_id) {
    const { data: product } = await supabase
      .from("customer_products")
      .select("classification")
      .eq("id", project.customer_product_id)
      .maybeSingle();
    classification = normalizeClassification(product?.classification); // task 504 — legacy alias
  }

  // Task 430 C2: the milestones / tasklists views are replaced by project_phases / project_deliverables + the explicit Phase 1 filter.
  const hiddenIds = await hiddenPhaseIds(supabase, project.id);
  const [milestonesRes, tasklistsRes, tasksRes, issuesRes, customerRes, profilesRes, assignableMembers, attachmentCountsRes, commentCountsRes, prefRes] = await Promise.all([
    visiblePhases(supabase
      .from("project_phases")
      .select(MILESTONE_COLS)
      .eq("project_id", project.id))
      .order("position", { ascending: true, nullsFirst: false }),
    visibleDeliverables(supabase
      .from("project_deliverables")
      .select(TASKLIST_COLS)
      .eq("project_id", project.id), hiddenIds)
      .order("position", { ascending: true, nullsFirst: false })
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
    // Task 351 — this list still feeds `profilesById` (the display-name/avatar fallback for
    // *any* assignee, incl. anyone excluded from the assignable pool) + `currentUserRole`; the
    // selectable pool `allMembers` comes from `getAssignableMembers()` (all staff roles minus
    // the exclude list) below.
    adminClient.from("profiles").select("id, full_name, avatar_url, role").in("role", ["developer", "pm", "admin", "super_admin", "hr", "marketing"]).order("full_name", { ascending: true }),
    getAssignableMembers(),
    // Session client on purpose: attachments_staff_read RLS decides what the caller may count.
    // shortcut: one row per item with files, unpaged — page with .range() past 1000 such items.
    supabase.rpc("project_attachment_counts", { p_project_id: project.id }),
    // Task 487 — neither is in the generated Database types until `supabase gen types` re-runs.
    // shortcut: one row per task with comments, unpaged — page with .range() past 1000 such tasks.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).rpc("project_task_comment_counts", { p_project_id: project.id }) as Promise<{ data: { task_id: string; comment_count: number }[] | null; error: { message: string } | null }>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from("user_preferences").select("tasks_density").eq("user_id", currentUserId).maybeSingle() as Promise<{ data: { tasks_density: string } | null }>,
  ]);

  const profilesById: Record<string, { full_name: string; avatar_url: string | null }> = {};
  for (const p of (profilesRes.data ?? [])) {
    profilesById[p.id] = { full_name: p.full_name ?? "", avatar_url: p.avatar_url ?? null };
  }

  // Task 509d — per-task totals through task_hours_totals() (a developer reads only their own and assigned rows after 214).
  const { hours: hoursById, error: hoursError } = await loadTaskHours(supabase, (tasksRes.data ?? []).map((t) => t.id));
  if (hoursError) console.warn("[project-detail] hours totals unavailable:", hoursError);

  // Degrades to no indicators until migration 178 is applied.
  if (attachmentCountsRes.error) console.warn("[project-detail] attachment counts unavailable:", attachmentCountsRes.error.message);
  const attachmentCountById: Record<string, number> = {};
  for (const r of attachmentCountsRes.data ?? []) attachmentCountById[r.entity_id] = Number(r.attachment_count);

  // Degrades to no comment counters until migration 184 is applied; density falls back to comfortable (182/184 missing).
  if (commentCountsRes.error) console.warn("[project-detail] comment counts unavailable:", commentCountsRes.error.message);
  const commentCountById: Record<string, number> = {};
  for (const r of commentCountsRes.data ?? []) commentCountById[r.task_id] = Number(r.comment_count);
  const tasksDensity = prefRes.data?.tasks_density === "compact" ? "compact" : "comfortable";

  // Task 209 — derived from allMembers (already fetched above), no extra query.
  const realRole = (profilesRes.data ?? []).find((p) => p.id === currentUserId)?.role ?? null;
  // Task 476 — a Test User acts as pm on a test project (D4). is_test is undefined before migration 181.
  const currentUserRole = project.is_test === true && currentUserId && (await getSettingsViewer(currentUserId)).isTestUser ? "pm" : realRole;

  return {
    project,
    companyName: customerRes.data?.company_name ?? project.customer_id,
    classification,
    initialMilestones: asMilestones(milestonesRes.data),
    initialTasklists: asTasklists(tasklistsRes.data),
    initialTasks: tasksRes.data ?? [],
    initialTickets: issuesRes.data ?? [],
    currentUserId,
    currentUserRole,
    profilesById,
    allMembers: assignableMembers,
    initialHoursById: hoursById,
    attachmentCountById,
    commentCountById,
    tasksDensity,
  };
}
