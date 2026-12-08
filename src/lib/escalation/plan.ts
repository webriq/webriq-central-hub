// Task 524 — pure planning for the escalation cron: who is told, over which channel, and the email cap. No database, run by plan.check.ts.
import type { RiskLevel } from "@/lib/scorecard/escalation";

export type Channel = "in_app" | "email";
export const RECIPIENT_ROLES = ["assignees", "project_owner_pm", "assigned_pm", "all_pm", "all_developers"] as const;
export type RecipientRole = (typeof RECIPIENT_ROLES)[number];
export type EmailMode = "off" | "dry_run" | "live";

export type Rule = {
  level: RiskLevel;
  recipient_roles: RecipientRole[];
  recipient_profile_ids: string[];
  channels: Channel[];
  is_active: boolean;
};

/** Who the roles resolve against. Project maps are keyed by project UUID. */
export type Directory = {
  pmIds: readonly string[];
  developerIds: readonly string[];
  /** Project members whose profile role is pm. */
  projectPmIds: ReadonlyMap<string, readonly string[]>;
  /** Project members flagged is_owner (any role). */
  projectOwnerIds: ReadonlyMap<string, readonly string[]>;
};

/**
 * `assignees` is tasks.assignees for a task, and for a ticket the distinct staff authors of its thread (inbox has no assignee column).
 * A ticket has no project: assigned_pm and project_owner_pm reach nobody for it.
 */
export type RecipientContext = { projectId: string | null; assignees: readonly string[] };

export function resolveRecipients(rule: Rule | undefined, ctx: RecipientContext, dir: Directory): string[] {
  if (!rule || !rule.is_active) return [];
  const out = new Set<string>(rule.recipient_profile_ids);
  for (const role of rule.recipient_roles) {
    if (role === "assignees") ctx.assignees.forEach((id) => out.add(id));
    else if (role === "all_pm") dir.pmIds.forEach((id) => out.add(id));
    else if (role === "all_developers") dir.developerIds.forEach((id) => out.add(id));
    else if (role === "assigned_pm" && ctx.projectId) (dir.projectPmIds.get(ctx.projectId) ?? []).forEach((id) => out.add(id));
    else if (role === "project_owner_pm" && ctx.projectId) (dir.projectOwnerIds.get(ctx.projectId) ?? []).forEach((id) => out.add(id));
  }
  return [...out].sort();
}

export type AlertEvent = {
  entityType: "task" | "inbox";
  id: string;
  title: string;
  href: string | null;
  level: RiskLevel;
  /** The overdue digest line (one message per recipient per day) rather than a one-off raise. */
  digest: boolean;
  recipients: readonly string[];
  channels: readonly Channel[];
  /** A test-data item: in-app only, recipients already narrowed to Test Users. */
  isTest: boolean;
  push: boolean;
};

export type InAppMessage = { profileId: string; events: AlertEvent[]; digest: boolean; push: boolean };

/**
 * In-app: one message per raised item per recipient; the digest events of a recipient fold into ONE message.
 * Email: one email per recipient per run, listing every raise and digest line (a test item never emails).
 */
export function planDelivery(events: readonly AlertEvent[]): { inApp: InAppMessage[]; email: Map<string, AlertEvent[]> } {
  const inApp: InAppMessage[] = [];
  const digests = new Map<string, AlertEvent[]>();
  const email = new Map<string, AlertEvent[]>();
  for (const ev of events) {
    for (const profileId of ev.recipients) {
      if (ev.channels.includes("in_app")) {
        if (ev.digest) digests.set(profileId, [...(digests.get(profileId) ?? []), ev]);
        else inApp.push({ profileId, events: [ev], digest: false, push: ev.push });
      }
      if (ev.channels.includes("email") && !ev.isTest) email.set(profileId, [...(email.get(profileId) ?? []), ev]);
    }
  }
  for (const [profileId, evs] of digests) inApp.push({ profileId, events: evs, digest: true, push: true });
  return { inApp, email };
}

/** The send cap: more recipients to email than the cap → send nothing (and the caller logs it). */
export function withinCap(emailCount: number, cap: number): boolean {
  return emailCount <= cap;
}

/** What a run does with the planned emails for each mode. */
export function emailAction(mode: EmailMode, emailCount: number, cap: number): "none" | "dry_run" | "send" | "cap_exceeded" {
  if (emailCount === 0 || mode === "off") return "none";
  if (!withinCap(emailCount, cap)) return "cap_exceeded";
  return mode === "dry_run" ? "dry_run" : "send";
}

/** Digest claims lost to another run: that recipient's digest lines are dropped (raises are untouched). Events left with no recipient go. */
export function dropLostDigests(events: readonly AlertEvent[], lost: ReadonlySet<string>): AlertEvent[] {
  return events
    .map((ev) => (ev.digest ? { ...ev, recipients: ev.recipients.filter((r) => !lost.has(r)) } : ev))
    .filter((ev) => ev.recipients.length > 0);
}

/** Profile ids that appear in at least one digest line. */
export function digestRecipients(events: readonly AlertEvent[]): string[] {
  return [...new Set(events.filter((e) => e.digest).flatMap((e) => e.recipients))].sort();
}

/** Postgres / PostgREST codes that mean "this table or column is not migrated yet" (the only errors a run may answer with `skipped`). */
const NOT_MIGRATED = new Set(["42703", "42P01", "PGRST204", "PGRST205"]);
export const isNotMigrated = (code: string | null | undefined): boolean => !!code && NOT_MIGRATED.has(code);

/**
 * Raised items whose every in-app recipient failed: `failures` holds `${profileId}|${eventKey}`. An item with no in-app recipient
 * (email-only rule, nobody to tell) is not listed, and a partial failure keeps the level. Digest lines never count.
 */
export function itemsWithAllInAppFailed(events: readonly (AlertEvent & { key: string })[], failures: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const ev of events) {
    if (ev.digest || !ev.channels.includes("in_app") || ev.recipients.length === 0) continue;
    if (ev.recipients.every((r) => failures.has(`${r}|${ev.key}`))) out.push(ev.key);
  }
  return out;
}
