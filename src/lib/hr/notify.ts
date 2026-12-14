import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { V2_ROUTES } from "@/config/constants";
import { MANAGER_ROLES } from "./roles";
import { formatRange } from "./dates";
import { STATUS_LABEL, type CalendarLeave, type LeaveStatus } from "./types";

// adminClient is used here on purpose: notification fan-out must resolve other users' profile
// rows (the actor's session cannot read them) — it only reads ids, never returns them to a client.

async function managerProfileIds(): Promise<string[]> {
  const { data } = await adminClient.from("profiles").select("id").in("role", [...MANAGER_ROLES]);
  return (data ?? []).map((p) => p.id);
}

async function profileIdForEmployee(employeeId: string): Promise<string | null> {
  const { data } = await adminClient.from("hr_employees").select("profile_id").eq("id", employeeId).maybeSingle();
  return data?.profile_id ?? null;
}

/** Admins + PMs — who gets "Who's out today" (task 659 D2). */
export async function whosOutRecipientIds(): Promise<string[]> {
  const { data } = await adminClient.from("profiles").select("id").in("role", [...MANAGER_ROLES, "pm"]);
  return (data ?? []).map((p) => p.id);
}

const CHUNK = 25;
/** Send to `ids` 25 at a time in parallel (also used by task 661's at-risk alert). */
export async function fanOut(ids: string[], build: (id: string) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < ids.length; i += CHUNK) await Promise.all(ids.slice(i, i + CHUNK).map(build));
}

const MAX_NAMES = 6;
const leaveLabel = (l: Omit<CalendarLeave, "profile_id">) => `${l.employee_name} (${l.leave_type_name}${l.half_day ? ", half day" : ""})`;

/** Daily 07:00 notice (task 659 D2/D3). Callers skip it when `leaves` is empty. */
export async function notifyWhosOut(leaves: CalendarLeave[]): Promise<number> {
  const names = leaves.slice(0, MAX_NAMES).map(leaveLabel).join(", ");
  const more = leaves.length > MAX_NAMES ? ` +${leaves.length - MAX_NAMES} more` : "";
  const ids = await whosOutRecipientIds();
  await fanOut(ids, (id) =>
    createNotification(id, { type: "hr_whos_out", title: `Out today · ${leaves.length}`, body: `${names}${more}`, url: V2_ROUTES.HR_CALENDAR })
  );
  return ids.length;
}

/**
 * A leave covering `today` approved after the daily notice went out (task 659 D4). The digest row
 * is the "already sent today" marker; no row (before 07:00, weekend, holiday, 236 not applied) → nothing.
 */
export async function notifyAlsoOut(leave: Omit<CalendarLeave, "profile_id">, today: string, actorId: string): Promise<void> {
  if (!(leave.start_date <= today && today <= leave.end_date)) return;
  const { data: digest } = await adminClient.from("hr_whos_out_digests").select("digest_date").eq("digest_date", today).maybeSingle();
  if (!digest) return;
  const ids = (await whosOutRecipientIds()).filter((id) => id !== actorId);
  await fanOut(ids, (id) =>
    createNotification(id, { type: "hr_whos_out", title: "Also out today", body: leaveLabel(leave), url: V2_ROUTES.HR_CALENDAR, actorId })
  );
}

/** New request → the reporting manager (A12) AND every HR manager (task 659 D1). */
export async function notifyRequestCreated(args: {
  employeeId: string;
  employeeName: string;
  actorId: string;
  typeName: string;
  start: string;
  end: string;
}): Promise<void> {
  const { data: emp } = await adminClient.from("hr_employees").select("manager_id").eq("id", args.employeeId).maybeSingle();
  const managerProfile = emp?.manager_id ? await profileIdForEmployee(emp.manager_id) : null;
  const recipients = [...new Set([...(managerProfile ? [managerProfile] : []), ...(await managerProfileIds())])];
  await Promise.all(
    recipients
      .filter((id) => id !== args.actorId)
      .map((id) =>
        createNotification(id, {
          type: "hr_leave_requested",
          title: "Leave request waiting",
          body: `${args.employeeName} requested ${args.typeName} · ${formatRange(args.start, args.end)}`,
          url: V2_ROUTES.HR_LEAVE_REQUESTS,
          actorId: args.actorId,
        })
      )
  );
}

/** Decision → the employee who asked. */
export async function notifyDecision(args: {
  employeeId: string;
  actorId: string;
  status: LeaveStatus;
  typeName: string;
  start: string;
  end: string;
  note: string | null;
}): Promise<void> {
  const profileId = await profileIdForEmployee(args.employeeId);
  if (!profileId || profileId === args.actorId) return;
  await createNotification(profileId, {
    type: "hr_leave_decided",
    title: `Leave ${STATUS_LABEL[args.status].toLowerCase()}`,
    body: `${args.typeName} · ${formatRange(args.start, args.end)}${args.note ? ` — ${args.note}` : ""}`,
    url: V2_ROUTES.HR_MY_LEAVE,
    actorId: args.actorId,
  });
}
