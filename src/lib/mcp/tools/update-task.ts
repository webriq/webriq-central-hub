import { z } from "zod";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { Database } from "@/types/database";
import { runScopedTool } from "@/lib/mcp/run-tool";
import { readPhaseId, withTaskAliases } from "@/lib/tasks/work-breakdown-names";
import { DATE_CHANGE_REASONS, parseDateChange } from "@/lib/scorecard/deadline";
import { applyDueDate, loadCommittedDate } from "@/lib/scorecard/set-due-date";

const TASK_PRIORITY = ["low", "normal", "high", "critical"] as const;

export const updateTaskInputSchema = {
  task_id: z.string().uuid().describe("UUID of the task to update"),
  title: z.string().min(1).optional().describe("New title"),
  description: z.string().optional().describe("New description (pass empty string to clear)"),
  priority: z.enum(TASK_PRIORITY).optional().describe("New priority"),
  due_date: z.string().optional().describe("New due date in YYYY-MM-DD format (pass empty string to clear)"),
  date_change_reason: z.enum(DATE_CHANGE_REASONS).optional().describe("Why the due date moves: scope_change, client_delay or internal. Required (error date_change_required) when a later or cleared due date on a task with a baseline has no reason, once the Hub enforces it"),
  date_change_note: z.string().optional().describe("Optional note for the date change"),
  labels: z.array(z.string()).optional().describe("Replace labels array (pass [] to clear)"),
  milestone_id: z.string().uuid().optional().describe("New phase UUID, old name of phase_id (phase_id wins if both are sent; pass empty string to clear)"),
  phase_id: z.string().uuid().optional().describe("New phase UUID (pass empty string to clear)"),
};

export async function updateTask(
  args: {
    task_id: string;
    title?: string;
    description?: string;
    priority?: (typeof TASK_PRIORITY)[number];
    due_date?: string;
    date_change_reason?: (typeof DATE_CHANGE_REASONS)[number];
    date_change_note?: string;
    labels?: string[];
    milestone_id?: string;
    phase_id?: string;
  },
  authInfo: AuthInfo | undefined
) {
  return runScopedTool("update_task", "tasks:manage", authInfo, async (client) => {
    // Task 512 — the due date goes through set_due_date() (date + reason in one transaction, logged in deadline_changes).
    let committedDate: string | null | undefined;
    if (args.due_date !== undefined) {
      const dc = parseDateChange(args.date_change_reason ? { reason: args.date_change_reason, note: args.date_change_note } : undefined);
      if (!dc.ok) throw new Error(dc.error);
      const applied = await applyDueDate(client, "task", args.task_id, args.due_date || null, dc.value);
      if (!applied.ok) {
        if (applied.body.error === "date_change_required") {
          throw new Error(`date_change_required: this task has a committed date (${applied.body.committed_date ?? "unknown"}); pass date_change_reason (scope_change, client_delay or internal) to move it later or clear it`);
        }
        throw new Error(applied.body.error);
      }
      committedDate = await loadCommittedDate(client, "task", args.task_id);
    }
    const patch: Database["public"]["Tables"]["tasks"]["Update"] = {
      updated_at: new Date().toISOString(),
    };
    if (args.title !== undefined) patch.title = args.title.trim();
    if (args.description !== undefined) patch.description = args.description.trim() || null;
    if (args.priority !== undefined) patch.priority = args.priority;
    if (args.labels !== undefined) patch.labels = args.labels.length > 0 ? args.labels : null;
    const phase = readPhaseId(args);
    if (phase.has) patch.milestone_id = phase.value;

    const { data, error } = await client
      .from("tasks")
      .update(patch)
      .eq("id", args.task_id)
      .select("id,title,priority,status,due_date,labels,milestone_id")
      .single();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Task not found or access denied");

    return {
      content: [{ type: "text" as const, text: JSON.stringify({ updated: withTaskAliases(data), ...(committedDate !== undefined ? { committed_date: committedDate } : {}) }, null, 2) }],
    };
  });
}
