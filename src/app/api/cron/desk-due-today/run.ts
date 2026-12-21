// Task 641 — the morning "due today" Desk reminder run (06:00 Manila, every day). Reads the still-open Desk tickets (due-today-data.ts: the SLA page's exclusions and
// the same per-ticket helper as the ticket card), groups them into Reply due today / Close due today / Overdue, and sends the SAME full list to everyone chosen in
// Settings › Desk reminder: in-app (type desk_due_today, no push) plus email following the escalation email mode and "Send emails to" (615). Task 649: whole-group roles
// (All PMs, All developers, All admins) and named people get the full list; Assignees, Assigned PMs and Project owner PM get only the tickets that are theirs. Nothing is
// sent to someone whose list is empty, and nothing at all when the list is empty. Clients, inactive staff and roles without Desk › Inbox access get nothing. It never changes a ticket. adminClient: cron service job under
// src/app/api/cron/** (documented exception). Never throws. Off, migration 260 missing, no settings row, empty list, or already sent today -> nothing sent. A staff call
// goes through the same last_run_at claim, so it never double-sends.
import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { loadPermissions } from "@/lib/permissions/load";
import { hasPermission } from "@/lib/permissions/can";
import { loadEmailDelivery, loadFullNames } from "@/lib/escalation/email-delivery";
import { loadThreadStaff, loadTicketPmFallback } from "@/lib/escalation/run";
import { loadDeskDirectory } from "@/lib/desk/recipients-server";
import { isTicketScoped, normalizeRoles } from "@/lib/desk/recipients";
import { sendErrorForConsole } from "@/lib/escalation/email-test";
import { fetchByIds } from "@/lib/scorecard/paginate";
import { sendDueTodayEmail } from "@/lib/email/desk-due-today-email";
import { loadOpenDueItems } from "@/lib/desk/due-today-data";
import { filterDeskRecipients, groupDue, hasContent, manilaYmd, parseSettingsRow, recipientLists, reminderNotification, SETTINGS_COLS, skipReason, type DueItem, type Groups, type StaffRow } from "@/lib/desk/due-today";

export type RunResult = {
  ok: boolean;
  sent: boolean;
  reason?: string;
  tickets?: number;
  recipients?: number;
  skippedNoAccess?: number;
  inAppFailed?: number;
  email?: { mode: string; sent: number; failed: number; test_to?: boolean };
};

const MISSING = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);
const isMissing = (e: { code?: string } | null | undefined) => !!e?.code && MISSING.has(e.code);
const TAG = "cron/desk-due-today";

export async function runDueToday(now: Date): Promise<RunResult> {
  try {
    // 1. The settings (migration 260). Missing table or column -> nothing is sent.
    const { data: row, error: readError } = await adminClient.from("desk_due_today_settings" as never).select(SETTINGS_COLS).maybeSingle();
    if (readError) return isMissing(readError as { code?: string }) ? { ok: true, sent: false, reason: "migration 260 not applied" } : fail("settings read", readError);
    if (!row) return { ok: true, sent: false, reason: "no settings row" };
    const settings = parseSettingsRow(row as Record<string, unknown>);

    // 2. Off or already sent today -> nothing.
    const skip = skipReason(settings, now);
    if (skip) return { ok: true, sent: false, reason: skip };

    // 3. Claim the day (compare-and-set on the value just read): a parallel, retried or staff-triggered call gets 0 rows and sends nothing.
    const nowIso = now.toISOString();
    const lastIso = settings.lastRunAt;
    const claim = adminClient.from("desk_due_today_settings" as never).update({ last_run_at: nowIso } as never).eq("id", true);
    const { data: claimed, error: claimError } = await (lastIso ? claim.eq("last_run_at", lastIso) : claim.is("last_run_at", null)).select("id");
    if (claimError) return fail("claim", claimError);
    if (!(claimed as unknown[] | null)?.length) return { ok: true, sent: false, reason: "already claimed" };
    const restore = async () => {
      const { error } = await adminClient.from("desk_due_today_settings" as never).update({ last_run_at: lastIso } as never).eq("id", true).eq("last_run_at", nowIso);
      if (error) console.error(`[${TAG}] marker restore failed:`, error.message);
    };

    // 4. Load and group. Any failure before delivery puts the marker back (the next call retries) and sends nothing.
    let groups: Groups;
    let lists: Map<string, Groups>;
    let skippedNoAccess: number;
    try {
      const items = await loadOpenDueItems(now);
      groups = groupDue(items, nowIso);
      if (!hasContent(groups)) return { ok: true, sent: false, reason: "nothing due", tickets: 0 };
      const audience = await loadAudience(settings, items);
      skippedNoAccess = audience.skippedNoAccess;
      lists = new Map();
      for (const [id, list] of audience.lists) {
        const g = groupDue(list, nowIso);
        if (hasContent(g)) lists.set(id, g); // someone whose own list is empty gets nothing
      }
    } catch (err) {
      await restore();
      return fail("load", err); // fail closed: no reminder rather than a wrong audience or list
    }
    if (!lists.size) return { ok: true, sent: false, reason: "no recipients", tickets: groups.total, skippedNoAccess };

    // 5. Deliver. Past this point the marker stays: a retry must not send twice. One recipient's failure never stops the others.
    let inApp = 0;
    let inAppFailed = 0;
    for (const [id, own] of lists) {
      try {
        await createNotification(id, { type: "desk_due_today", ...reminderNotification(own) }, { push: false });
        inApp++;
      } catch (err) {
        inAppFailed++;
        console.error(`[${TAG}] in-app to ${id} failed:`, err);
      }
    }
    const email = await sendEmails(lists, manilaYmd(nowIso));
    return { ok: true, sent: inApp > 0, tickets: groups.total, recipients: lists.size, skippedNoAccess, inAppFailed, email };
  } catch (err) {
    return fail("run", err);
  }
}

function fail(step: string, err: unknown): RunResult {
  const message = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err);
  console.error(`[${TAG}] ${step} failed; nothing sent:`, message);
  return { ok: false, sent: false, reason: `${step} failed` };
}

/** Inactive staff, read here so a failed read is a load failure (the shared helper answers "nobody" on error, which would email deactivated people). */
async function readInactive(): Promise<Set<string>> {
  const { data, error } = await adminClient.from("hub_users").select("id").eq("status", "inactive");
  if (error) throw new Error(`inactive lookup failed: ${error.message}`);
  return new Set((data ?? []).map((r: { id: string }) => r.id));
}

/**
 * Task 649: who gets which list. The chosen roles and named people are resolved per ticket (recipientLists: the directory, the PM fallback setting and, for Assignees, the
 * thread's staff authors are read only when a chosen role needs them), then clients, inactive staff and roles without desk.view_inbox (can(), through loadPermissions) are
 * dropped. Throws on a read error (fail closed). With only All PMs / All admins / named people this is the same audience as before 649.
 */
async function loadAudience(settings: ReturnType<typeof parseSettingsRow>, items: readonly DueItem[]): Promise<{ lists: Map<string, DueItem[]>; skippedNoAccess: number }> {
  const roles = normalizeRoles(settings.recipientRoles);
  const scoped = roles.filter(isTicketScoped);
  const withCustomers = roles.includes("assigned_pm") || roles.includes("project_owner_pm");
  let list = [...items];
  if (roles.includes("assignees")) {
    const threads = await loadThreadStaff(items.map((it) => it.facts.id));
    list = items.map((it) => ({ ...it, assignees: threads.get(it.facts.id) ?? [] }));
  }
  const customerIds = withCustomers ? [...new Set(items.map((it) => it.customerId).filter((c): c is string => !!c))] : [];
  const dir = await loadDeskDirectory([], customerIds);
  const fallback = roles.includes("assigned_pm") && scoped.length ? await loadTicketPmFallback() : undefined;
  const lists = recipientLists(list, settings, dir, fallback ?? { mode: "all_pm", profileIds: [] });
  const ids = [...lists.keys()];
  const staff = await fetchByIds<StaffRow>("profiles", ids, (chunk, from, to) => adminClient.from("profiles").select("id, role").in("id", chunk).order("id").range(from, to));
  const inactive = await readInactive();
  const allowed = new Map<string, boolean>();
  for (const role of new Set(staff.map((p) => p.role).filter((r): r is string => !!r))) allowed.set(role, hasPermission(await loadPermissions(role, adminClient), "desk.view_inbox")); // no session on pg_cron: read role_permissions with the service client, so Settings changes count
  const kept = filterDeskRecipients(ids, staff, inactive, (role) => allowed.get(role) === true);
  const keep = new Set(kept.ids);
  return { lists: new Map([...lists].filter(([id]) => keep.has(id))), skippedNoAccess: kept.skippedNoAccess };
}

// Task 615: email follows the escalation email rule, mode and "Send emails to" (loadEmailDelivery): in test mode every email goes to the redirect list, marked
// "[TEST for <name>]", and no console line shows a redirect address.
async function sendEmails(lists: ReadonlyMap<string, Groups>, todayYmd: string): Promise<{ mode: string; sent: number; failed: number; test_to: boolean }> {
  const { mode, redirect } = await loadEmailDelivery(TAG);
  const test_to = !!redirect;
  const ids = [...lists.keys()];
  if (mode === "off" || !ids.length) return { mode, sent: 0, failed: 0, test_to };
  let users: { id: string; email: string | null }[] = [];
  try {
    users = await fetchByIds<{ id: string; email: string | null }>("hub_users", ids, (chunk, from, to) =>
      adminClient.from("hub_users").select("id, email").in("id", chunk).order("id").range(from, to));
  } catch (err) {
    console.error(`[${TAG}] staff email lookup failed:`, err instanceof Error ? err.message : err);
    return { mode, sent: 0, failed: ids.length, test_to };
  }
  const redirectTo = redirect?.to ?? null;
  const names = redirect && mode === "live" ? await loadFullNames(users.map((u) => u.id), TAG) : new Map<string, string | null>();
  let sent = 0;
  let failed = 0;
  for (const u of users) {
    if (!u.email) continue;
    if (mode === "dry_run") {
      console.log(`[${TAG}] email (dry run) to ${u.id}`);
      continue;
    }
    try {
      await sendDueTodayEmail(u.email, lists.get(u.id)!, todayYmd, redirectTo ? { to: redirectTo, fullName: names.get(u.id) ?? null } : null);
      sent++;
    } catch (err) {
      failed++;
      console.error(`[${TAG}] email to ${u.id} failed:`, sendErrorForConsole(err, redirectTo));
    }
  }
  return { mode, sent, failed, test_to };
}
