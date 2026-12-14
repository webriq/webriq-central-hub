import { after } from "next/server";
import { createNotification } from "@/lib/notifications";
import { adminClient } from "@/lib/supabase/admin";
import { getAssignableMembers } from "@/lib/members/assignable";
import { filterRecipientsForProject } from "@/lib/test-data";
import { sendCliqDms } from "@/lib/cliq/notify";
import { entityLookupUsable } from "@/lib/test-recipients";
import {
  buildMentionNotification,
  extractMentionIds,
  resolveMentionRecipients,
  type MentionEntityKind,
} from "./mentions";

// Task 466 — in-app notification (+ best-effort push, via createNotification) for everyone
// @mentioned in a newly created task/ticket comment. Runs after the response is sent; any
// failure is logged and never affects the comment POST. Lookups use adminClient: notification
// writing is service-side, and the recipient pool is getAssignableMembers() (active staff minus
// ASSIGNEE_EXCLUDE), which also drops forged or client ids, then narrowed to Test Users for a test project (task 558).
export function scheduleCommentMentionNotifications({
  kind,
  actorId,
  entityId,
  body,
}: {
  kind: MentionEntityKind;
  actorId: string;
  entityId: string;
  body: string;
}): void {
  const ids = extractMentionIds(body);
  if (ids.length === 0) return;

  after(async () => {
    try {
      const [{ data: actor }, { data: entity, error: entityError }, members] = await Promise.all([
        adminClient.from("profiles").select("full_name").eq("id", actorId).maybeSingle(),
        adminClient
          .from(kind === "task" ? "tasks" : "tickets")
          .select("display_id, title, project_id")
          .eq("id", entityId)
          .maybeSingle(),
        getAssignableMembers(),
      ]);

      // Task 558 — a failed (or empty) entity lookup is not "no project": without the project we can't tell
      // whether it is test data, so notify nobody. An entity that exists without a project passes unchanged.
      if (!entityLookupUsable(entity, entityError) || !entity) {
        console.error(`[comment-mentions] ${kind} ${entityId} lookup failed; sending no notifications:`, entityError);
        return;
      }
      const mentioned = resolveMentionRecipients({
        ids,
        actorId,
        allowedIds: new Set(members.map((m) => m.id.toLowerCase())),
      });
      // Task 558 — on a test project only Test Users are notified (and pushed), like everything else about it.
      const recipients = await filterRecipientsForProject(mentioned, entity.project_id);
      if (recipients.length === 0) return;

      const { data: project } = entity.project_id
        ? await adminClient.from("projects").select("project_id").eq("id", entity.project_id).maybeSingle()
        : { data: null };

      const copy = buildMentionNotification({
        kind,
        actorName: actor?.full_name ?? null,
        displayId: entity.display_id ?? null,
        title: entity.title ?? null,
        projectDisplayId: project?.project_id ?? null,
      });

      await Promise.all(recipients.map((id) => createNotification(id, { ...copy, actorId })));
      // Task 460 — the same people also get a Cliq DM for task mentions (tickets: in-app only).
      if (kind === "task") await sendCliqDms(recipients, copy.body, copy.url);
    } catch (err) {
      console.error(`[comment-mentions] ${kind} ${entityId} notification error:`, err);
    }
  });
}
