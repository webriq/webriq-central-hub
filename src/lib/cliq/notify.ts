import { after } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { getAssignableMembers } from "@/lib/members/assignable";
import { resolveMentionRecipients } from "@/lib/comments/mentions";
import { filterRecipientsForProject } from "@/lib/test-data";
import { cliqDmConfigured, sendCliqDirectMessage } from "./index";
import { buildStatusMessage, MAX_DM_RECIPIENTS, taskPath, withLink } from "./logic";

// Task 460 — Cliq DMs, best-effort and post-response. Recipients must already be resolved to active
// staff (never clients) and narrowed for test projects (task 558) by the caller.

/** DMs each profile at the email on its auth account (profiles has no email). Sequential: 20 req/min limit. */
export async function sendCliqDms(profileIds: string[], text: string, path?: string | null): Promise<void> {
  if (!cliqDmConfigured()) return;
  const body = withLink(text, path, process.env.NEXT_PUBLIC_APP_URL);
  for (const id of profileIds.slice(0, MAX_DM_RECIPIENTS)) {
    const { data, error } = await adminClient.auth.admin.getUserById(id);
    const email = data.user?.email;
    if (error || !email) {
      console.error(`[cliq-dm] no email for ${id}:`, error?.message ?? "missing");
      continue;
    }
    await sendCliqDirectMessage(email, body);
  }
}

/** R3 — after a task's status really changed: DM assignees ∪ creator, minus the actor. */
export function scheduleTaskStatusDm({ actorId, taskId, from, to }: { actorId: string; taskId: string; from: string; to: string }): void {
  if (from === to || !cliqDmConfigured()) return;
  after(async () => {
    try {
      const [{ data: actor }, { data: task, error }, members] = await Promise.all([
        adminClient.from("profiles").select("full_name").eq("id", actorId).maybeSingle(),
        adminClient.from("tasks").select("display_id, title, project_id, assignees, created_by").eq("id", taskId).maybeSingle(),
        getAssignableMembers(),
      ]);
      // Without the task we can't tell whether it's test data (task 558) — send nothing.
      if (error || !task) return console.error(`[cliq-dm] task ${taskId} lookup failed; no DMs:`, error);

      const ids = resolveMentionRecipients({
        ids: [...(task.assignees ?? []), ...(task.created_by ? [task.created_by] : [])],
        actorId,
        allowedIds: new Set(members.map((m) => m.id.toLowerCase())),
      });
      const recipients = await filterRecipientsForProject(ids, task.project_id);
      if (!recipients.length) return;

      const { data: project } = task.project_id
        ? await adminClient.from("projects").select("project_id").eq("id", task.project_id).maybeSingle()
        : { data: null };
      const text = buildStatusMessage({ actorName: actor?.full_name ?? null, displayId: task.display_id, title: task.title, from, to });
      await sendCliqDms(recipients, text, taskPath(project?.project_id ?? null, task.display_id));
    } catch (err) {
      console.error(`[cliq-dm] task ${taskId} status DM error:`, err);
    }
  });
}
