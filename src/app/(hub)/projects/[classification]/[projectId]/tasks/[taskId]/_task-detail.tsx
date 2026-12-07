"use client";

import { useState, useCallback } from "react";
import { useAcceptanceGate } from "@/components/reason-dialog/use-acceptance-gate";
import { DueDateInput } from "@/components/reason-dialog/due-date-input";
import { patchDueDate } from "@/lib/scorecard/date-change-client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Trash2, GitPullRequest, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  type Task, type Milestone, type TaskStatus, type TaskPriority,
  STATUS_LABEL, PRIORITY_STYLE, StatusBadge, PriorityBadge, AssigneeChip,
  decodeHtmlEntities,
} from "@/app/(hub)/projects-old/_pm-shared";
import { DescriptionField } from "@/app/(hub)/projects/_shared/_description-field";
import { TranslateDescription } from "@/app/(hub)/projects/_shared/_translate-description";
import { AttachmentUploadZone } from "@/app/(hub)/projects/_shared/_attachment-upload-zone";
import { TaskAttachmentsCommentsPanel } from "./_task-attachments-comments-panel";
import { getTaskEditPermission } from "@/lib/tasks/permissions";
import { TaskTimerButton } from "@/app/(hub)/projects/_shared/_task-timer-button";
import { CopyLinkButton } from "@/app/(hub)/projects/_shared/_copy-link-button";
import { AttachmentIndicator } from "@/app/(hub)/projects/_shared/_attachment-indicator";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useProjectsBase } from "@/app/(hub)/projects/[classification]/[projectId]/_use-projects-base";
import { usePermissions } from "@/components/permissions-provider";

const STATUS_OPTS: TaskStatus[] = [
  "open", "in_progress", "ready_for_qa", "testing_completed",
  "for_client_approval", "ready_to_merge", "post_live_qa", "closed",
];
const PRIORITY_OPTS: TaskPriority[] = ["low", "normal", "high", "critical"];

// Forms-spec input class (DESIGN.md §4) — matches `_project-detail.tsx:915`'s `inputClass`,
// kept at this page's existing smaller sidebar sizing (px-2.5 py-1.5 / 12px).
const inputClass =
  "w-full px-2.5 py-1.5 rounded-[10px] border text-[12px] outline-none transition-colors border-[#E2E7F2] bg-[#F4F6FB] text-[#3A4565] focus:border-[#007BFF] focus:bg-white focus:ring-[3px] focus:ring-[#007BFF]/[0.14]";

// ─── Local layout helpers — outside component per rerender-no-inline-components ─

function Card({
  title,
  noPadding = false,
  children,
}: {
  title: string;
  // Skip the default content padding for a child that needs to cover the full card body
  // edge-to-edge (e.g. Description's rich-text field) — mirrors AccordionCard's own
  // `noPadding` prop (`../../_accordion-card.tsx`), used on the Issue Detail equivalent.
  noPadding?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[14px] border border-[#E2E7F2] bg-white shadow-[0_1px_2px_rgba(7,17,51,0.05)] overflow-hidden">
      <div className="flex items-center justify-between px-[18px] py-3.5 border-b border-[#EDF0F7]">
        <span className="font-heading text-[15px] font-semibold text-[#0B1533]">
          {title}
        </span>
      </div>
      <div className={noPadding ? undefined : "p-[18px]"}>{children}</div>
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-semibold text-[#0B1533]">{label}</span>
      {children}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function TaskDetailClient({
  task,
  project,
  milestones,
  currentUserId,
  currentUserRole,
  currentUserName,
  currentUserAvatarUrl,
  assigneeProfiles,
  parentTask,
  listMilestoneId,
}: {
  task: Task;
  project: { id: string; name: string; customer_id: string; project_id: string | null };
  milestones: Milestone[];
  currentUserId: string;
  currentUserRole: string | null;
  currentUserName: string | null;
  currentUserAvatarUrl: string | null;
  assigneeProfiles: { id: string; full_name: string | null; avatar_url: string | null }[];
  parentTask: { display_id: string | null; title: string } | null;
  // Task 502 — phase of the task's list (what the Tasks tab groups by); undefined = list not loaded.
  listMilestoneId?: string | null;
}) {
  const projectsBase = useProjectsBase();
  const router = useRouter();
  const projectId = project.project_id ?? project.id;
  const assigneeNamesById = new Map(assigneeProfiles.map((p) => [p.id, p.full_name]));
  const assigneeAvatarUrlById = new Map(assigneeProfiles.map((p) => [p.id, p.avatar_url]));

  // Task 209 — creator: full edit. Assignee-only: status limited to in_progress/ready_for_qa.
  // Neither: fully read-only.
  const perms = usePermissions(currentUserRole);
  const perm = getTaskEditPermission(currentUserRole, currentUserId, task, perms);
  const statusOptions = perm.allowedStatusValues === "all"
    ? STATUS_OPTS
    : Array.from(new Set([task.status as TaskStatus, ...perm.allowedStatusValues]));

  // Task 218 — mirrors the list view's `TaskTimerButton` gate (`_list-view.tsx:645,755`):
  // only the task's assignee sees the timer control. `TimerProvider` mounts hub-wide for every
  // role (task 293), so this is purely an assignment-based authorization gate, not a provider
  // safety check.
  const isAssignedToMe = task.assignees?.includes(currentUserId) ?? false;

  // Editable text fields
  const [title, setTitle] = useState(() => decodeHtmlEntities(task.title));
  const [description, setDescription] = useState(task.description ?? "");

  // Sidebar fields — controlled for UI consistency
  const [status, setStatus] = useState<TaskStatus>(task.status as TaskStatus);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [milestoneId, setMilestoneId] = useState((listMilestoneId !== undefined ? listMilestoneId : task.milestone_id) ?? "");
  const [movingPhase, setMovingPhase] = useState(false);
  const isSubtask = !!task.parent_task_id;
  const [dueDate, setDueDate] = useState(task.due_date ?? "");
  const [startDate, setStartDate] = useState(task.start_date ?? "");
  // Task 338 — the time halves of due/start (task 274's migration-110 columns) + notes are now
  // editable here; `start_date` / `estimate_hours` edits below also stopped no-op'ing once the
  // tasks PATCH route learned to map them.
  const [dueTime, setDueTime] = useState(task.due_time ?? "");
  const [startTime, setStartTime] = useState(task.start_time ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [estimateHours, setEstimateHours] = useState(
    task.estimate_hours != null ? String(task.estimate_hours) : ""
  );

  // Task 218 — bumped whenever the header timer button logs an entry, so the Time Logs tab
  // (which fetches its own data on mount and has no other refresh hook) picks it up live.
  const [timeLogsRefreshKey, setTimeLogsRefreshKey] = useState(0);
  // Task 459 — reported by the panel's Attachments tab fetch; null until it loads.
  const [attachmentCount, setAttachmentCount] = useState<number | null>(null);
  const handleHoursLogged = useCallback((_hours: number) => {
    setTimeLogsRefreshKey((k) => k + 1);
  }, []);

  const ps = PRIORITY_STYLE[priority] ?? PRIORITY_STYLE["normal"];

  // ─── Save helpers ─────────────────────────────────────────────────────────

  // Task 523 — a pm / admin leaving for_client_approval says what the client said; the outcome rides along in the PATCH.
  // Cancelling leaves the status where it was. A developer is never asked (D5).
  const { ask: askOutcome, dialog: acceptanceDialog } = useAcceptanceGate();
  async function changeStatus(next: typeof status) {
    const prev = status;
    if (next === prev) return;
    const ans = await askOutcome({ from: prev, to: next, role: currentUserRole, subject: `${task.display_id ?? "Task"} · ${title}` });
    if (!ans.proceed) return;
    setStatus(next);
    try {
      const res = await fetch(`/api/v2/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next, ...(ans.acceptance ? { acceptance: ans.acceptance } : {}) }),
      });
      if (res.ok) return;
      const err = (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`;
      setStatus(prev);
      toast.error(err === "acceptance_required" ? "Say what the client decided to move this out of For client approval." : `Couldn't change the status. ${err}`);
    } catch {
      setStatus(prev);
      toast.error("Couldn't change the status. Check your connection.");
    }
  }

  const saveField = useCallback(
    async (patch: Partial<Task>) => {
      await fetch(`/api/v2/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    },
    [task.id]
  );

  // Task 502 — a task's phase comes from its task list, so changing Milestone moves the task (and its
  // subtasks) into that phase's first list, created on demand; "None" = the General list.
  async function changePhase(next: string) {
    const prev = milestoneId;
    if (next === prev) return;
    setMilestoneId(next);
    setMovingPhase(true);
    const res = await fetch(`/api/v2/tasks/${task.id}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ milestone_id: next || null }),
    });
    setMovingPhase(false);
    if (!res.ok) {
      setMilestoneId(prev);
      const error = (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`;
      toast.error(`Couldn't change the milestone. ${error}`);
      return;
    }
    // Show the phase the task actually landed in (its list's), e.g. a General list that sits under a phase.
    const body: { tasks?: Task[] } | null = await res.json().catch(() => null);
    const moved = body?.tasks?.find((t) => t.id === task.id);
    if (moved) setMilestoneId(moved.milestone_id ?? "");
    toast.success(next ? "Task moved to the milestone" : "Task moved to General");
    router.refresh();
  }

  const saveTitle = useCallback(() => {
    const trimmed = title.trim();
    if (trimmed && trimmed !== task.title) void saveField({ title: trimmed });
  }, [title, task.title, saveField]);

  // ─── Delete task ──────────────────────────────────────────────────────────

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    setConfirmOpen(false);
    setDeleting(true);
    const res = await fetch(`/api/v2/tasks/${task.id}`, { method: "DELETE" });
    if (!res.ok) {
      setDeleting(false);
      setDeleteError("Failed to delete task.");
      return;
    }
    if (project.project_id) router.push(`${projectsBase}/${project.project_id}/tasks`);
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header */}
      <div className="px-4 sm:px-8 pt-6 pb-5 bg-white border-b border-[#E2E7F2] shrink-0">
        {/* Back link + (for a subtask) parent link, one breadcrumb row. */}
        <div className="flex items-center gap-2 mb-3 min-w-0 text-[12px] text-[#5F6A88]">
          <button
            onClick={() => project.project_id && router.push(`${projectsBase}/${project.project_id}/tasks`)}
            className="inline-flex shrink-0 items-center gap-1.5 hover:text-[#0B1533] cursor-pointer transition-colors"
          >
            <ArrowLeft size={14} /> {project.name}
          </button>
          {parentTask?.display_id && (
            <>
              <span aria-hidden className="text-[#C7CEDD]">/</span>
              <Link
                href={`${projectsBase}/${projectId}/tasks/${parentTask.display_id}`}
                title={decodeHtmlEntities(parentTask.title)}
                className="min-w-0 truncate hover:text-[#007BFF] transition-colors"
              >
                Subtask of <span className="font-medium text-[#3A4565]">{decodeHtmlEntities(parentTask.title)}</span>
              </Link>
            </>
          )}
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="text-[11px] font-mono text-[#5F6A88] bg-[#EDF0F7] px-2 py-0.5 rounded-[5px]">
                TASK · {task.display_id}
              </span>
              <AttachmentIndicator count={attachmentCount} variant="chip" />
              <StatusBadge status={status} />
              <PriorityBadge priority={priority} />
              {isAssignedToMe && (
                <TaskTimerButton
                  taskId={task.id}
                  projectId={task.project_id}
                  onHoursLogged={handleHoursLogged}
                  prominent
                />
              )}
            </div>
            <textarea
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              readOnly={!perm.canEditDetails}
              rows={2}
              className="font-heading text-[22px] font-bold text-[#0B1533] tracking-[-0.02em] outline-none resize-none leading-snug w-full border-0 focus:bg-[#F4F6FB] rounded-lg px-2 -mx-2 transition-colors read-only:focus:bg-transparent"
            />
          </div>
          <div className="flex items-center gap-1 shrink-0 mt-1">
            <CopyLinkButton className="p-2 rounded-full text-[#5F6A88] hover:text-[#007BFF] hover:bg-[#E5F1FF] cursor-pointer transition-colors" />
            {perm.canDelete && (
              <Tooltip>
                <TooltipTrigger render={
                  <button
                    onClick={() => setConfirmOpen(true)}
                    disabled={deleting}
                    className="p-2 rounded-full text-[#5F6A88] hover:text-[#C0392B] hover:bg-[#FDE8E6] cursor-pointer transition-colors disabled:opacity-45"
                    aria-label="Delete task"
                  >
                    {deleting ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                  </button>
                } />
                <TooltipContent side="top">Delete task</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
        {deleteError && <p className="text-[11px] text-[#C0392B] mt-1">{deleteError}</p>}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Delete this task?"
        body="This action is irreversible."
        confirmLabel={deleting ? "Deleting…" : "Delete"}
        confirmDisabled={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Content */}
      <div className="bg-[#F4F6FB] flex-1 overflow-y-auto p-4 sm:p-8">
        <div className="flex flex-col lg:flex-row gap-6">

          {/* Left — sidebar */}
          <div className="w-full lg:w-72 lg:shrink-0 order-2 lg:order-none">
            <Card title="Details">
              <div className="flex flex-col gap-4">

                <Meta label="Status">
                  <select
                    value={status}
                    onChange={(e) => {
                      const next = e.target.value as TaskStatus;
                      void changeStatus(next);
                    }}
                    disabled={!perm.canChangeStatus}
                    className={`${inputClass} bg-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    {statusOptions.map((s) => (
                      <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                  {acceptanceDialog}
                </Meta>

                <Meta label="Priority">
                  <select
                    value={priority}
                    onChange={(e) => {
                      const next = e.target.value as TaskPriority;
                      setPriority(next);
                      void saveField({ priority: next });
                    }}
                    disabled={!perm.canEditDetails}
                    className={`${inputClass} bg-white cursor-pointer capitalize disabled:cursor-not-allowed disabled:opacity-60`}
                    style={{ color: ps.text }}
                  >
                    {PRIORITY_OPTS.map((p) => (
                      <option key={p} value={p} className="text-[#3A4565]">
                        {p}
                      </option>
                    ))}
                  </select>
                </Meta>

                <Meta label="Milestone">
                  <select
                    value={milestoneId}
                    onChange={(e) => void changePhase(e.target.value)}
                    disabled={!perm.canMove || isSubtask || movingPhase}
                    aria-busy={movingPhase}
                    className={`${inputClass} bg-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <option value="">None</option>
                    {milestones.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                  {isSubtask && <span className="text-[11px] text-[#5F6A88]">Follows the parent task</span>}
                  {movingPhase && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#5F6A88]">
                      <Loader2 size={11} className="animate-spin" /> Moving…
                    </span>
                  )}
                </Meta>

                <Meta label="Due date">
                  <DueDateInput
                    entity="task"
                    entityId={task.id}
                    label={`${task.display_id ?? "Task"} · ${title}`}
                    value={dueDate}
                    disabled={!perm.canEditDetails}
                    className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                    showCorrection
                    onSave={async (next, dc) => {
                      const r = await patchDueDate(`/api/v2/tasks/${task.id}`, next, dc);
                      if (r === null) setDueDate(next ?? "");
                      return r;
                    }}
                  />
                </Meta>

                <Meta label="Due time">
                  <input
                    type="time"
                    value={dueTime}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDueTime(next);
                      void saveField({ due_time: next || null });
                    }}
                    disabled={!perm.canEditDetails}
                    className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                  />
                </Meta>

                <Meta label="Start date">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setStartDate(next);
                      void saveField({ start_date: next || null });
                    }}
                    disabled={!perm.canEditDetails}
                    className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                  />
                </Meta>

                <Meta label="Start time">
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => {
                      const next = e.target.value;
                      setStartTime(next);
                      void saveField({ start_time: next || null });
                    }}
                    disabled={!perm.canEditDetails}
                    className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                  />
                </Meta>

                <Meta label="Estimate (hours)">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={estimateHours}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setEstimateHours(raw);
                      void saveField({
                        estimate_hours: raw ? parseFloat(raw) : null,
                      });
                    }}
                    disabled={!perm.canEditDetails}
                    placeholder="0"
                    className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                  />
                </Meta>

                {task.assignees !== null && task.assignees.length > 0 ? (
                  <Meta label="Assignees">
                    <div className="flex gap-1 flex-wrap">
                      {task.assignees.map((id: string, i: number) => (
                        <AssigneeChip key={id} id={id} idx={i} name={assigneeNamesById.get(id) ?? undefined} avatarUrl={assigneeAvatarUrlById.get(id)} />
                      ))}
                    </div>
                  </Meta>
                ) : null}

                {task.github_pr_url !== null || task.preview_url !== null ? (
                  <Meta label="Links">
                    <div className="flex flex-col gap-2">
                      {task.github_pr_url !== null ? (
                        <a
                          href={task.github_pr_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-[12px] text-[#0063D6] hover:underline"
                        >
                          <GitPullRequest size={13} /> View Pull Request
                        </a>
                      ) : null}
                      {task.preview_url !== null ? (
                        <a
                          href={task.preview_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-[12px] text-[#0063D6] hover:underline"
                        >
                          <ExternalLink size={13} /> Preview
                        </a>
                      ) : null}
                    </div>
                  </Meta>
                ) : null}

              </div>
            </Card>
          </div>

          {/* Right — main content */}
          <div className="lg:flex-1 flex flex-col gap-5 min-w-0 order-1 lg:order-none">

            {/* Description */}
            <Card title="Description" noPadding>
              <TranslateDescription kind="task" id={task.id} description={description}>
                <DescriptionField
                  uploadUrl={`/api/v2/projects/${projectId}/tasks/description-images`}
                  value={description}
                  readOnly={!perm.canEditDetails}
                  fullBleed
                  scrollable
                  onSave={(html) => {
                    setDescription(html);
                    void saveField({ description: html || null });
                  }}
                />
              </TranslateDescription>
            </Card>

            {/* Notes — task 338 (tasks.notes, task 274's migration 110). */}
            <Card title="Notes" noPadding>
              <DescriptionField
                uploadUrl={`/api/v2/projects/${projectId}/tasks/description-images`}
                value={notes}
                readOnly={!perm.canEditDetails}
                fullBleed
                scrollable
                onSave={(html) => {
                  setNotes(html);
                  void saveField({ notes: html || null });
                }}
              />
            </Card>

            {/* Attachment upload */}
            <AttachmentUploadZone
              uploadUrl={`/api/v2/projects/${projectId}/tasks/${task.id}/attachments`}
              disabled={!perm.canEditDetails}
            />

            {/* Attachments / Comments */}
            <TaskAttachmentsCommentsPanel
              projectId={projectId}
              taskId={task.id}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              currentUserName={currentUserName}
              currentUserAvatarUrl={currentUserAvatarUrl}
              timeLogsRefreshKey={timeLogsRefreshKey}
              onAttachmentsCountChange={setAttachmentCount}
              task={task}
              milestones={milestones}
              canAddSubtask={perm.canAddSubtask}
            />
          </div>

        </div>
      </div>
    </div>
  );
}
