import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { isProjectVisibleToCurrentUser } from "@/app/(hub)/projects-old/_project-access";
import { getTaskMetadataInfo } from "../../../../_shared/_get-metadata-titles";
import TaskDetailClient from "./_task-detail";
import { MILESTONE_COLS, visiblePhases, readVisibleTasklistPhase, asMilestones } from "@/lib/projects/work-breakdown-visibility";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ projectId: string; taskId: string }>;
}): Promise<Metadata> {
  const { projectId, taskId } = await params;
  const info = await getTaskMetadataInfo(projectId, taskId);
  return { title: info ? `${info.taskTitle} - ${info.projectName}` : "Task Not Found" };
}

export default async function TaskDetailPage({
  params,
}: {
  params: Promise<{ projectId: string; taskId: string }>;
}) {
  const { projectId, taskId } = await params;
  const supabase = await createClient();

  const { data: project } = await supabase
    .from("projects")
    .select("id, name, customer_id, project_id")
    .eq("project_id", projectId)
    .single();

  if (!project) notFound();
  if (!(await isProjectVisibleToCurrentUser(project.id))) notFound();

  const { data: claimsData } = await supabase.auth.getClaims();
  const currentUserId = (claimsData?.claims?.sub as string | undefined) ?? "";
  const { data: profile } = currentUserId
    ? await supabase.from("profiles").select("role, full_name, avatar_url").eq("id", currentUserId).maybeSingle()
    : { data: null };
  const currentUserRole = profile?.role ?? null;
  const currentUserName = profile?.full_name ?? null;
  const currentUserAvatarUrl = profile?.avatar_url ?? null;

  const [{ data: task }, { data: milestones }] = await Promise.all([
    supabase.from("tasks").select("*").eq("display_id", taskId).eq("project_id", project.id).single(),
    visiblePhases(supabase
      .from("project_phases")
      .select(MILESTONE_COLS)
      .eq("project_id", project.id))
      .order("position", { ascending: true, nullsFirst: false }),
  ]);

  if (!task) notFound();

  // Task 467 — breadcrumb target when this task is itself a subtask. Task 502 — the Milestone field shows
  // the phase the Tasks tab shows, i.e. the task list's.
  const [{ data: parentTask }, { data: list }] = await Promise.all([
    task.parent_task_id
      ? supabase.from("tasks").select("display_id, title").eq("id", task.parent_task_id).maybeSingle()
      : Promise.resolve({ data: null }),
    task.deliverable_id
      ? readVisibleTasklistPhase(supabase, task.deliverable_id).then((data) => ({ data }))
      : Promise.resolve({ data: null }),
  ]);

  // profiles_read_own RLS only lets a non-admin caller read their own profiles row — adminClient
  // bypasses that for this read-only assignee-name display lookup (same pattern task 210 already
  // shipped for _get-project-detail-data.ts's profiles query).
  const assignees = Array.isArray(task.assignees) ? task.assignees : [];
  const { data: assigneeProfiles } =
    assignees.length > 0
      ? await adminClient.from("profiles").select("id, full_name, avatar_url").in("id", assignees)
      : { data: [] };

  return (
    <TaskDetailClient
      task={task}
      project={project}
      milestones={asMilestones(milestones)}
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      currentUserName={currentUserName}
      currentUserAvatarUrl={currentUserAvatarUrl}
      assigneeProfiles={assigneeProfiles ?? []}
      parentTask={parentTask}
      listMilestoneId={list ? list.milestone_id : undefined}
    />
  );
}
