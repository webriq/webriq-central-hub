// Task 662 — notification types a user may mute for push on /profile (the in-app bell always keeps them).
// Plain module, imported by the profile page and by createNotification. A type not listed here is
// never mutable. `prefix: true` entries cover a family of generated types (programme_reminder_<key>).
// Built from `grep -rn "createNotification(\|notifyProjectMembers(" src` on 2026-12-10: add new types here.

export type NotificationTypeEntry = { type: string; label: string; group: string; prefix?: boolean };

export const NOTIFICATION_TYPES: NotificationTypeEntry[] = [
  { group: "Leave & HR", type: "hr_whos_out", label: "Who's out today" },
  { group: "Leave & HR", type: "hr_leave_work_at_risk", label: "Work to reassign (people on leave)" },
  { group: "Leave & HR", type: "hr_leave_requested", label: "New leave requests" },
  { group: "Leave & HR", type: "hr_leave_decided", label: "Decisions on my leave" },
  { group: "Leave & HR", type: "hr_team_leave", label: "A teammate's approved leave" },
  { group: "Leave & HR", type: "hr_holiday_reminder", label: "Holiday reminders" },
  { group: "Tasks & tickets", type: "task_comment_mention", label: "Mentions on tasks" },
  { group: "Tasks & tickets", type: "ticket_comment_mention", label: "Mentions on tickets" },
  { group: "Tasks & tickets", type: "escalation", label: "Escalations" },
  { group: "Tasks & tickets", type: "escalation_digest", label: "Overdue digest" },
  { group: "Tasks & tickets", type: "plan_approved", label: "Plan approved" },
  { group: "Tasks & tickets", type: "plan_rejected", label: "Plan rejected" },
  { group: "Projects", type: "project_collaborator_added", label: "Added to a project" },
  { group: "Projects", type: "project_owner_changed", label: "Project owner changed" },
  { group: "Projects", type: "programme_phase_complete", label: "Programme phase complete" },
  { group: "Projects", type: "programme_complete", label: "Programme complete" },
  { group: "Projects", type: "deliverable_complete", label: "Deliverable complete" },
  { group: "Projects", type: "onboarding_complete", label: "Customer onboarding submitted" },
  { group: "Projects", type: "programme_reminder_", label: "Programme reminders", prefix: true },
  { group: "Other", type: "drive_share", label: "Files shared with me" },
  { group: "Other", type: "stackshift_alert", label: "StackShift support alerts" },
  { group: "Other", type: "stackshift_parity_signoff", label: "StackShift parity sign-off" },
];

/** The catalog key a notification type is stored under in `notification_preferences`, or null if not mutable. */
export function preferenceKeyFor(type: string): string | null {
  const hit = NOTIFICATION_TYPES.find((e) => (e.prefix ? type.startsWith(e.type) : e.type === type));
  return hit?.type ?? null;
}
