// Task 514 — browser helpers for the due-date reason dialog. No server imports: this file ships to the client.
import type { DateChangeReason } from "@/lib/scorecard/deadline";

export type DateChangeValue = { reason: DateChangeReason; note: string };
export type DueDateEntity = "task" | "ticket" | "project_phase";

/** What a date save returns: null = saved; an error to show inline; or the server asking for a reason (date_change_required). */
export type DueDateSaveResult = null | { error: string } | { reasonRequired: true; committedDate: string | null };

export type DeadlineFacts = {
  baseline: string | null;
  committed: string | null;
  viewerOwnsProject: boolean;
  canCorrectBaseline: boolean;
};

/** PATCH a v2 route with the due date (and the reason, when asked). `extra` carries other fields saved in the same call. */
export async function patchDueDate(
  url: string,
  next: string | null,
  dateChange: DateChangeValue | null,
  extra: Record<string, unknown> = {},
): Promise<DueDateSaveResult> {
  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...extra, due_date: next, ...(dateChange ? { date_change: dateChange } : {}) }),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string; committed_date?: string | null };
    if (res.status === 422 && data.error === "date_change_required") return { reasonRequired: true, committedDate: data.committed_date ?? null };
    return { error: data.error ?? `Couldn't save the date (HTTP ${res.status}).` };
  } catch {
    return { error: "Network error. Try again." };
  }
}

/** The baseline / committed date / viewer flags for one entity, or null when unavailable (migration 219 not applied) or on any failure. */
export async function loadDeadlineFacts(entity: DueDateEntity, id: string): Promise<DeadlineFacts | null> {
  try {
    const res = await fetch(`/api/v2/deadline-changes?entity_type=${entity}&entity_id=${id}`);
    if (!res.ok) return null;
    const d = (await res.json()) as {
      unavailable?: boolean;
      baseline_due_date?: string | null;
      committed_date?: string | null;
      viewer_owns_project?: boolean;
      can_correct_baseline?: boolean;
    };
    if (d.unavailable) return null;
    return {
      baseline: d.baseline_due_date ?? null,
      committed: d.committed_date ?? null,
      viewerOwnsProject: !!d.viewer_owns_project,
      canCorrectBaseline: !!d.can_correct_baseline,
    };
  } catch {
    return null;
  }
}

const CORRECTION_ERRORS: Record<string, string> = {
  not_permitted: "Only an admin or a PM can correct the original date.",
  programme_dates_use_kickoff: "Programme dates are changed through the kickoff flow.",
  note_required: "Add a note explaining why the original date was wrong.",
};

/** POST /api/v2/deadline-changes/baseline-correction. Returns an error message, or null when saved. */
export async function correctBaseline(entity: DueDateEntity, id: string, newDate: string, note: string): Promise<string | null> {
  try {
    const res = await fetch("/api/v2/deadline-changes/baseline-correction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity_type: entity, entity_id: id, new_date: newDate, note }),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return (data.error && CORRECTION_ERRORS[data.error]) || data.error || `Couldn't correct the date (HTTP ${res.status}).`;
  } catch {
    return "Network error. Try again.";
  }
}
