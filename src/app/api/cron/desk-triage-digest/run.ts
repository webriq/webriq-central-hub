// Task 603 — the AI triage daily review digest run. Reads 596's inbox_triage rows (and their inbox fields) since the last digest, builds the
// digest (src/lib/desk/triage-digest.ts, pure) and sends it to the people chosen in Settings › Desk triage (task 646; default admins and PMs): in-app (type desk_triage_digest) plus email following
// escalation_settings.email_mode. Test-customer tickets are left out of everyone's digest and go, in-app only, to the Test Users among the
// recipients. Task 649: whole-group roles and named people get the full digest; Assignees, Assigned PMs and Project owner PM get a digest of only their own tickets. No AI calls, no tagging. adminClient: cron service job under src/app/api/cron/** (documented exception).
// Never throws. Triage off, migration 235/238 missing, nothing triaged, or already sent today → nothing sent.
import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { loadTestScope } from "@/lib/test-data";
import { loadPermissions } from "@/lib/permissions/load";
import { hasPermission } from "@/lib/permissions/can";
import { fetchByIds } from "@/lib/scorecard/paginate";
import { filterDeskRecipients, type StaffRow } from "@/lib/desk/due-today";
import { isTicketScoped, normalizeRoles } from "@/lib/desk/recipients";
import { loadDeskDirectory } from "@/lib/desk/recipients-server";
import { loadThreadStaff, loadTicketPmFallback } from "@/lib/escalation/run";
import { DEFAULT_DIGEST_RECIPIENTS, DIGEST_COLS, digestLists, isDigestColumnMissing, parseDigestRow, type DigestRecipients } from "@/lib/desk/digest-recipients";
import {
  clampMissing, isTriageMissing, NEEDS_INFO_COLS, parseMode, parseMood, parseThreshold, senderDomainOf, SEVERITIES, TRIAGE_REASONS, withNeedsInfoFallback,
  type Severity, type TriageReason,
} from "@/lib/desk/triage";
import { isKindColumnMissing, parseKind } from "@/lib/desk/ticket-kind";
import { buildDigest, digestDue, digestHasContent, digestNotification, digestPeriodStart, type Digest, type DigestItem } from "@/lib/desk/triage-digest";
import { sendTriageDigestEmail } from "@/lib/email/triage-digest-email";
import { loadEmailDelivery, loadFullNames } from "@/lib/escalation/email-delivery";
import { sendErrorForConsole } from "@/lib/escalation/email-test";

export type DigestResult = {
  ok: boolean;
  sent: boolean;
  reason?: string;
  period?: { start: string; end: string };
  triaged?: number;
  testTriaged?: number;
  recipients?: number;
  testRecipients?: number;
  inAppFailed?: number;
  /** test_to (task 615): the emails went to the Settings "Send emails to" list or the env override, not to the real people. */
  email?: { mode: string; sent: number; failed: number; test_to?: boolean };
};

const PAGE = 1000;
const CHUNK = 100; // ids per .in() (URL length), as the inbox page sends

export async function runTriageDigest(now: Date): Promise<DigestResult> {
  try {
    // 1. The triage switch (235). Off → nothing.
    const { data: settings, error: settingsError } = await adminClient.from("desk_triage_settings").select("mode, nonticket_threshold").maybeSingle();
    if (settingsError) return isTriageMissing(settingsError) ? { ok: true, sent: false, reason: "migration 235 not applied" } : fail("settings read", settingsError);
    if (parseMode(settings?.mode) === "off") return { ok: true, sent: false, reason: "triage off" };
    const threshold = parseThreshold(settings?.nonticket_threshold);

    // 2. The once-a-day marker (238), read on its own so a missing column never touches the email poll's settings read.
    const { data: marker, error: markerError } = await adminClient.from("desk_triage_settings").select("last_digest_at").maybeSingle();
    if (markerError) return isTriageMissing(markerError) ? { ok: true, sent: false, reason: "migration 238 not applied" } : fail("marker read", markerError);
    const lastIso = (marker as { last_digest_at?: string | null } | null)?.last_digest_at ?? null;
    const last = lastIso ? new Date(lastIso) : null;
    if (!digestDue(last, now)) return { ok: true, sent: false, reason: "already sent today" };

    // 3. Claim the run (compare-and-set on the value just read): a parallel or retried call gets 0 rows and sends nothing.
    const nowIso = now.toISOString();
    const claim = adminClient.from("desk_triage_settings").update({ last_digest_at: nowIso }).eq("id", true);
    const { data: claimed, error: claimError } = await (lastIso ? claim.eq("last_digest_at", lastIso) : claim.is("last_digest_at", null)).select("id");
    if (claimError) return fail("claim", claimError);
    if (!claimed?.length) return { ok: true, sent: false, reason: "already claimed" };
    const restore = async () => {
      const { error } = await adminClient.from("desk_triage_settings").update({ last_digest_at: lastIso }).eq("id", true).eq("last_digest_at", nowIso);
      if (error) console.error("[cron/desk-triage-digest] marker restore failed:", error.message);
    };

    // 4. Load and build. Any failure before delivery puts the marker back (the next call retries) and sends nothing.
    const start = digestPeriodStart(last, now);
    const period = { start: start.toISOString(), end: nowIso };
    let main: Digest;
    let test: Digest;
    let people: Map<string, { main: Digest; test: Digest | null }>;
    try {
      const scope = await loadTestScope(); // fails closed (throws): never count test rows by accident
      const items = await loadItems(start.toISOString(), new Set(scope.customerIds));
      main = buildDigest(items.filter((i) => !i.isTest), { start, end: now, threshold });
      test = buildDigest(items.filter((i) => i.isTest), { start, end: now, threshold });
      if (!digestHasContent(main) && !digestHasContent(test)) return { ok: true, sent: false, reason: "nothing triaged", period, triaged: 0, testTriaged: 0 };
      const lists = await loadAudience(await loadDigestRecipients(), items);
      const testUsers = new Set(digestHasContent(test) ? await testUsersAmong([...lists.keys()]) : []);
      people = new Map();
      for (const [id, list] of lists) {
        const own = { start, end: now, threshold };
        const m = buildDigest(list.filter((i) => !i.isTest), own);
        const t = testUsers.has(id) ? buildDigest(list.filter((i) => i.isTest), own) : null;
        people.set(id, { main: m, test: t && digestHasContent(t) ? t : null });
      }
    } catch (err) {
      await restore();
      return fail("load", err);
    }

    // 5. Deliver. Past this point the marker stays (a retry must not send twice); one recipient's failure never stops the others.
    let inApp = 0;
    let inAppFailed = 0;
    const notify = async (id: string, n: ReturnType<typeof digestNotification>) => {
      try {
        await createNotification(id, { type: "desk_triage_digest", ...n }, { push: false });
        inApp++;
      } catch (err) {
        inAppFailed++;
        console.error(`[cron/desk-triage-digest] in-app to ${id} failed:`, err);
      }
    };
    const mine = new Map<string, Digest>();
    let testRecipients = 0;
    for (const [id, p] of people) {
      if (digestHasContent(p.main)) { mine.set(id, p.main); await notify(id, digestNotification(p.main)); }
      if (p.test) { testRecipients++; await notify(id, digestNotification(p.test, "AI triage digest (test data)")); }
    }
    const email = digestHasContent(main) ? await sendEmails(mine) : { mode: "skipped", sent: 0, failed: 0 };
    return { ok: true, sent: inApp > 0, period, triaged: main.triaged, testTriaged: test.triaged, recipients: people.size, testRecipients, inAppFailed, email };
  } catch (err) {
    return fail("run", err);
  }
}

function fail(step: string, err: unknown): DigestResult {
  const message = err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err);
  console.error(`[cron/desk-triage-digest] ${step} failed; nothing sent:`, message);
  return { ok: false, sent: false, reason: `${step} failed` };
}

type TriageRow = {
  inbox_id: string; ticket: string; reason: string | null; severity: string | null; mood: string; mood_current: string | null; confidence: number;
  mode: string; applied: boolean; classified_at: string; alerted_at: string | null; mood_override_at: string | null;
  needs_info?: boolean | null; needs_info_missing?: unknown;
};
type InboxRow = {
  id: string; ticket_number: number | null; subject: string | null; requester_email: string | null; customer_id: string | null; channel?: string | null;
  not_a_ticket_kind?: string | null; not_a_ticket_source?: string | null; not_a_ticket_at?: string | null;
};
const TRIAGE_COLS = "inbox_id, ticket, reason, severity, mood, mood_current, confidence, mode, applied, classified_at, alerted_at, mood_override_at";
// Task 618: migration 244's columns when they exist (withNeedsInfoFallback retries without them), so the digest never fails before 244.
const triageCols = (withNeedsInfo: boolean) => (withNeedsInfo ? `${TRIAGE_COLS}, ${NEEDS_INFO_COLS}` : TRIAGE_COLS);

const chunks = <T,>(xs: readonly T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, k) => xs.slice(k * n, k * n + n));

/** Triage rows classified, mood-corrected or alerted since `since`, plus triaged tickets staff tagged by hand since then; with inbox fields. */
async function loadItems(since: string, testCustomers: ReadonlySet<string>): Promise<DigestItem[]> {
  const triage = new Map<string, TriageRow>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await withNeedsInfoFallback((withNeedsInfo) => adminClient.from("inbox_triage").select(triageCols(withNeedsInfo))
      .or(`classified_at.gte.${since},mood_override_at.gte.${since},alerted_at.gte.${since}`)
      .order("inbox_id").range(from, from + PAGE - 1));
    if (error) throw error;
    for (const r of (data ?? []) as unknown as TriageRow[]) triage.set(r.inbox_id, r);
    if ((data ?? []).length < PAGE) break;
  }

  // Manual 594 tags set in the period on older triaged tickets (corrections). Before 233: no tags, nothing to add.
  const tagged: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await adminClient.from("inbox").select("id").eq("not_a_ticket_source", "manual").gte("not_a_ticket_at", since).order("id").range(from, from + PAGE - 1);
    if (error) { if (isKindColumnMissing(error)) break; throw error; }
    for (const r of data ?? []) if (!triage.has(r.id)) tagged.push(r.id);
    if ((data ?? []).length < PAGE) break;
  }
  for (const ids of chunks(tagged, CHUNK)) {
    const { data, error } = await withNeedsInfoFallback((withNeedsInfo) => adminClient.from("inbox_triage").select(triageCols(withNeedsInfo)).in("inbox_id", ids));
    if (error) throw error;
    for (const r of (data ?? []) as unknown as TriageRow[]) triage.set(r.inbox_id, r);
  }

  const inbox = new Map<string, InboxRow>();
  let withKind = true;
  for (const ids of chunks([...triage.keys()], CHUNK)) {
    const cols = `id, ticket_number, subject, requester_email, customer_id, channel${withKind ? ", not_a_ticket_kind, not_a_ticket_source, not_a_ticket_at" : ""}`;
    let res: { data: unknown; error: { code?: string; message: string } | null } = await adminClient.from("inbox").select(cols).in("id", ids);
    if (res.error && withKind && isKindColumnMissing(res.error)) {
      withKind = false;
      res = await adminClient.from("inbox").select("id, ticket_number, subject, requester_email, customer_id, channel").in("id", ids);
    }
    if (res.error) throw res.error;
    for (const r of (res.data ?? []) as InboxRow[]) inbox.set(r.id, r);
  }

  const items: DigestItem[] = [];
  for (const t of triage.values()) {
    const i = inbox.get(t.inbox_id);
    const mood = parseMood(t.mood);
    if (!i || !mood || (t.ticket !== "TICKET" && t.ticket !== "NON_TICKET")) continue;
    const src = i.not_a_ticket_source;
    items.push({
      inboxId: t.inbox_id,
      ticketNumber: i.ticket_number,
      subject: i.subject ?? "(no subject)",
      senderDomain: senderDomainOf(i.requester_email),
      channel: i.channel ?? null,
      // A ticket with no customer (most spam and newsletters) is never test data.
      isTest: !!i.customer_id && testCustomers.has(i.customer_id),
      ticket: t.ticket,
      reason: (TRIAGE_REASONS as readonly string[]).includes(t.reason ?? "") ? (t.reason as TriageReason) : null,
      severity: (SEVERITIES as readonly string[]).includes(t.severity ?? "") ? (t.severity as Severity) : null,
      mood,
      moodCurrent: parseMood(t.mood_current) ?? null,
      confidence: t.confidence,
      mode: t.mode === "live" ? "live" : "dry_run",
      applied: t.applied,
      classifiedAt: t.classified_at,
      alertedAt: t.alerted_at,
      moodOverrideAt: t.mood_override_at,
      kind: parseKind(i.not_a_ticket_kind ?? null) ?? null,
      kindSource: src === "manual" || src === "ai" ? src : null,
      kindAt: i.not_a_ticket_at ?? null,
      needsInfo: t.ticket === "TICKET" && t.needs_info === true ? { missing: clampMissing(t.needs_info_missing) } : null,
      customerId: i.customer_id,
    });
  }
  return items;
}

/** The chosen audience (migration 262). NULL = never chosen = admins + all PMs. A missing column (262 not applied) also gives the default, so deploying first changes nothing; any other read error throws (fail closed). */
async function loadDigestRecipients(): Promise<DigestRecipients> {
  const { data, error } = await adminClient.from("desk_triage_settings").select(DIGEST_COLS as "id").maybeSingle();
  if (error) {
    if (isDigestColumnMissing(error)) return DEFAULT_DIGEST_RECIPIENTS;
    throw error;
  }
  return parseDigestRow(data as unknown as Parameters<typeof parseDigestRow>[0]);
}

/** Inactive staff, read here so a failed read is a load failure (the shared helper answers "nobody" on error, which would reach deactivated people). */
async function readInactive(): Promise<Set<string>> {
  const { data, error } = await adminClient.from("hub_users").select("id").eq("status", "inactive");
  if (error) throw new Error(`inactive lookup failed: ${error.message}`);
  return new Set((data ?? []).map((r: { id: string }) => r.id));
}

/**
 * Task 649: who gets which digest. The chosen roles and named people are resolved per item (digestLists: whole-group roles and named people get every item; the
 * ticket-scoped roles get the items that are theirs; the directory, the PM fallback setting and the thread authors are read only when a chosen role needs them), then
 * clients, deactivated staff and roles without desk.view_inbox (can(), through loadPermissions) are dropped. Nobody chosen → nobody (no fallback). Throws on a read error
 * (fail closed). With only All admins / All PMs / named people this is the same audience, and the same full digest, as before 649.
 */
async function loadAudience(chosen: DigestRecipients, items: readonly DigestItem[]): Promise<Map<string, DigestItem[]>> {
  const roles = normalizeRoles(chosen.roles);
  const scoped = roles.filter(isTicketScoped);
  let list = [...items];
  if (roles.includes("assignees")) {
    const threads = await loadThreadStaff(items.map((i) => i.inboxId));
    list = items.map((i) => ({ ...i, assignees: threads.get(i.inboxId) ?? [] }));
  }
  const customerIds = roles.includes("assigned_pm") || roles.includes("project_owner_pm") ? [...new Set(items.map((i) => i.customerId).filter((c): c is string => !!c))] : [];
  const dir = await loadDeskDirectory([], customerIds);
  const fallback = roles.includes("assigned_pm") && scoped.length ? await loadTicketPmFallback() : { mode: "all_pm" as const, profileIds: [] };
  const lists = digestLists(list, roles, chosen.profileIds, dir, fallback);
  const ids = [...lists.keys()];
  const staff = await fetchByIds<StaffRow>("profiles", ids, (chunk, from, to) => adminClient.from("profiles").select("id, role").in("id", chunk).order("id").range(from, to));
  const inactive = await readInactive();
  const allowed = new Map<string, boolean>();
  for (const role of new Set(staff.map((p) => p.role).filter((r): r is string => !!r))) allowed.set(role, hasPermission(await loadPermissions(role, adminClient), "desk.view_inbox")); // no session on pg_cron: read role_permissions with the service client
  const keep = new Set(filterDeskRecipients(ids, staff, inactive, (role) => allowed.get(role) === true).ids);
  return new Map([...lists].filter(([id]) => keep.has(id)));
}

/** The people the chosen audience reaches (task 646's contract, kept for its check): with no items, whole-group roles and named people only. */
export async function loadRecipients(): Promise<string[]> {
  return [...(await loadAudience(await loadDigestRecipients(), [])).keys()];
}

async function testUsersAmong(ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { data, error } = await adminClient.from("profiles").select("id").eq("is_test_user", true).in("id", ids as string[]);
  if (error) throw error; // fail closed: no test digest rather than a wrong audience
  return (data ?? []).map((r) => r.id);
}

// Task 615: email follows the escalation email rule, mode and "Send emails to" (loadEmailDelivery): in test mode every email goes to the
// redirect list, marked "[TEST for <name>]", and no console line shows a redirect address.
async function sendEmails(digests: ReadonlyMap<string, Digest>): Promise<{ mode: string; sent: number; failed: number; test_to: boolean }> {
  const { mode, redirect } = await loadEmailDelivery("cron/desk-triage-digest");
  const test_to = !!redirect;
  if (mode === "off") return { mode, sent: 0, failed: 0, test_to };
  const recipients = [...digests.keys()];
  if (!recipients.length) return { mode, sent: 0, failed: 0, test_to };
  const { data: users, error } = await adminClient.from("hub_users").select("id, email").in("id", recipients);
  if (error) {
    console.error("[cron/desk-triage-digest] staff email lookup failed:", error.message);
    return { mode, sent: 0, failed: recipients.length, test_to };
  }
  const redirectTo = redirect?.to ?? null;
  const names = redirect && mode === "live" ? await loadFullNames((users ?? []).map((u) => u.id), "cron/desk-triage-digest") : new Map<string, string | null>();
  let sent = 0;
  let failed = 0;
  for (const u of users ?? []) {
    if (!u.email) continue;
    if (mode === "dry_run") {
      console.log(`[cron/desk-triage-digest] email (dry run) to ${u.id}`);
      continue;
    }
    try {
      await sendTriageDigestEmail(u.email, digests.get(u.id)!, redirectTo ? { to: redirectTo, fullName: names.get(u.id) ?? null } : null);
      sent++;
    } catch (err) {
      failed++;
      console.error(`[cron/desk-triage-digest] email to ${u.id} failed:`, sendErrorForConsole(err, redirectTo));
    }
  }
  return { mode, sent, failed, test_to };
}
