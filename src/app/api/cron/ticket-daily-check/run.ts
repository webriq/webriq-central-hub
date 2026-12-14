// Task 625 — the Desk › Tickets daily check run. Reads `tickets` rows that are not closed, applies the plain-rule checks
// (src/lib/desk/ticket-check.ts, pure), optionally asks the AI for a suggested severity and a "what's needed" line (ticket-check-ai.ts; never
// written to a ticket), and sends each person one digest of only the tickets they may see: in-app (type ticket_daily_check) plus email following
// the escalation email mode and "Send emails to" (615). Test-data tickets are left out of the main digest and go, in-app only, to the Test Users
// among each ticket's recipients; they are never sent to the model. It never changes a ticket. adminClient: cron service job under
// src/app/api/cron/** (documented exception). Never throws. Check off, migration 245 missing, not a run day, nothing flagged, or already sent
// today -> nothing sent. A staff call goes through the same last_run_at claim, so it never double-sends.
import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { filterRecipientsForProject, loadTestScope } from "@/lib/test-data";
import { getInactiveHubUserIds } from "@/lib/users/status";
import { loadDirectory } from "@/lib/escalation/run";
import { loadEmailDelivery, loadFullNames } from "@/lib/escalation/email-delivery";
import { sendErrorForConsole } from "@/lib/escalation/email-test";
import { fetchAll, fetchByIds, MeasureUnavailable } from "@/lib/scorecard/paginate";
import { loadStatusEvents } from "@/lib/scorecard/measures/data";
import { buildItemHref, buildProjectHref } from "@/lib/projects/deep-links";
import { sendTicketCheckEmail } from "@/lib/email/ticket-check-email";
import { suggestFor } from "@/lib/desk/ticket-check-ai";
import {
  buildDigest, digestHasContent, digestNotification, flagTickets, groupByRecipient, groupTestByRecipient, parseSettingsRow, SETTINGS_COLS, skipReason, testUsersOnly,
  type Digest, type Directory, type Flagged, type Suggestion, type TicketRow,
} from "@/lib/desk/ticket-check";

export type RunResult = {
  ok: boolean;
  sent: boolean;
  reason?: string;
  flagged?: number;
  testFlagged?: number;
  recipients?: number;
  testRecipients?: number;
  inAppFailed?: number;
  ai?: { asked: number; suggested: number; failed: number; sources: Record<string, number> };
  /** on_hold age source: status_events (the last move into on_hold), or updated_at when that table or column is missing. */
  onHoldSource?: "status_events" | "updated_at";
  email?: { mode: string; sent: number; failed: number; test_to?: boolean };
};

const MISSING = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);
const isMissing = (e: { code?: string } | null | undefined) => !!e?.code && MISSING.has(e.code);
const STAFF_LIST_ROLES = new Set(["admin", "super_admin", "pm"]); // may open Desk › Tickets

export async function runTicketCheck(now: Date): Promise<RunResult> {
  try {
    // 1. The settings (migration 245). Missing table or column -> nothing is sent.
    const { data: row, error: readError } = await adminClient.from("ticket_check_settings").select(SETTINGS_COLS).maybeSingle();
    if (readError) return isMissing(readError) ? { ok: true, sent: false, reason: "migration 245 not applied" } : fail("settings read", readError);
    const settings = parseSettingsRow(row as Record<string, unknown> | null);
    if (!row) return { ok: true, sent: false, reason: "no settings row" };

    // 2. Off, not a run day, or already sent today -> nothing.
    const skip = skipReason(settings, now);
    if (skip) return { ok: true, sent: false, reason: skip };

    // 3. Claim the day (compare-and-set on the value just read): a parallel, retried or staff-triggered call gets 0 rows and sends nothing.
    const nowIso = now.toISOString();
    const lastIso = settings.lastRunAt;
    const claim = adminClient.from("ticket_check_settings").update({ last_run_at: nowIso }).eq("id", true);
    const { data: claimed, error: claimError } = await (lastIso ? claim.eq("last_run_at", lastIso) : claim.is("last_run_at", null)).select("id");
    if (claimError) return fail("claim", claimError);
    if (!claimed?.length) return { ok: true, sent: false, reason: "already claimed" };
    const restore = async () => {
      const { error } = await adminClient.from("ticket_check_settings").update({ last_run_at: lastIso }).eq("id", true).eq("last_run_at", nowIso);
      if (error) console.error("[cron/ticket-daily-check] marker restore failed:", error.message);
    };

    // 4. Load and build. Any failure before delivery puts the marker back (the next call retries) and sends nothing. Fails closed on a test-scope error.
    let main: Flagged[];
    let test: Flagged[];
    let onHoldSource: RunResult["onHoldSource"];
    let dir: Directory;
    let admins: string[];
    try {
      const loaded = await loadTickets();
      onHoldSource = loaded.onHoldSource;
      const flagged = flagTickets(loaded.tickets, settings, now);
      main = flagged.filter((f) => !f.ticket.isTest);
      test = flagged.filter((f) => f.ticket.isTest);
      if (!main.length && !test.length) return { ok: true, sent: false, reason: "nothing flagged", flagged: 0, testFlagged: 0, onHoldSource };
      const projectIds = [...new Set(flagged.map((f) => f.ticket.projectId).filter((x): x is string => !!x))];
      const d = await loadDirectory(projectIds);
      admins = await loadAdmins();
      dir = { adminIds: new Set(admins), pmIds: new Set(d.pmIds), projectPmIds: d.projectPmIds };
    } catch (err) {
      await restore();
      return fail("load", err);
    }

    // 5. Who gets what. Deactivated staff and clients get nothing.
    let mainBy: Map<string, Flagged[]>;
    let testBy: Map<string, Flagged[]>;
    let roleOf: Map<string, { role: string; isTest: boolean }>;
    try {
      const inactive = await getInactiveHubUserIds();
      mainBy = groupByRecipient(main, settings, dir);
      // F1: a test project's notice goes through filterRecipientsForProject (Test Users only). That helper catches a lookup error itself and returns [] for that
      // ticket: a PER-TICKET fail-closed drop (nobody hears about that ticket, the run goes on, the marker stays). A run-level fail-closed with a restore comes
      // only from loadTestScope / loadDirectory / loadRoles throwing. D1: it only knows projects.is_test, so testUsersOnly() below puts the Test User gate back.
      testBy = await groupTestByRecipient(test, settings, dir, (ids, projectId) => filterRecipientsForProject(ids.filter((id) => !inactive.has(id)), projectId));
      const ids = [...new Set([...mainBy.keys(), ...testBy.keys()])].filter((id) => !inactive.has(id));
      roleOf = await loadRoles(ids);
      for (const id of [...mainBy.keys()]) if (!roleOf.has(id)) mainBy.delete(id);
      testBy = testUsersOnly(testBy, roleOf); // D1: a test ticket reaches Test Users only (also drops clients and anyone roleOf doesn't know)
    } catch (err) {
      await restore();
      return fail("recipients", err); // fail closed: no digest rather than a wrong audience
    }
    if (!mainBy.size && !testBy.size) return { ok: true, sent: false, reason: "no recipients", flagged: main.length, testFlagged: test.length, onHoldSource };

    // 6. The AI step (main tickets only; never a test ticket). Past this point the marker stays: a retry must not send twice.
    let suggestions = new Map<string, Suggestion>();
    let ai: RunResult["ai"];
    if (settings.aiSuggestions && mainBy.size) {
      try {
        const r = await suggestFor(main);
        suggestions = r.suggestions;
        ai = { asked: r.asked, suggested: r.suggestions.size, failed: r.failed, sources: r.sources };
      } catch (err) {
        console.error("[cron/ticket-daily-check] AI step failed; digest goes without suggestions:", err instanceof Error ? err.message : err);
      }
    }
    const allIds = new Set<string>();
    for (const list of [...mainBy.values(), ...testBy.values()]) for (const f of list) for (const a of f.ticket.assignees) allIds.add(a);
    const names = await loadFullNames([...allIds], "cron/ticket-daily-check");
    const nameMap = new Map([...names].map(([id, n]) => [id, n ?? "Someone"]));

    // 7. Deliver. One recipient's failure never stops the others.
    let inApp = 0;
    let inAppFailed = 0;
    const notify = async (id: string, digest: Digest, title?: string) => {
      try {
        await createNotification(id, { type: "ticket_daily_check", ...digestNotification(digest, STAFF_LIST_ROLES.has(roleOf.get(id)?.role ?? ""), title) }, { push: false });
        inApp++;
      } catch (err) {
        inAppFailed++;
        console.error(`[cron/ticket-daily-check] in-app to ${id} failed:`, err);
      }
    };
    const digests = new Map<string, Digest>();
    for (const [id, list] of mainBy) {
      const digest = buildDigest(list, { names: nameMap, suggestions });
      if (!digestHasContent(digest)) continue;
      digests.set(id, digest);
      await notify(id, digest);
    }
    for (const [id, list] of testBy) {
      const digest = buildDigest(list, { names: nameMap, isTest: true });
      if (digestHasContent(digest)) await notify(id, digest, "Tickets daily check (test data)");
    }
    const email = await sendEmails(digests, roleOf);
    return {
      ok: true, sent: inApp > 0, flagged: main.length, testFlagged: test.length, recipients: mainBy.size, testRecipients: testBy.size, inAppFailed, ai, onHoldSource, email,
    };
  } catch (err) {
    return fail("run", err);
  }
}

function fail(step: string, err: unknown): RunResult {
  const message = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err);
  console.error(`[cron/ticket-daily-check] ${step} failed; nothing sent:`, message);
  return { ok: false, sent: false, reason: `${step} failed` };
}

type TicketDb = {
  id: string; display_id: string | null; title: string; description: string | null; project_id: string | null; status: string; severity: string | null;
  assignees: string[] | null; assignee_id: string | null; due_date: string | null; due_time: string | null; created_at: string; updated_at: string; source_inbox_id: string | null;
};
type ProjectDb = { id: string; name: string; project_id: string | null; status: string | null; customer_id: string | null; external_project_id: string | null };

/** Every ticket that is not closed (open, on hold, escalated, in progress, ready for QA, and any future status), paged. Drops tickets of deleted projects; marks tickets of test projects (or test customers' projects) isTest.
 *  A ticket whose project can't be found is dropped (can't tell whether it is test data). No project: kept, not test. Throws on any read error. */
async function loadTickets(): Promise<{ tickets: TicketRow[]; onHoldSource: "status_events" | "updated_at" }> {
  const scope = await loadTestScope(); // fails closed (throws)
  const testProjects = new Set(scope.projectIds);
  const testCustomers = new Set(scope.customerIds);
  const projects = new Map<string, ProjectDb>();
  for (const p of await fetchAll<ProjectDb>("projects", (from, to) =>
    adminClient.from("projects").select("id, name, project_id, status, customer_id, external_project_id").order("id").range(from, to))) projects.set(p.id, p);

  const rows = await fetchAll<TicketDb>("tickets", (from, to) =>
    adminClient.from("tickets")
      .select("id, display_id, title, description, project_id, status, severity, assignees, assignee_id, due_date, due_time, created_at, updated_at, source_inbox_id")
      .not("status", "is", null).neq("status", "closed").order("id").range(from, to));

  // The last move into on_hold. Production has status_events (migration 217, applied); only a missing table or column falls back to updated_at.
  let onHoldSource: "status_events" | "updated_at" = "status_events";
  const heldSince = new Map<string, string>();
  const heldIds = rows.filter((r) => r.status === "on_hold").map((r) => r.id);
  if (heldIds.length) {
    try {
      for (const [id, events] of await loadStatusEvents("ticket", heldIds)) {
        const last = [...events].reverse().find((e) => e.to_status === "on_hold");
        if (last) heldSince.set(id, last.at);
      }
    } catch (err) {
      if (!(err instanceof MeasureUnavailable)) throw err;
      onHoldSource = "updated_at";
    }
  }

  const tickets: TicketRow[] = [];
  for (const r of rows) {
    const p = r.project_id ? projects.get(r.project_id) : null;
    if (r.project_id && !p) continue;
    if (p?.status === "deleted") continue;
    const isTest = !!r.project_id && (testProjects.has(r.project_id) || (!!p?.customer_id && testCustomers.has(p.customer_id)));
    const assignees = r.assignees?.length ? r.assignees : r.assignee_id ? [r.assignee_id] : [];
    tickets.push({
      id: r.id, displayId: r.display_id, title: r.title, projectId: r.project_id, projectName: p?.name ?? null, severity: r.severity, status: r.status,
      assignees, dueDate: r.due_date, dueTime: r.due_time, createdAt: r.created_at, updatedAt: r.updated_at, onHoldSince: heldSince.get(r.id) ?? null,
      href: p ? buildItemHref(buildProjectHref({ projectDisplayId: p.project_id, isLegacy: p.external_project_id != null }), "ticket", r.display_id) : null,
      description: r.description, sourceInboxId: r.source_inbox_id, isTest,
    });
  }
  return { tickets, onHoldSource };
}

async function loadAdmins(): Promise<string[]> {
  const rows = await fetchAll<{ id: string }>("profiles", (from, to) => adminClient.from("profiles").select("id").in("role", ["admin", "super_admin"]).order("id").range(from, to));
  return rows.map((r) => r.id);
}

/** role + is_test_user of each recipient; clients are left out. Throws on error (fail closed). */
async function loadRoles(ids: readonly string[]): Promise<Map<string, { role: string; isTest: boolean }>> {
  const out = new Map<string, { role: string; isTest: boolean }>();
  const rows = await fetchByIds<{ id: string; role: string; is_test_user: boolean | null }>("profiles", ids, (chunk, from, to) =>
    adminClient.from("profiles").select("id, role, is_test_user").in("id", chunk).order("id").range(from, to));
  for (const r of rows) if (r.role !== "client") out.set(r.id, { role: r.role, isTest: r.is_test_user === true });
  return out;
}

// Task 615: email follows the escalation email rule, mode and "Send emails to" (loadEmailDelivery): in test mode every email goes to the redirect
// list, marked "[TEST for <name>]", and no console line shows a redirect address. Test-data digests are in-app only.
async function sendEmails(digests: ReadonlyMap<string, Digest>, roleOf: ReadonlyMap<string, { role: string }>): Promise<{ mode: string; sent: number; failed: number; test_to: boolean }> {
  const { mode, redirect } = await loadEmailDelivery("cron/ticket-daily-check");
  const test_to = !!redirect;
  if (mode === "off" || !digests.size) return { mode, sent: 0, failed: 0, test_to };
  const ids = [...digests.keys()];
  let users: { id: string; email: string | null }[] = [];
  try {
    users = await fetchByIds<{ id: string; email: string | null }>("hub_users", ids, (chunk, from, to) =>
      adminClient.from("hub_users").select("id, email").in("id", chunk).order("id").range(from, to));
  } catch (err) {
    console.error("[cron/ticket-daily-check] staff email lookup failed:", err instanceof Error ? err.message : err);
    return { mode, sent: 0, failed: ids.length, test_to };
  }
  const redirectTo = redirect?.to ?? null;
  const names = redirect && mode === "live" ? await loadFullNames(users.map((u) => u.id), "cron/ticket-daily-check") : new Map<string, string | null>();
  let sent = 0;
  let failed = 0;
  for (const u of users) {
    if (!u.email) continue;
    if (mode === "dry_run") {
      console.log(`[cron/ticket-daily-check] email (dry run) to ${u.id}`);
      continue;
    }
    try {
      await sendTicketCheckEmail(u.email, digests.get(u.id)!, STAFF_LIST_ROLES.has(roleOf.get(u.id)?.role ?? ""), redirectTo ? { to: redirectTo, fullName: names.get(u.id) ?? null } : null);
      sent++;
    } catch (err) {
      failed++;
      console.error(`[cron/ticket-daily-check] email to ${u.id} failed:`, sendErrorForConsole(err, redirectTo));
    }
  }
  return { mode, sent, failed, test_to };
}
