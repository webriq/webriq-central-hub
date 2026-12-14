import { adminClient } from "@/lib/supabase/admin";
import { sendPushNotification } from "@/lib/push";
import { filterRecipientsForProject } from "@/lib/test-data";
import { preferenceKeyFor } from "./types";

export type NotificationPayload = {
  type: string;
  title: string;
  body: string;
  url?: string;
  actorId?: string;
};

// The `notifications` table (recipient_id/event_type/link/channels_sent) shipped in
// migration 025 as unused scaffolding — this is its first real writer. Column names
// predate this task; the public NotificationPayload shape here is what callers use.
/**
 * Task 662 — has this user turned push off for this type on /profile? Fails open: a read error or
 * no row means "not muted" (the 025 column default of push=false only applies to rows we write), since a missed alert is worse than an unwanted one.
 */
async function pushMuted(profileId: string, type: string): Promise<boolean> {
  const key = preferenceKeyFor(type);
  if (!key) return false;
  const { data, error } = await adminClient
    .from("notification_preferences")
    .select("push")
    .eq("profile_id", profileId)
    .eq("event_type", key)
    .maybeSingle();
  return !error && data?.push === false;
}

export async function createNotification(
  profileId: string,
  payload: NotificationPayload,
  opts: { push?: boolean } = {}
): Promise<void> {
  const channelsSent = ["in_app"];

  // `push: false` (task 524: stale alerts) saves the in-app row only; callers that pass nothing still push.
  // Task 662: the recipient may also have muted push for this type (the in-app row is still written).
  if (opts.push !== false && !(await pushMuted(profileId, payload.type))) {
    try {
      await sendPushNotification(profileId, {
        title: payload.title,
        body: payload.body,
        url: payload.url,
      });
      channelsSent.push("push");
    } catch (err) {
      // Push is best-effort — the in-app notification row is still saved below.
      console.error("createNotification push error:", err);
    }
  }

  const { error } = await adminClient.from("notifications").insert({
    recipient_id: profileId,
    actor_id: payload.actorId ?? null,
    event_type: payload.type,
    title: payload.title,
    body: payload.body,
    link: payload.url ?? null,
    channels_sent: channelsSent,
  });

  if (error) {
    console.error("createNotification insert error:", error);
  }
}

export async function notifyProjectMembers(
  projectId: string,
  payload: NotificationPayload,
  opts: { ownerOnly?: boolean } = {}
): Promise<void> {
  let query = adminClient
    .from("project_members")
    .select("user_id")
    .eq("project_id", projectId);

  if (opts.ownerOnly) {
    query = query.eq("is_owner", true);
  }

  const { data: members, error } = await query;

  if (error) {
    console.error("notifyProjectMembers fetch error:", error);
    return;
  }

  if (!members || members.length === 0) return;

  // Task 558 — a test project's events reach only Test Users.
  const recipients = await filterRecipientsForProject(members.map((m) => m.user_id), projectId);
  await Promise.all(recipients.map((id) => createNotification(id, payload)));
}
