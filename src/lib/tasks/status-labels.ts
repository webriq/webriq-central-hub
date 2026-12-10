import type { Database } from "@/types/database";

// Task 460 — the one task-status label map (pure, so server code such as the Cliq DM text can use
// it). `projects-old/_pm-shared.tsx` re-exports it as STATUS_LABEL for the client UIs.
export const TASK_STATUS_LABEL: Record<Database["public"]["Tables"]["tasks"]["Row"]["status"], string> = {
  open:                "Open",
  in_progress:         "In Progress",
  ready_for_qa:        "Ready for QA/QC",
  testing_completed:   "Testing Completed",
  for_client_approval: "For Client Approval",
  ready_to_merge:      "Ready to Merge",
  post_live_qa:        "Post-live QA/QC",
  closed:              "Closed",
};
