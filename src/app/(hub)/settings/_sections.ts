// Task 616 — the Settings sections (left sidebar, one section at a time, /settings?section=<key>). Pure: run by
// _docs/task/616-settings-sections.check.ts. Who sees what: Test data = admins + Test Users; everything else = admins only.

export const SETTINGS_SECTIONS = [
  { key: "test-data", label: "Test data", line: "Users, companies and projects treated as test", adminOnly: false },
  { key: "permissions", label: "Role permissions", line: "What each role can see and do", adminOnly: true },
  { key: "escalation", label: "Escalation", line: "Levels, who is told, emails and Send to", adminOnly: true },
  { key: "projects", label: "Projects that count", line: "Which projects Team Performance scores", adminOnly: true },
  { key: "desk-triage", label: "Desk triage", line: "AI triage mode, threshold and Live switches", adminOnly: true },
  { key: "ticket-check", label: "Ticket check", line: "Daily check of Desk tickets and who is told", adminOnly: true },
  { key: "desk-reminder", label: "Desk reminder", line: "Morning list of tickets due today and who gets it", adminOnly: true },
  { key: "sla-deadlines", label: "SLA deadlines", line: "Days per severity for first reply and close", adminOnly: true },
  { key: "ai-reply", label: "AI reply", line: "Suggest reply on/off, house rules, length", adminOnly: true },
  { key: "stackshift", label: "StackShift tools", line: "Outbox, parity and step-down", adminOnly: true },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export type SectionKey = SettingsSection["key"];

/** The header description under "Settings" for each section. */
export const SECTION_DESCRIPTION: Record<SectionKey, string> = {
  "test-data": "Pick existing records to treat as test. Test records are visible only to Test Users and are left out of dashboards and metrics.",
  permissions: "What each role can see and do across the Hub.",
  escalation: "Escalation levels, who is told about each, the email mode and where emails go.",
  projects: "Which projects Team Performance scores each quarter.",
  "desk-triage": "How AI triage handles new Desk tickets: the mode, the not-a-ticket threshold, and whether Live sets the priority and alerts the people picked under Mood alerts.",
  "ticket-check": "A daily check of open Desk tickets for missing severity, no assignee, overdue and stale work, and who is told about it.",
  "desk-reminder": "A morning list of Desk tickets whose first reply or close is due today, and those already overdue, and who gets it.",
  "sla-deadlines": "How many days each severity gets for the first reply and for closing a Desk ticket. A change applies only to tickets created after it.",
  "ai-reply": "How the Suggest reply button in the Desk Reply box drafts: on or off, house rules, which sources it reads and how long the draft is.",
  stackshift: "Admin tools for the StackShift ↔ Desk support flow.",
};

/** The sections this viewer may open, in sidebar order. Only reached by admins and Test Users (others see the lock). */
export function visibleSections(isAdmin: boolean): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => isAdmin || !s.adminOnly);
}

/** The section to show: the requested one when this viewer may open it, else the first visible one (an unknown key, a missing one, or a
 *  non-admin asking for an admin section all land on Test data). Next can hand an array for a repeated param: the first value counts. */
export function resolveSection(raw: string | string[] | undefined | null, isAdmin: boolean): SectionKey {
  const want = Array.isArray(raw) ? raw[0] : raw;
  const visible = visibleSections(isAdmin);
  return (visible.find((s) => s.key === want) ?? visible[0]).key;
}

export const sectionHref = (key: SectionKey) => `/settings?section=${key}`;
