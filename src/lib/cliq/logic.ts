// Task 460 — pure helpers for Cliq DM text (no Supabase/Next imports; checked by _docs/task/460-cliq-dm.check.ts).
import { TASK_STATUS_LABEL } from "@/lib/tasks/status-labels";

/** D3 — at most this many DMs per event, to stay well under Cliq's 20 requests/min per sender. */
export const MAX_DM_RECIPIENTS = 10;

/** `/projects/v2/…` resolver path, same shape as the mention notification link (task 474). */
export function taskPath(projectDisplayId: string | null, displayId: string | null): string | null {
  return projectDisplayId && displayId ? `/projects/v2/${projectDisplayId}/tasks/${displayId}` : null;
}

/** Message text plus the absolute link on its own line; no link line when the app URL or path is missing. */
export function withLink(text: string, path: string | null | undefined, appUrl: string | undefined): string {
  return path && appUrl ? `${text}\n${appUrl.replace(/\/+$/, "")}${path}` : text;
}

export function buildStatusMessage({ actorName, displayId, title, from, to }: {
  actorName: string | null;
  displayId: string | null;
  title: string | null;
  from: string;
  to: string;
}): string {
  const label = (s: string) => TASK_STATUS_LABEL[s as keyof typeof TASK_STATUS_LABEL] ?? s;
  const subject = [displayId, title ? `"${title}"` : null].filter(Boolean).join(" ") || "a task";
  return `${actorName?.trim() || "A teammate"} changed the status of ${subject} from ${label(from)} to ${label(to)}`;
}
