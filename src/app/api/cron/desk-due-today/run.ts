// Task 641 — the morning "due today" Desk reminder run (06:00 Manila, every day). Reads the still-open Desk tickets (due-today-data.ts: the SLA page's exclusions and
// the same per-ticket helper as the ticket card), groups them into Reply due today / Close due today / Overdue, and sends the SAME full list to everyone chosen in
// Settings › Desk reminder: in-app (type desk_due_today, no push) plus email following the escalation email mode and "Send emails to" (615). Nothing is sent when the
// list is empty. Clients, inactive staff and roles without Desk › Inbox access get nothing. It never changes a ticket. adminClient: cron service job under
// src/app/api/cron/** (documented exception). Never throws. Off, migration 260 missing, no settings row, empty list, or already sent today -> nothing sent. A staff call
// goes through the same last_run_at claim, so it never double-sends.
import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { loadPermissions } from "@/lib/permissions/load";
import { hasPermission } from "@/lib/permissions/can";
import { loadEmailDelivery, loadFullNames } from "@/lib/escalation/email-delivery";
import { sendErrorForConsole } from "@/lib/escalation/email-test";
import { fetchAll, fetchByIds } from "@/lib/scorecard/paginate";
import { sendDueTodayEmail } from "@/lib/email/desk-due-today-email";
import { loadOpenDueItems } from "@/lib/desk/due-today-data";
import { groupDue, hasContent, manilaYmd, parseSettingsRow, pickRecipients, reminderNotification, SETTINGS_COLS, skipReason, type StaffRow } from "@/lib/desk/due-today";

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
    let groups: ReturnType<typeof groupDue>;
    let recipients: { ids: string[]; skippedNoAccess: number };
    try {
      groups = groupDue(await loadOpenDueItems(now), nowIso);
      if (!hasContent(groups)) return { ok: true, sent: false, reason: "nothing due", tickets: 0 };
      recipients = await loadRecipients(settings);
    } catch (err) {
      await restore();
      return fail("load", err); // fail closed: no reminder rather than a wrong audience or list
    }
    if (!recipients.ids.length) return { ok: true, sent: false, reason: "no recipients", tickets: groups.total, skippedNoAccess: recipients.skippedNoAccess };

    // 5. Deliver. Past this point the marker stays: a retry must not send twice. One recipient's failure never stops the others.
    let inApp = 0;
    let inAppFailed = 0;
    const notice = reminderNotification(groups);
    for (const id of recipients.ids) {
      try {
        await createNotification(id, { type: "desk_due_today", ...notice }, { push: false });
        inApp++;
      } catch (err) {
        inAppFailed++;
        console.error(`[${TAG}] in-app to ${id} failed:`, err);
      }
    }
    const email = await sendEmails(recipients.ids, groups, manilaYmd(nowIso));
    return { ok: true, sent: inApp > 0, tickets: groups.total, recipients: recipients.ids.length, skippedNoAccess: recipients.skippedNoAccess, inAppFailed, email };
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

/** Admins / PMs when picked, plus the named people; inactive staff, clients and roles without desk.view_inbox (can(), through loadPermissions) are dropped. Throws on a read error (fail closed). */
async function loadRecipients(settings: ReturnType<typeof parseSettingsRow>): Promise<{ ids: string[]; skippedNoAccess: number }> {
  const roles = [...(settings.recipientRoles.includes("admins") ? ["admin", "super_admin"] : []), ...(settings.recipientRoles.includes("all_pm") ? ["pm"] : [])];
  const byRole = roles.length ? await fetchAll<StaffRow>("profiles", (from, to) => adminClient.from("profiles").select("id, role").in("role", roles as never).order("id").range(from, to)) : [];
  const named = await fetchByIds<StaffRow>("profiles", settings.recipientProfileIds, (chunk, from, to) => adminClient.from("profiles").select("id, role").in("id", chunk).order("id").range(from, to));
  const staff = [...new Map([...byRole, ...named].map((p) => [p.id, p])).values()];
  const inactive = await readInactive();
  const allowed = new Map<string, boolean>();
  for (const role of new Set(staff.map((p) => p.role).filter((r): r is string => !!r))) allowed.set(role, hasPermission(await loadPermissions(role, adminClient), "desk.view_inbox")); // no session on pg_cron: read role_permissions with the service client, so Settings changes count
  return pickRecipients(settings, staff, inactive, (role) => allowed.get(role) === true);
}

// Task 615: email follows the escalation email rule, mode and "Send emails to" (loadEmailDelivery): in test mode every email goes to the redirect list, marked
// "[TEST for <name>]", and no console line shows a redirect address.
async function sendEmails(ids: readonly string[], groups: ReturnType<typeof groupDue>, todayYmd: string): Promise<{ mode: string; sent: number; failed: number; test_to: boolean }> {
  const { mode, redirect } = await loadEmailDelivery(TAG);
  const test_to = !!redirect;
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
      await sendDueTodayEmail(u.email, groups, todayYmd, redirectTo ? { to: redirectTo, fullName: names.get(u.id) ?? null } : null);
      sent++;
    } catch (err) {
      failed++;
      console.error(`[${TAG}] email to ${u.id} failed:`, sendErrorForConsole(err, redirectTo));
    }
  }
  return { mode, sent, failed, test_to };
}
