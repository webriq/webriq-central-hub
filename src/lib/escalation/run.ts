import { normaliseLogRow } from "./log-rows";
import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope } from "@/lib/test-data";
import { createNotification } from "@/lib/notifications";
import { sendEscalationEmail } from "@/lib/email/escalation-email";
import { emailLogDetail, parseTestTo, resolveRedirect, sendErrorForConsole, sendErrorText, TEST_TO_ENV } from "./email-test";
import { buildItemHref, buildProjectHref } from "@/lib/projects/deep-links";
import { V2_ROUTES } from "@/config/constants";
import {
  ALL_HANDS_BUSINESS_HOURS_ONLY, gateAllHands, inAllHandsHours, isAllHandsEscalatable, isAllHandsWindow, isBusinessDay, isClearedStatus, isEscalatable, lastActivity, rankOf, riskLevel, shouldAlert,
  type EscalationItem, type RiskLevel,
} from "@/lib/scorecard/escalation";
import { manilaDate } from "@/lib/scorecard/deadline";
import { itemsFromTree, type TreeRow } from "@/lib/scorecard/ontime";
import { fetchAll, fetchByIds, MeasureUnavailable } from "@/lib/scorecard/paginate";
import { toSlaSeverity } from "@/lib/scorecard/severity";
import { committedWithException, loadDeadlineChanges, loadHolidaySet, loadProjects, loadStatusEvents } from "@/lib/scorecard/measures/data";
import { loadTicketFacts } from "@/lib/scorecard/measures/inbox-facts";
import {
  buildCustomerPmIds, digestRecipients, dropLostDigests, emailAction, isNotMigrated, itemsWithAllInAppFailed, planDelivery, resolveRecipients,
  type AlertEvent, type Channel, type Directory, type EmailMode, type Rule, type TicketPmFallback,
} from "./plan";
import { levelForKind, withKindFallback } from "@/lib/desk/ticket-kind";
import { DEFAULT_SETTINGS, parseSettingsRow, SETTINGS_COLS, SETTINGS_COLS_240, SETTINGS_COLS_LEGACY, type Settings } from "./settings";

// Task 524 — the escalation run (spec D10, R10, R15). Server-only: reads team-wide with adminClient (a cron service job, no session), writes
// only tasks/inbox.risk_level, escalation_log and notifications. Test data is INCLUDED but only Test Users hear about it, in-app only (R15).

export type Scope = "daily" | "allhands";
export type RunSummary = {
  scope: Scope;
  dryRun: boolean;
  skipped?: string;
  evaluated: number;
  raised: { level: RiskLevel; entityType: "task" | "inbox"; id: string; from: RiskLevel | null }[];
  changed: number;
  inApp: number;
  /** test_to (task 613/614): emails are redirected (the env override, or Settings "only these addresses"); test_source says which.
   *  Never the addresses themselves. */
  email: { mode: EmailMode; action: string; recipients: number; test_to: boolean; test_source?: "env" | "settings" | null };
  noRecipients: { level: RiskLevel; entityType: "task" | "inbox"; id: string }[];
  /** Task 583: the deployed All hands business-hours switch (NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY), on every result. */
  allHandsBusinessHoursOnly: boolean;
  /** Task 582: critical tickets past 2 hours whose All hands raise waits for business hours (set only when > 0). */
  allHandsHeld?: number;
  /** Task 586: set when the escalation_log insert failed (the raises were still delivered). */
  logFailed?: string;
};

type TaskRow = {
  id: string; project_id: string; parent_task_id: string | null; title: string; status: string; kind: "task" | "checklist";
  due_date: string | null; baseline_due_date: string | null; display_id: string | null; assignees: string[] | null; created_at: string;
  risk_level: RiskLevel | null; risk_raised_at: string | null;
};
type InboxRow = {
  id: string; ticket_id: string; subject: string; priority: string; status: string; created_at: string; customer_id: string | null;
  hold_reason: string | null; risk_level: RiskLevel | null; risk_raised_at: string | null;
  /** Task 594: a non-ticket (set) holds no level. Absent before migration 233. */
  not_a_ticket_kind?: string | null;
};
type Entity = {
  entityType: "task" | "inbox"; id: string; title: string; href: string | null; projectId: string | null; assignees: string[];
  /** Task 592: a ticket's customer (its "Assigned PMs" are that customer's PMs); undefined for a task. */
  customerId?: string | null;
  isTest: boolean; old: RiskLevel | null; oldRaisedAt: string | null; next: RiskLevel | null; overdueNow: boolean;
};

const TASK_COLS = "id, project_id, parent_task_id, title, status, kind, due_date, baseline_due_date, display_id, assignees, created_at, risk_level, risk_raised_at";
const LEVEL_TITLE: Record<RiskLevel, string> = { stale: "Stale", high_risk: "High risk", critical: "Critical", overdue: "Overdue", all_hands: "All hands" };

async function loadSettings(): Promise<Settings | null> {
  // Task 592: migration 232's columns may not exist yet (42703): read the original three and use the default fallback (all_pm).
  // 42703 on the ORIGINAL columns still means migration 228 is missing (skip, as before).
  // Task 614: migration 240's columns (email_recipients / email_only_to) may not exist yet either: then 'normal' recipients.
  let { data, error } = await adminClient.from("escalation_settings").select(SETTINGS_COLS_240).maybeSingle();
  if (error && error.code === "42703") ({ data, error } = await adminClient.from("escalation_settings").select(SETTINGS_COLS).maybeSingle());
  if (error && error.code === "42703") ({ data, error } = await adminClient.from("escalation_settings").select(SETTINGS_COLS_LEGACY).maybeSingle());
  if (error) {
    if (["42P01", "PGRST205", "42703"].includes(error.code ?? "")) return null;
    throw new Error(`escalation_settings: ${error.message}`);
  }
  return data ? parseSettingsRow(data as never) : DEFAULT_SETTINGS;
}

/** Task 592: the ticket PM fallback for read-only callers (the Escalations page). Never throws: any failure is the default (all_pm). */
export async function loadTicketPmFallback(): Promise<TicketPmFallback> {
  try {
    return await liveFallback((await loadSettings())?.ticket_pm_fallback ?? DEFAULT_SETTINGS.ticket_pm_fallback);
  } catch (err) {
    console.error("[escalation] fallback setting read failed; using all_pm:", err);
    return DEFAULT_SETTINGS.ticket_pm_fallback;
  }
}

export async function loadRules(): Promise<Map<RiskLevel, Rule>> {
  const rows = await fetchAll<Rule>("escalation_rules", (from, to) =>
    adminClient.from("escalation_rules").select("level, recipient_roles, recipient_profile_ids, channels, is_active").order("level").range(from, to) as never);
  return new Map(rows.map((r) => [r.level, r]));
}

export async function loadDirectory(projectIds: readonly string[], customerIds: readonly string[] = []): Promise<Directory> {
  const profiles = await fetchAll<{ id: string; role: string }>("profiles", (from, to) =>
    adminClient.from("profiles").select("id, role").in("role", ["pm", "developer"]).order("id").range(from, to));
  const pmIds = new Set(profiles.filter((p) => p.role === "pm").map((p) => p.id));
  // Task 592: a ticket's customer PMs. Fails soft: on any error the map stays empty, so the fallback setting applies and the run goes on.
  let customerPmIds: Map<string, string[]> | undefined;
  let customerProjects: { id: string; customer_id: string | null }[] = [];
  if (customerIds.length > 0) {
    try {
      const wanted = new Set(customerIds);
      customerProjects = [...(await loadProjects()).values()].filter((p) => p.customer_id && wanted.has(p.customer_id)).map((p) => ({ id: p.id, customer_id: p.customer_id }));
    } catch (err) {
      console.error("[escalation] customer projects lookup failed; using the ticket PM fallback:", err);
    }
  }
  const allProjectIds = [...new Set([...projectIds, ...customerProjects.map((p) => p.id)])];
  const members = await fetchByIds<{ project_id: string; user_id: string; is_owner: boolean }>("project_members", allProjectIds, (chunk, from, to) =>
    adminClient.from("project_members").select("project_id, user_id, is_owner").in("project_id", chunk).order("id").range(from, to));
  const projectPmIds = new Map<string, string[]>();
  const projectOwnerIds = new Map<string, string[]>();
  for (const m of members) {
    if (pmIds.has(m.user_id)) projectPmIds.set(m.project_id, [...(projectPmIds.get(m.project_id) ?? []), m.user_id]);
    if (m.is_owner) projectOwnerIds.set(m.project_id, [...(projectOwnerIds.get(m.project_id) ?? []), m.user_id]);
  }
  if (customerProjects.length > 0) customerPmIds = buildCustomerPmIds(customerProjects, members, pmIds);
  return { pmIds: [...pmIds], developerIds: profiles.filter((p) => p.role === "developer").map((p) => p.id), projectPmIds, projectOwnerIds, customerPmIds };
}

/** Task 592: the named fallback people that still exist as staff (an unknown or client id is ignored, like a rule's named people). Fails soft. */
async function liveFallback(fb: TicketPmFallback): Promise<TicketPmFallback> {
  if (fb.mode !== "named" || fb.profileIds.length === 0) return fb;
  try {
    const rows = await fetchByIds<{ id: string; role: string }>("profiles", fb.profileIds, (chunk, from, to) =>
      adminClient.from("profiles").select("id, role").in("id", chunk).order("id").range(from, to));
    const ok = new Set(rows.filter((r) => r.role !== "client").map((r) => r.id));
    return { mode: "named", profileIds: fb.profileIds.filter((id) => ok.has(id)) };
  } catch (err) {
    console.error("[escalation] fallback people lookup failed; using them as stored:", err);
    return fb;
  }
}

/** Distinct staff authors per thread (inbox_messages, any visibility): the ticket "assignees". */
export async function loadThreadStaff(inboxIds: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await fetchByIds<{ inbox_id: string; author_id: string | null }>("inbox_messages", inboxIds, (chunk, from, to) =>
    adminClient.from("inbox_messages").select("inbox_id, author_id").eq("author_type", "staff").is("deleted_at", null).in("inbox_id", chunk).order("id").range(from, to));
  const map = new Map<string, Set<string>>();
  for (const r of rows) if (r.author_id) map.set(r.inbox_id, (map.get(r.inbox_id) ?? new Set()).add(r.author_id));
  return new Map([...map].map(([k, v]) => [k, [...v]]));
}

async function testUsersAmong(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await fetchByIds<{ id: string }>("profiles", ids, (chunk, from, to) =>
    adminClient.from("profiles").select("id").eq("is_test_user", true).in("id", chunk).order("id").range(from, to));
  return new Set(rows.map((r) => r.id));
}

async function emailsFor(ids: ReadonlySet<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let page = 1; ids.size > 0; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data) throw new Error(`auth listUsers: ${error?.message}`);
    for (const u of data.users) if (u.email && ids.has(u.id)) out.set(u.id, u.email);
    if (data.users.length < 1000) break;
  }
  return out;
}

/** Task 613 — profile names for the test-mode marks. Best effort: a failed read returns none (the email address is used instead). */
async function fullNames(ids: ReadonlySet<string>): Promise<Map<string, string | null>> {
  if (!ids.size) return new Map();
  try {
    const rows = await fetchByIds<{ id: string; full_name: string | null }>("profiles", [...ids], (chunk, from, to) =>
      adminClient.from("profiles").select("id, full_name").in("id", chunk).order("id").range(from, to));
    return new Map(rows.map((r) => [r.id, r.full_name]));
  } catch (err) {
    console.error("[escalation] profile names for test mode failed:", err instanceof Error ? err.message : err);
    return new Map();
  }
}

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ticketHref = (id: string) => `${V2_ROUTES.DESK_INBOX}/${id}`;

async function evaluateTasks(now: Date, goLive: string, holidays: ReadonlySet<string>, scope: Awaited<ReturnType<typeof loadTestScope>>) {
  const today = manilaDate(now.toISOString());
  const all = await fetchAll<TaskRow>("tasks", (from, to) =>
    adminClient.from("tasks").select(TASK_COLS).order("id").range(from, to) as never);
  const plain = all.filter((t) => t.kind === "task" && t.status !== "cancelled");
  const projectRows = await fetchAll<{ id: string; name: string; project_id: string | null; customer_id: string | null; external_project_id: string | null }>("projects", (from, to) =>
    adminClient.from("projects").select("id, name, project_id, customer_id, external_project_id").order("id").range(from, to));
  const projects = new Map(projectRows.map((p) => [p.id, p]));
  const testProjects = new Set(scope.projectIds);
  const testCustomers = new Set(scope.customerIds);
  const isTest = (pid: string) => testProjects.has(pid) || testCustomers.has(projects.get(pid)?.customer_id ?? "");

  const dateOf = (t: TaskRow) => t.baseline_due_date ?? t.due_date;
  const tree: TreeRow[] = plain.map((t) => ({ id: t.id, parent_task_id: t.parent_task_id, due_date: dateOf(t) }));
  const itemIds = new Set(itemsFromTree(tree));
  const inProgress = plain.filter((t) => t.status.toLowerCase() === "in_progress");
  const evaluate = plain.filter((t) => itemIds.has(t.id) || t.status.toLowerCase() === "in_progress" || t.risk_level != null);

  const dueIds = evaluate.filter((t) => itemIds.has(t.id)).map((t) => t.id);
  const changes = await loadDeadlineChanges("task", dueIds);
  const staleIds = inProgress.map((t) => t.id);
  const logs = await fetchByIds<{ task_id: string | null; date_logged: string }>("time_logs", staleIds, (chunk, from, to) =>
    adminClient.from("time_logs").select("task_id, date_logged").in("task_id", chunk).order("id").range(from, to));
  const comments = await fetchByIds<{ task_id: string; created_at: string }>("task_comments", staleIds, (chunk, from, to) =>
    adminClient.from("task_comments").select("task_id, created_at").in("task_id", chunk).order("id").range(from, to));
  const events = await loadStatusEvents("task", staleIds);
  const group = <T extends { task_id: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) if (r.task_id) m.set(r.task_id, [...(m.get(r.task_id) ?? []), r]);
    return m;
  };
  const logsBy = group(logs);
  const commentsBy = group(comments);
  const floor = Date.parse(`${goLive}T00:00:00+08:00`);

  const entities: Entity[] = [];
  for (const t of evaluate) {
    const p = projects.get(t.project_id);
    const committed = itemIds.has(t.id) ? committedWithException(dateOf(t), changes.get(t.id)).committed : null;
    const due = isEscalatable(committed, goLive) ? committed : null;
    // F1 for stale: the inactivity clock never starts before go-live, so day one flags nothing.
    // Task 608: the real (unfloored) time also goes on the item, for the 30-day rule.
    let lastActivityAt: string | null = null;
    let realLastActivityAt: string | null = null;
    if (t.status.toLowerCase() === "in_progress") {
      const la = lastActivity({
        logDates: (logsBy.get(t.id) ?? []).map((l) => l.date_logged), commentAts: (commentsBy.get(t.id) ?? []).map((c) => c.created_at),
        statusAts: (events.get(t.id) ?? []).map((e) => e.at), createdAt: t.created_at,
      });
      realLastActivityAt = la;
      lastActivityAt = new Date(Math.max(Date.parse(la), floor)).toISOString();
    }
    const item: EscalationItem = { kind: "task", status: t.status, committed: due, lastActivityAt, realLastActivityAt, createdAt: t.created_at };
    entities.push({
      entityType: "task", id: t.id, title: t.title, projectId: t.project_id, assignees: t.assignees ?? [], isTest: isTest(t.project_id),
      href: p ? buildItemHref(buildProjectHref({ projectDisplayId: p.project_id, isLegacy: p.external_project_id != null }), "task", t.display_id) : null,
      old: t.risk_level, oldRaisedAt: t.risk_raised_at, next: riskLevel(item, now, holidays),
      overdueNow: due != null && !isClearedStatus(t.status) && today > due,
    });
  }
  return entities;
}

async function evaluateTickets(now: Date, goLive: string, holidays: ReadonlySet<string>, scope: Awaited<ReturnType<typeof loadTestScope>>, only: "all" | "critical", held: { count: number }) {
  const inWindow = isAllHandsWindow(now, holidays);
  const today = manilaDate(now.toISOString());
  const cols = "id, ticket_id, subject, priority, status, created_at, customer_id, hold_reason, risk_level, risk_raised_at";
  const rows = await withKindFallback((withKind) => fetchAll<InboxRow>("inbox", (from, to) =>
    adminClient.from("inbox").select(withKind ? `${cols}, not_a_ticket_kind` : cols)
      .is("deleted_at", null).or("status.neq.closed,risk_level.not.is.null").order("id").range(from, to) as never));
  const picked = only === "critical" ? rows.filter((r) => toSlaSeverity("inbox", r.priority) === "critical") : rows;
  const facts = new Map((await loadTicketFacts({ start: today, end: today }, now, { projectScope: false })).map((f) => [f.id, f]));
  const testCustomers = new Set(scope.customerIds);
  return picked.map<Entity>((r) => {
    const deadline = facts.get(r.id)?.resolutionDeadline ?? null;
    const due = deadline && isEscalatable(manilaDate(deadline), goLive) ? deadline : null;
    const item: EscalationItem = { kind: "ticket", status: r.status, priority: r.priority, createdAt: r.created_at, holdReason: r.hold_reason, resolutionDeadline: due };
    // Task 594: a non-ticket holds no level and is never overdue: an existing level is cleared by the daily run (lowering never alerts).
    const nonTicket = !!r.not_a_ticket_kind;
    let next = levelForKind(r.not_a_ticket_kind, riskLevel(item, now, holidays));
    // all_hands is judged by created_at >= go-live, not a committed date (manager decision).
    if (next === "all_hands" && !isAllHandsEscalatable(r.created_at, goLive)) next = riskLevel({ ...item, priority: "normal" }, now, holidays);
    // Task 582: outside business hours a new all_hands waits; the ticket keeps its due level meanwhile.
    if (gateAllHands(next, r.risk_level, inWindow) === "hold") {
      held.count++;
      next = riskLevel({ ...item, priority: "normal" }, now, holidays);
    }
    return {
      entityType: "inbox", id: r.id, title: `${r.ticket_id}: ${r.subject}`, href: ticketHref(r.id), projectId: null, customerId: r.customer_id, assignees: [],
      isTest: !!r.customer_id && testCustomers.has(r.customer_id), old: r.risk_level, oldRaisedAt: r.risk_raised_at, next,
      overdueNow: !nonTicket && due != null && r.status.toLowerCase() !== "closed" && now.getTime() > Date.parse(due),
    };
  });
}

/** Never throws (a delivered raise must not be reverted because its log failed); returns the first error message, or null. */
async function writeLog(rows: Record<string, unknown>[]): Promise<string | null> {
  let failed: string | null = null;
  const full = rows.map(normaliseLogRow);
  for (let i = 0; i < full.length; i += 200) {
    const { error } = await adminClient.from("escalation_log").insert(full.slice(i, i + 200) as never, { defaultToNull: false });
    if (error) {
      console.error("[escalation] log insert failed:", error.message);
      failed ??= error.message;
    }
  }
  return failed;
}

/** Puts a raise back to its old level, only where the stored level is still the one this run wrote (so a later change is never clobbered). */
async function revertLevels(entities: readonly Entity[]) {
  for (const e of entities) {
    const table = e.entityType === "task" ? "tasks" : "inbox";
    const patch = { risk_level: e.old, risk_raised_at: e.oldRaisedAt };
    let q = adminClient.from(table).update(patch as never).eq("id", e.id);
    q = e.next ? q.eq("risk_level", e.next) : q.is("risk_level", null);
    const { error } = await q;
    if (error) console.error(`[escalation] could not revert ${table} ${e.id}:`, error.message);
  }
}

export async function runEscalation(opts: { scope: Scope; dryRun: boolean; now?: Date }): Promise<RunSummary> {
  const now = opts.now ?? new Date();
  const summary: RunSummary = {
    scope: opts.scope, dryRun: opts.dryRun, evaluated: 0, raised: [], changed: 0, inApp: 0,
    email: { mode: "off", action: "none", recipients: 0, test_to: false, test_source: null }, noRecipients: [], allHandsBusinessHoursOnly: ALL_HANDS_BUSINESS_HOURS_ONLY,
  };
  try {
    const settings = await loadSettings();
    if (!settings) return { ...summary, skipped: "migration 228 not applied" };
    summary.email.mode = settings.email_mode;
    // Task 613 — test mode: read once per run. Set but not a valid address = normal behaviour, with one warning (never the value in the log).
    const testTo = parseTestTo(process.env[TEST_TO_ENV]);
    if (testTo.invalid) console.warn(`[escalation] ${TEST_TO_ENV} is set but is not a valid email address: test mode is OFF, emails go to the real recipients.`);
    // Task 614 — the effective redirect: the env override wins, then Settings "only these addresses", else the normal recipients.
    const redirect = resolveRedirect(testTo, settings);
    const redirectTo = redirect?.to ?? null;
    summary.email.test_to = !!redirect;
    summary.email.test_source = redirect?.source ?? null;
    if (!settings.go_live_date) return { ...summary, skipped: "escalation is off (no go-live date)" };
    const today = manilaDate(now.toISOString());
    if (opts.scope === "daily" && !isBusinessDay(now, await loadHolidaySet(today, today))) return { ...summary, skipped: "not a business day" };
    // Task 582: the all-hands run does nothing outside business hours (the pure hour test first, so most off-hours runs read nothing).
    if (opts.scope === "allhands" && !isAllHandsWindow(now, inAllHandsHours(now) ? await loadHolidaySet(today, today) : new Set())) {
      return { ...summary, skipped: "outside business hours (All hands raises Mon–Fri 07:00–19:00 Manila, not on HR holidays)" };
    }

    const holidays = await loadHolidaySet(addDays(today, -400), today);
    const scope = await loadTestScope();
    const held = { count: 0 };
    const entities = [
      ...(opts.scope === "daily" ? await evaluateTasks(now, settings.go_live_date, holidays, scope) : []),
      ...(await evaluateTickets(now, settings.go_live_date, holidays, scope, opts.scope === "daily" ? "all" : "critical", held)),
    ];
    summary.evaluated = entities.length;
    if (held.count > 0) summary.allHandsHeld = held.count;

    // The all-hands run only raises all_hands; clearing and lowering are the daily run's job.
    const considered = opts.scope === "allhands" ? entities.filter((e) => e.next === "all_hands" && rankOf(e.old) < rankOf("all_hands")) : entities;
    const changed = considered.filter((e) => e.next !== e.old);
    const raises = changed.filter((e) => shouldAlert(e.old, e.next));
    summary.changed = changed.length;
    summary.raised = raises.map((e) => ({ level: e.next!, entityType: e.entityType, id: e.id, from: e.old }));

    // Alert lines: a raise (not `overdue` on the daily run: the digest covers it) and the daily overdue digest of everything still overdue.
    const alertSet: { e: Entity; digest: boolean }[] = [
      ...raises.filter((e) => !(opts.scope === "daily" && e.next === "overdue")).map((e) => ({ e, digest: false })),
      ...(opts.scope === "daily" ? entities.filter((e) => e.overdueNow).map((e) => ({ e, digest: true })) : []),
    ];
    if (opts.dryRun && alertSet.length === 0) return summary;

    // 1. Resolve everything read-only BEFORE any write (a failure here loses nothing): recipients, test users (R15) and email addresses,
    // for every candidate line. Lines of a raise that another run wins are dropped after the write.
    const rules = await loadRules();
    const dir = await loadDirectory(
      [...new Set(alertSet.map(({ e }) => e.projectId).filter((p): p is string => !!p))],
      [...new Set(alertSet.filter(({ e }) => e.entityType === "inbox").map(({ e }) => e.customerId).filter((c): c is string => !!c))],
    );
    const fallback = await liveFallback(settings.ticket_pm_fallback);
    const staff = await loadThreadStaff(alertSet.filter(({ e }) => e.entityType === "inbox").map(({ e }) => e.id));
    const candidate: (AlertEvent & { key: string })[] = alertSet.map(({ e, digest }) => {
      const level: RiskLevel = digest ? "overdue" : e.next!;
      const rule = rules.get(level);
      const recipients = resolveRecipients(rule, { projectId: e.projectId, customerId: e.customerId, assignees: e.entityType === "inbox" ? staff.get(e.id) ?? [] : e.assignees }, dir, fallback);
      if (recipients.length === 0) summary.noRecipients.push({ level, entityType: e.entityType, id: e.id });
      return {
        key: `${e.entityType}:${e.id}`, entityType: e.entityType, id: e.id, title: e.title, href: e.href, level, digest, recipients, isTest: e.isTest,
        channels: e.isTest ? (["in_app"] as Channel[]) : ((rule?.channels ?? []) as Channel[]), push: level !== "stale",
      };
    });
    // R15: a test item is told to Test Users only; a failed lookup tells nobody.
    const testers = await testUsersAmong([...new Set(candidate.filter((e) => e.isTest).flatMap((e) => e.recipients))])
      .catch((err) => { console.error("[escalation] test-user lookup failed:", err); return new Set<string>(); });
    const resolved = candidate.map((e) => (e.isTest ? { ...e, recipients: e.recipients.filter((r) => testers.has(r)) } : e));
    const emails = settings.email_mode === "off" ? new Map<string, string>() : await emailsFor(new Set(planDelivery(resolved).email.keys()));
    // Task 613: the names for "[TEST for <name>]", only when test mode would send. A failed read uses each person's email instead.
    const names = redirect && settings.email_mode === "live" ? await fullNames(new Set(emails.keys())) : new Map<string, string | null>();

    // 2. Write the new levels (conditional on the old value, so two overlapping runs never alert the same raise twice).
    const won = new Set<string>();
    const written: Entity[] = [];
    for (const e of changed) {
      if (opts.dryRun) { won.add(`${e.entityType}:${e.id}`); continue; }
      const table = e.entityType === "task" ? "tasks" : "inbox";
      let q = adminClient.from(table).update({ risk_level: e.next, risk_raised_at: e.next ? now.toISOString() : null } as never).eq("id", e.id);
      q = e.old ? q.eq("risk_level", e.old) : q.is("risk_level", null);
      const { data, error } = await q.select("id");
      if (error) {
        // Only "not migrated" is a skip. A real DB error reverts what this run wrote, logs a failed run row and surfaces as a 500.
        if (isNotMigrated(error.code)) {
          await revertLevels(written);
          throw new MeasureUnavailable(`${table}.risk_level: ${error.message}`);
        }
        await revertLevels(written);
        await writeLog([{ scope: opts.scope, email_mode: settings.email_mode, kind: "run", status: "failed", dry_run: false, detail: { error: `${table}.risk_level: ${error.message}`, code: error.code ?? null, reverted: written.length } }]);
        throw new Error(`${table}.risk_level: ${error.message}`);
      }
      if (data?.length) { won.add(`${e.entityType}:${e.id}`); written.push(e); }
    }

    // 3. Deliver. From here a failure must not lose a raise: the written levels are reverted so the next run re-raises them, and a failed log row says why.
    const claimed: number[] = [];
    const base = { scope: opts.scope, email_mode: settings.email_mode };
    const logs: Record<string, unknown>[] = [];
    try {
      const live = resolved.filter((e) => e.digest || won.has(e.key));
      // The overdue digest is claimed per recipient per Manila day through the unique index; a lost claim means another run sent it.
      const lost = new Set<string>();
      if (!opts.dryRun) {
        for (const profileId of digestRecipients(live)) {
          const items = live.filter((e) => e.digest && e.recipients.includes(profileId)).length;
          const { data, error } = await adminClient.from("escalation_log").insert({
            ...base, kind: "digest", recipient_id: profileId, digest_day: today, recipient_ids: [profileId], channels: ["in_app", "email"], dry_run: false, detail: { items },
          } as never).select("id");
          if (error?.code === "23505") lost.add(profileId);
          else if (error) throw new Error(`escalation_log digest claim: ${error.message}`);
          else if (data?.[0]) claimed.push((data[0] as { id: number }).id);
        }
      }
      const final = dropLostDigests(live, lost);
      const plan = planDelivery(final);
      const emailTargets = [...plan.email].filter(([id]) => emails.has(id));
      const action = emailAction(settings.email_mode, emailTargets.length, settings.email_send_cap);
      summary.email = { mode: settings.email_mode, action, recipients: emailTargets.length, test_to: !!redirect, test_source: redirect?.source ?? null };
      summary.inApp = plan.inApp.length;
      if (opts.dryRun) return summary;

      for (const e of changed) {
        if (!won.has(`${e.entityType}:${e.id}`)) continue;
        const ev = final.find((x) => x.id === e.id && x.entityType === e.entityType && !x.digest);
        logs.push({ ...base, kind: "raise", entity_type: e.entityType, entity_id: e.id, old_level: e.old, new_level: e.next, recipient_ids: ev?.recipients ?? [], channels: ev?.channels ?? [], dry_run: false });
      }
      // One recipient's failed notification never stops the others; it is logged against that recipient.
      const inAppFailures = new Set<string>();
      for (const m of plan.inApp) {
        const first = m.events[0];
        const payload = m.digest
          ? { type: "escalation_digest", title: `${m.events.length} overdue item${m.events.length === 1 ? "" : "s"}`, body: m.events.slice(0, 5).map((x) => x.title).join("; "), url: first.href ?? undefined }
          : { type: "escalation", title: `${LEVEL_TITLE[first.level]}: ${first.title}`, body: first.title, url: first.href ?? undefined };
        try {
          await createNotification(m.profileId, payload, { push: m.push });
        } catch (err) {
          console.error(`[escalation] in-app to ${m.profileId} failed:`, err);
          for (const x of m.events) inAppFailures.add(`${m.profileId}|${x.entityType}:${x.id}`);
          logs.push({ ...base, kind: "raise", status: "failed", recipient_ids: [m.profileId], channels: ["in_app"], dry_run: false, detail: { error: String(err instanceof Error ? err.message : err), items: m.events.map((x) => x.id) } });
        }
      }
      // A raise whose every in-app recipient failed is not delivered at all: put its level back so the next run re-raises it.
      const undelivered = new Set(itemsWithAllInAppFailed(final.map((e) => ({ ...e, key: `${e.entityType}:${e.id}` })), inAppFailures));
      if (undelivered.size) {
        const back = written.filter((e) => undelivered.has(`${e.entityType}:${e.id}`));
        await revertLevels(back);
        for (const e of back) logs.push({ ...base, kind: "raise", status: "failed", entity_type: e.entityType, entity_id: e.id, old_level: e.old, new_level: e.next, dry_run: false, detail: { error: "every in-app notification failed", reverted: true } });
      }
      if (action === "send") {
        for (let i = 0; i < emailTargets.length; i += 5) {
          const batch = emailTargets.slice(i, i + 5);
          // Task 613: in test mode each email still goes out once per original recipient, to the test address, marked with who it was for.
          const res = await Promise.allSettled(batch.map(([id, evs]) => sendEscalationEmail(emails.get(id)!, evs.map((x) => ({ title: x.title, level: x.level, digest: x.digest, href: x.href })),
            redirectTo ? { to: redirectTo, fullName: names.get(id) ?? null } : undefined)));
          res.forEach((r, idx) => {
            // Task 613 QA fix: in test mode only a scrubbed message reaches the console, never the error object (it carries the addresses).
            if (r.status === "rejected") console.error(`[escalation] email to ${batch[idx][0]} failed:`, sendErrorForConsole(r.reason, redirectTo));
            // The log keeps the REAL recipient and test_to; the test address is never stored (scrubbed from errors too).
            logs.push({ ...base, kind: "email", status: r.status === "fulfilled" ? "ok" : "failed", recipient_ids: [batch[idx][0]], channels: ["email"], dry_run: false,
              detail: emailLogDetail(batch[idx][1].length, redirectTo, r.status === "rejected" ? sendErrorText(r.reason, redirectTo) : undefined) });
          });
        }
      } else if (action === "dry_run") {
        for (const [id, evs] of emailTargets) logs.push({ ...base, kind: "email", recipient_ids: [id], channels: ["email"], dry_run: true, detail: emailLogDetail(evs.length, redirectTo) });
      } else if (action === "cap_exceeded") {
        logs.push({ ...base, kind: "cap_exceeded", dry_run: false, detail: { recipients: emailTargets.length, cap: settings.email_send_cap } });
      }
      logs.push({ ...base, kind: "run", dry_run: false, detail: { evaluated: summary.evaluated, changed: summary.changed, raised: summary.raised.length, in_app: summary.inApp, email: summary.email, no_recipients: summary.noRecipients.length, digests_lost: lost.size, all_hands_business_hours_only: summary.allHandsBusinessHoursOnly } });
      const logFailed = await writeLog(logs);
      if (logFailed) summary.logFailed = logFailed;
      return summary;
    } catch (err) {
      // Put the levels back (only where our write is still the current value) and release the digest claims, so the next run re-raises everything.
      await revertLevels(written);
      if (claimed.length) await adminClient.from("escalation_log").delete().in("id", claimed);
      await writeLog(written.map((e) => ({
        ...base, kind: "raise", status: "failed", entity_type: e.entityType, entity_id: e.id, old_level: e.old, new_level: e.next, dry_run: false,
        detail: { error: String(err instanceof Error ? err.message : err), reverted: true },
      })));
      throw err;
    }
  } catch (e) {
    if (e instanceof MeasureUnavailable) return { ...summary, skipped: e.message };
    throw e;
  }
}
