import { z } from "zod";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { runScopedTool } from "@/lib/mcp/run-tool";
import { ACCEPTANCE_OUTCOMES, FOR_CLIENT_APPROVAL, RETURN_REASONS, parseAcceptance } from "@/lib/scorecard/acceptance";
import { applyStatus } from "@/lib/scorecard/acceptance-rpc";

const TASK_STATUS = [
  "open",
  "in_progress",
  "ready_for_qa",
  "testing_completed",
  "for_client_approval",
  "ready_to_merge",
  "post_live_qa",
  "closed",
] as const;

export const updateTaskStatusInputSchema = {
  task_id: z.string().uuid().describe("UUID of the task to update"),
  status: z.enum(TASK_STATUS).describe("New status to set"),
  acceptance_outcome: z.enum(ACCEPTANCE_OUTCOMES).optional().describe("The client's outcome when the task LEAVES for_client_approval: accepted, accepted_minor, major_correction or new_request. Required (error acceptance_required) once the Hub enforces it"),
  acceptance_return_reason: z.enum(RETURN_REASONS).optional().describe("Required with acceptance_outcome major_correction: not_as_instructed, client_changed or new_scope"),
  acceptance_note: z.string().optional().describe("Optional note for the client's outcome"),
};

export async function updateTaskStatus(
  args: {
    task_id: string;
    status: (typeof TASK_STATUS)[number];
    acceptance_outcome?: (typeof ACCEPTANCE_OUTCOMES)[number];
    acceptance_return_reason?: (typeof RETURN_REASONS)[number];
    acceptance_note?: string;
  },
  authInfo: AuthInfo | undefined
) {
  const { task_id, status } = args;
  return runScopedTool("update_task_status", "tasks:manage", authInfo, async (client) => {
    // Task 523 — leaving for_client_approval goes through set_status_with_acceptance() (status + the client's outcome in one
    // transaction). `tasks:manage` is admin / super_admin / pm only, so the caller is always one who gives the outcome (D5).
    const { data: current, error: readError } = await client.from("tasks").select("status").eq("id", task_id).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!current) throw new Error("Task not found or access denied");
    if (current.status === FOR_CLIENT_APPROVAL && status !== FOR_CLIENT_APPROVAL) {
      const acc = parseAcceptance(
        args.acceptance_outcome
          ? { outcome: args.acceptance_outcome, return_reason: args.acceptance_return_reason, note: args.acceptance_note }
          : undefined
      );
      if (!acc.ok) throw new Error(acc.error);
      const applied = await applyStatus(client, "task", task_id, status, current.status, acc.value, "pm", "tasks");
      if (!applied.ok) {
        if (applied.body.error === "acceptance_required") {
          throw new Error("acceptance_required: this task is leaving for_client_approval; pass acceptance_outcome (accepted, accepted_minor, major_correction or new_request) and, for major_correction, acceptance_return_reason (not_as_instructed, client_changed or new_scope)");
        }
        throw new Error(applied.body.error);
      }
      const { data, error } = await client.from("tasks").select("id,title,status").eq("id", task_id).single();
      if (error || !data) throw new Error(error?.message ?? "Task not found or access denied");
      return { content: [{ type: "text" as const, text: JSON.stringify({ updated: data }, null, 2) }] };
    }
    const { data, error } = await client
      .from("tasks")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", task_id)
      .select("id,title,status")
      .single();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Task not found or access denied");

    return {
      content: [{ type: "text" as const, text: JSON.stringify({ updated: data }, null, 2) }],
    };
  });
}
