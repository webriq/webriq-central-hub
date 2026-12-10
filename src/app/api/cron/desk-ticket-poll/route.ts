// StackShift Support Center live ticket poll (task 388) — StackShift's own app
// (webriq-pagebuilder/app) creates tickets directly in Zoho Desk via its own API
// integration, tagging every ticket with cf.cf_stack_shift_site. Until now Central Hub only
// ever captured these via a one-time/manual import (src/lib/migrate/desk-tickets-import.ts).
// This cron pulls them live, mirroring src/app/api/cron/email-poll/route.ts's shape for the
// Zoho Mail channel — but reading Zoho Desk's /tickets/search instead of Zoho Mail, and using
// the SAME Zoho Desk org/credentials Central Hub already has (ZOHO_DESK_ORG_ID) since
// StackShift's Desk org is confirmed to be the same one ("webriqgoesmad").
//
// One-way only: this reads Desk, it never writes back to it. No two-way sync in this task.
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { pickDuplicateOf } from "@/lib/stackshift-support/inbound-logic";
// Task 450 — Desk step-down. DORMANT unless STACKSHIFT_DESK_RECONCILE_ENABLED=true AND the ticket's site has a
// non-revoked parity sign-off; otherwise every ticket takes the unchanged ingest path below.
import { loadReconcileContext, recordMiss, type ReconcileContext } from "@/lib/stackshift-support/reconcile";
import { isRetired, reconcileDecision } from "@/lib/stackshift-support/stepdown-logic";
import { normSite } from "@/lib/stackshift-support/parity-logic";
import { escapeLike } from "@/lib/stackshift-support/like";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { getZohoAccessToken } from "@/lib/zoho";
import { fetchDeskPage } from "@/lib/zoho/desk";
import { mapPriority, mapTicketStatus } from "@/lib/migrate/zoho-import";
import { CF_TARGETS, resolveCfField } from "@/lib/migrate/desk-cf";
// Task 390 — sync logic shared with the backfill-stackshift-messages admin route; do not
// reimplement it here, see src/lib/desk/stackshift-message-sync.ts's header comment for why.
import { syncTicketMessages } from "@/lib/desk/stackshift-message-sync";
// Task 441 — overlap window, incremental cursor and time budget (pure helpers).
import { POLL_OVERLAP_MS, selectCandidates, selectUncheckedByCreated, advanceCursor, budgetExhausted } from "@/lib/desk/poll-cursor";
import { subjectsMatch } from "@/lib/email/subject";
import { restoreDeletedThread } from "@/lib/desk/inbox-deleted";
// Task 606 — AI triage (596) of a NEW StackShift ticket, after the upsert and its opening message. Never blocks or fails the ingest.
import { createTriageBudget, lazyTriageSettings, storedTriageDeps, triageAppliedFor, type TriageBudget, type TriageSettings } from "@/lib/desk/triage-server";
import { keepsAiPriority, pollTriageSkip, triageStoredTicket } from "@/lib/desk/triage-stackshift";
// Task 610 — Desk's daily-credit 429: stop the run with cursors unchanged, tell admins once per episode.
import { loadOrStop, rateLimitAlertDue, walkCandidates } from "@/lib/desk/poll-run";
import { isZohoRateLimited, manilaClock, ZOHO_MAX_INLINE_RETRY_AFTER_S, type ZohoRateLimit } from "@/lib/zoho/rate-limit";
import { notifyAdmins } from "@/lib/stackshift-support/alerts";

// Without this the platform default applies and a long run dies before the cursor moves.
export const maxDuration = 300;
// Stop starting new tickets well before maxDuration so the run exits cleanly.
const RUN_BUDGET_MS = 240_000;

// Reuses the email-poll cursor table (migration 122) with a second row — the column is just a
// free-text cursor value, not literally email-specific in structure, and `id` is a free-text
// primary key so no schema change is needed. `last_received_time` here holds a Desk ticket's
// modifiedTime (epoch ms, as text) instead of a Zoho Mail message's receivedTime.
const CURSOR_ID = "stackshift-desk";
const SEARCH_LABEL = "stackshift-desk-poll";
// Task 441 — created-pass: its own cursor row (created on first advance; a missing row seeds a
// bounded 7-day lookback), and a cap on per-run Get Ticket calls to stay inside Desk's rate limits.
const CREATED_CURSOR_ID = "stackshift-desk-created";
const CREATED_SEED_LOOKBACK_MS = 7 * 86_400_000;
const MAX_CREATED_CHECKS = 60;
const MAX_PAGES = 20; // 100/page — bounds a runaway loop if Desk's sort order is unreliable
// Task 610 — holds the `until` of the last "Desk API limit reached" alert, so one limit episode alerts once.
const RATE_LIMIT_ALERT_ID = "stackshift-desk-rate-limit";

// Task 606 — one per poll run (or per admin import): settings read only when a new ticket needs them, one 60 s triage budget for the run.
type TriageRun = { settings: () => Promise<TriageSettings>; budget: TriageBudget };
const newTriageRun = (): TriageRun => ({ settings: lazyTriageSettings(), budget: createTriageBudget() });

type DeskTicketSearchRow = {
  id?: string | number;
  ticketNumber?: string;
  subject?: string;
  status?: string;
  statusType?: string;
  priority?: string;
  channel?: string;
  departmentId?: string | number | null;
  email?: string | null;
  webUrl?: string | null;
  cf?: Record<string, unknown> | null;
  customFields?: unknown;
  modifiedTime?: string | null;
  createdTime?: string | null;
  dueDate?: string | null;
  closedTime?: string | null;
  customerResponseTime?: string | null;
};

export async function POST(req: NextRequest) {
  // pg_cron secret, or a signed-in STAFF user — a client-role session must not be able to burn Zoho Desk API
  // quota by triggering polls (task 450 review; the pre-existing check accepted any session).
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const isCronCall = auth.isCron;

  const token = await getZohoAccessToken();
  if (!token) {
    console.error("[cron/desk-ticket-poll] Zoho OAuth is not configured — rejecting");
    return NextResponse.json({ error: "Zoho OAuth is not configured" }, { status: 500 });
  }

  // Task 450 — explicit, admin-only import of ONE reconcile miss (Desk -> StackShift step-down page). The only way
  // a miss ever becomes a Hub row; the regular poll never imports it. Cron calls cannot reach this branch.
  const body = (await req.json().catch(() => ({}))) as { importDeskTicketId?: unknown };
  if (typeof body.importDeskTicketId === "string") {
    return importMiss(body.importDeskTicketId, token, isCronCall);
  }

  const reconcile = await loadReconcileContext();
  const triageRun = newTriageRun();

  const { data: cursorRow } = await adminClient
    .from("email_poll_cursor")
    .select("last_received_time")
    .eq("id", CURSOR_ID)
    .maybeSingle();

  // Unseeded cursor (row missing entirely — shouldn't happen once migration 148 lands, but
  // guards a pre-migration run) starts from "now" rather than null, so a first run never
  // re-ingests every historical StackShift ticket desk-tickets-import.ts already captured —
  // same caveat migration 122 documents for the email cursor's null-start backfill behavior.
  const cursorMs = cursorRow?.last_received_time ? Number(cursorRow.last_received_time) : Date.now();

  const startedAt = Date.now();
  let scanned: DeskTicketSearchRow[];
  try {
    // Scan from cursor − overlap so late-indexed tickets are not stranded (task 441).
    scanned = await fetchTicketsSinceCursor(token, cursorMs - POLL_OVERLAP_MS);
  } catch (e) {
    if (isZohoRateLimited(e)) {
      const rateLimited = { retryAfterSeconds: e.retryAfterSeconds, until: e.until };
      await reportRateLimit(rateLimited, "search");
      const summary = { rateLimited, cursorBefore: cursorMs, cursorAfter: cursorMs, ms: Date.now() - startedAt };
      console.log("[cron/desk-ticket-poll] run", JSON.stringify(summary));
      return NextResponse.json(summary);
    }
    console.error("[cron/desk-ticket-poll] failed to search Desk tickets", e);
    return NextResponse.json({ error: "Failed to search Desk tickets" }, { status: 502 });
  }

  const modifiedOf = (t: DeskTicketSearchRow) => Date.parse(String(t.modifiedTime ?? t.createdTime ?? ""));
  const byId = new Map(scanned.map((t) => [String(t.id), t]));

  // Overlap-zone rows are only worth processing if the Hub has never ingested them.
  const overlapIds = scanned.filter((t) => modifiedOf(t) <= cursorMs).map((t) => String(t.id));
  const knownIds = new Set<string>();
  for (let i = 0; i < overlapIds.length; i += 200) {
    const { data } = await adminClient
      .from("inbox")
      .select("external_id")
      .in("external_id", overlapIds.slice(i, i + 200));
    for (const r of data ?? []) if (r.external_id) knownIds.add(String(r.external_id));
  }

  const candidates = selectCandidates(
    scanned.map((t) => ({ id: String(t.id), modifiedMs: modifiedOf(t) })),
    cursorMs,
    knownIds
  );

  let cursor = cursorMs;
  // Oldest-first, so advancing per ticket is safe: anything not yet handled stays above the
  // cursor. A failed ticket is skipped (its upsert is idempotent and the overlap window
  // re-offers it while it is still unknown to the Hub), not retried forever. A Zoho rate limit
  // (task 610) is not a failed ticket: the walk stops before advancing past it.
  const walk = await walkCandidates(candidates.filter((c) => byId.has(c.id)), {
    shouldStop: () => budgetExhausted(startedAt, Date.now(), RUN_BUDGET_MS),
    process: async (c) => {
      const ticket = byId.get(c.id)!;
      await processTicket(ticket, token, reconcile, triageRun);
      return "done";
    },
    onError: (c, e) => console.error(`[cron/desk-ticket-poll] failed to process ticket ${c.id}`, e),
    advance: async (c) => {
      const next = advanceCursor(cursor, c.modifiedMs);
      if (next > cursor) {
        cursor = next;
        await adminClient
          .from("email_poll_cursor")
          .upsert(
            { id: CURSOR_ID, last_received_time: String(cursor), updated_at: new Date().toISOString() },
            { onConflict: "id" }
          );
      }
    },
  });
  let rateLimited: ZohoRateLimit | null = walk.rateLimited;
  let rateLimitedIn = rateLimited ? "search" : "";

  // Task 610 — once Desk says the allowance is used up, make no further Desk calls this run.
  let createdPass: Awaited<ReturnType<typeof runCreatedPass>> | { error: string } | { skipped: string };
  if (rateLimited) {
    createdPass = { skipped: "rate limited" };
  } else {
    try {
      createdPass = await runCreatedPass(token, startedAt, reconcile, triageRun);
      if (createdPass.rateLimited) {
        rateLimited = createdPass.rateLimited;
        rateLimitedIn = "created";
      }
    } catch (e) {
      if (isZohoRateLimited(e)) {
        rateLimited = { retryAfterSeconds: e.retryAfterSeconds, until: e.until };
        rateLimitedIn = "created";
        createdPass = { error: "rate limited" };
      } else {
        console.error("[cron/desk-ticket-poll] created-pass failed", e);
        createdPass = { error: e instanceof Error ? e.message : "created-pass failed" };
      }
    }
  }

  let attachmentRetry: Awaited<ReturnType<typeof runAttachmentRetries>> | { error: string } | { skipped: string };
  if (rateLimited) {
    attachmentRetry = { skipped: "rate limited" };
  } else {
    try {
      attachmentRetry = await runAttachmentRetries(token, startedAt);
    } catch (e) {
      if (isZohoRateLimited(e)) {
        rateLimited = { retryAfterSeconds: e.retryAfterSeconds, until: e.until };
        rateLimitedIn = "attachments";
        attachmentRetry = { error: "rate limited" };
      } else {
        console.error("[cron/desk-ticket-poll] attachment retry pass failed", e);
        attachmentRetry = { error: e instanceof Error ? e.message : "attachment retry pass failed" };
      }
    }
  }

  if (rateLimited) await reportRateLimit(rateLimited, rateLimitedIn);

  const summary = {
    reconcile: { enabled: reconcile.enabled, signedOffSites: reconcile.signedOffSites.size },
    createdPass,
    attachmentRetry,
    found: candidates.length,
    processed: walk.processed,
    failed: walk.failed,
    budgetHit: walk.budgetHit,
    ...(rateLimited ? { rateLimited } : {}),
    cursorBefore: cursorMs,
    cursorAfter: cursor,
    ms: Date.now() - startedAt,
  };
  console.log("[cron/desk-ticket-poll] run", JSON.stringify(summary));
  return NextResponse.json(summary);
}

// Paginates Desk's /tickets/search filtered to cf_stack_shift_site being non-empty (the exact
// filter StackShift's own app uses to scope "its" tickets — see
// webriq-pagebuilder/app/web/pages/api/support_desk/list-all-tickets-v2.ts), sorted newest
// modified first, stopping early once a whole page is at-or-before the cursor. Zoho's
// `${notempty}` DSL token is passed as literal characters — URLSearchParams percent-encodes
// them the same way StackShift's own hand-encoded `%24%7Bnotempty%7D` does. UNVERIFIED against
// a live account at authoring time — confirm both the encoding and `modifiedTime` sort
// behavior before relying on this, same posture as this codebase's other Zoho API assumptions
// (see src/lib/zoho/mail.ts's header comment).
async function fetchTicketsSinceCursor(
  token: string,
  sinceMs: number
): Promise<DeskTicketSearchRow[]> {
  const perPage = 100;
  let from = 1; // Desk's `from` is 1-indexed, same as fetchAllDeskPages()
  let currentToken = token;
  const collected: DeskTicketSearchRow[] = [];
  let lastSeen = Infinity; // descending-order sanity check, mirrors fetchAllArchivedTicketsForDept()
  let orderUnreliable = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const { res, token: nextToken, throttleExhausted } = await fetchDeskPage(
      "/tickets/search",
      currentToken,
      { customField1: "cf_stack_shift_site:${notempty}", sortBy: "-modifiedTime", from: String(from), limit: String(perPage) },
      SEARCH_LABEL
    );
    currentToken = nextToken;

    if (throttleExhausted) throw new Error("Zoho rolling throttle exhausted");
    if (res.status === 204) break;
    if (!res.ok) throw new Error(`Desk ticket search failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);

    const json = (await res.json()) as { data?: DeskTicketSearchRow[] };
    const rows = json.data ?? [];
    if (rows.length === 0) break;

    let allStale = true;
    for (const t of rows) {
      const modifiedMs = Date.parse(String(t.modifiedTime ?? t.createdTime ?? ""));
      if (!Number.isFinite(modifiedMs)) continue;
      if (modifiedMs > lastSeen) orderUnreliable = true;
      lastSeen = modifiedMs;

      if (modifiedMs > sinceMs) {
        collected.push(t);
        allStale = false;
      }
    }

    // Sorted newest-modified-first: once a whole page is at-or-before the cursor, every
    // subsequent page is older still — safe to stop, UNLESS the order already proved
    // unreliable this run, in which case page through everything (bounded by MAX_PAGES).
    if (!orderUnreliable && allStale) break;
    if (rows.length < perPage) break;
    from += perPage;
  }

  return collected;
}

// `reconcile` defaults to "off" so any caller that does not pass it (and the forced import) keeps the
// pre-step-down behaviour byte for byte.
const RECONCILE_OFF: ReconcileContext = { enabled: false, signedOffSites: new Set() };

async function processTicket(
  ticket: DeskTicketSearchRow,
  token: string,
  reconcile: ReconcileContext = RECONCILE_OFF,
  triageRun: TriageRun = newTriageRun()
): Promise<void> {
  const externalId = ticket.id != null ? String(ticket.id) : "";
  if (!externalId || !ticket.subject) return;

  // Task 450 — reconcile mode (design §7 fallback rule). Decided per ticket from its site: only a signed-off
  // site is ever reconciled, so revoking a sign-off returns that site to normal ingestion on the next run.
  if (reconcile.enabled) {
    const siteRaw = resolveCfField(ticket.cf, CF_TARGETS.stackShiftSite);
    const site = siteRaw != null ? String(siteRaw) : null;
    if (!site) {
      console.warn(`[cron/desk-ticket-poll] ticket ${externalId} has no site custom field; ingesting as usual`);
    } else if (reconcile.signedOffSites.has(normSite(site))) {
      const { data: deskRow } = await adminClient.from("inbox").select("id, source_meta").eq("external_id", externalId).maybeSingle();
      const decision = reconcileDecision({
        enabled: true,
        siteSignedOff: true,
        hasDeskRow: !!deskRow,
        deskRowRetired: isRetired(deskRow?.source_meta),
        hasDirectTwin: deskRow ? false : !!(await findDirectTwin(externalId)),
      });
      if (decision === "miss") {
        await recordMiss({
          deskTicketId: externalId,
          ticketNumber: ticket.ticketNumber ?? null,
          subject: ticket.subject,
          site,
          requesterEmail: ticket.email ?? null,
        });
        return;
      }
      if (decision === "skip_retired" || decision === "skip_direct") return;
      // "refresh": the Hub already holds this Desk row (design D5) — fall through to the normal upsert.
    }
  }

  const requesterEmail = ticket.email ?? null;

  // Simple email match, mirroring email-poll's per-ticket lookup — not desk-tickets-import.ts's
  // heavier bulk contact/account-name matching, which is disproportionate for a live poll.
  let customerId: string | null = null;
  if (requesterEmail) {
    const { data: contactMatches } = await adminClient
      .from("contacts")
      .select("customer_id")
      .ilike("email", escapeLike(requesterEmail))
      .not("customer_id", "is", null)
      .limit(1);
    customerId = contactMatches?.[0]?.customer_id ?? null;
  }

  // Task 445 — exact correlation first: a StackShift-direct row (inbox.desk_ticket_id = this Desk id)
  // is the same ticket, so it wins over the task-441 Mail heuristic. Flag only — never merge or skip.
  const directRow = await findDirectTwin(externalId);
  const duplicateOf = directRow
    ? pickDuplicateOf({ id: directRow.id, ticket_number: directRow.ticket_number }, null)
    : await findMailDuplicate(ticket, requesterEmail);

  // Task 606 — a live AI priority (596) survives later Desk changes: leave priority out of the re-upsert when inbox_triage.applied.
  const { data: existingRow } = await adminClient.from("inbox").select("id").eq("external_id", externalId).maybeSingle();
  const keepPriority = existingRow ? keepsAiPriority(await triageAppliedFor(existingRow.id)) : false;
  const status = mapTicketStatus(ticket.status ?? "", ticket.statusType ?? "");

  const { data: upserted, error: upsertError } = await adminClient
    .from("inbox")
    .upsert(
      {
        external_id: externalId,
        customer_id: customerId,
        subject: ticket.subject,
        // Live poll — deliberately does NOT override ticket_number/ticket_id with Zoho's own
        // ticketNumber the way the bulk historical import does. Those columns keep advancing
        // Central Hub's own serial (same convention email-poll already follows for live
        // tickets); Zoho's number is preserved for reference in source_meta.ticketNumber below.
        channel: "api",
        ...(keepPriority ? {} : { priority: mapPriority(ticket.priority ?? "") }),
        status,
        requester_email: requesterEmail,
        sla_due_at: ticket.dueDate ?? null,
        resolved_at: ticket.closedTime ?? null,
        // first_response_at is deliberately not written here: first response comes from Hub replies only (task 513, D13).
        source_meta: {
          ticketNumber: ticket.ticketNumber ?? null,
          status: ticket.status ?? null,
          statusType: ticket.statusType ?? null,
          channel: ticket.channel ?? null,
          departmentId: ticket.departmentId ?? null,
          webUrl: ticket.webUrl ?? null,
          cf: ticket.cf ?? null,
          customFields: ticket.customFields ?? null,
          stackShiftSite: resolveCfField(ticket.cf, CF_TARGETS.stackShiftSite),
          whiteLabel: resolveCfField(ticket.cf, CF_TARGETS.whiteLabel),
          source: "stackshift-desk-poll",
          ...(duplicateOf ? { duplicateOf } : {}),
        },
      },
      { onConflict: "external_id" }
    )
    .select("id, ticket_number")
    .single();

  if (upsertError || !upserted) throw new Error(`failed to upsert inbox row: ${upsertError?.message}`);
  const inboxId = upserted.id as string;

  // Task 445 — the other half of the pair: point the direct row back at this Desk copy. Best-effort;
  // the direct-create endpoint flags the Desk row itself when it arrives second, so either order converges.
  if (directRow) {
    const { error: flagError } = await adminClient
      .from("inbox")
      .update({
        source_meta: {
          ...directRow.source_meta,
          duplicateOf: { inboxId, ticketNumber: upserted.ticket_number, via: "desk_ticket_id" },
        },
      })
      .eq("id", directRow.id);
    if (flagError) console.warn("[desk-ticket-poll] could not flag direct twin:", flagError.message);
  }

  // Task 390 — steady-state cron poll never repairs already-existing rows'
  // contentType (repairExistingContentType omitted, defaults to false); that repair is the new
  // backfill-stackshift-messages admin route's job, run manually against dormant tickets.
  // Task 606 — the ticket is NEW to the Hub when its opening thread is stored for the first time in this run (a reply or update never is;
  // if a sync fails before the opening message, it and its triage come with the next sync of this ticket, i.e. its next Desk change). Triage runs after the sync, in `finally`, so it also runs
  // when a later sync step throws, and it never throws itself.
  let opening: { inserted: boolean; body: string } | null = null;
  try {
    const sync = await syncTicketMessages(token, externalId, inboxId, { onOpeningThread: (o) => { opening = o; } });
    // Task 489 (D4) — a new customer message brings a soft-deleted thread back into the Inbox.
    if (sync.clientMessagesInserted > 0) await restoreDeletedThread(adminClient, inboxId);
    // Task 457 (D2) — the upsert above rewrote source_meta without the stamp, so a clean sync has
    // already cleared it; re-stamp only when files still failed, for runAttachmentRetries().
    if (sync.attachmentsFailed > 0) await setAttachmentFailStamp(inboxId, externalId, true);
  } catch (e) {
    // Task 610 — the row is already upserted, so next run's overlap/created passes treat the ticket as known
    // and would not offer it again. Stamp it for runAttachmentRetries(), which re-syncs its messages after the
    // reset; the stamp does not use up one of its attempts.
    if (isZohoRateLimited(e)) await setAttachmentFailStamp(inboxId, externalId, true, { countAttempt: false });
    throw e;
  } finally {
    const first = opening as { inserted: boolean; body: string } | null;
    if (first?.inserted) {
      const settings = await triageRun.settings();
      const skip = pollTriageSkip({
        mode: settings.mode, openingInserted: true, hasDirectTwin: !!directRow, hasMailDuplicate: !directRow && !!duplicateOf,
        status, createdAt: ticket.createdTime ?? null, nowMs: Date.now(),
      });
      const result = await triageStoredTicket(
        storedTriageDeps(settings, triageRun.budget),
        { inboxId, ticketNumber: upserted.ticket_number, subject: ticket.subject, requesterEmail, customerId, openingHtml: first.body },
        skip,
      );
      if (result && result !== "off") console.log(`[cron/desk-ticket-poll] ticket ${externalId}: triage skipped (${result})`);
    }
  }
}

// Task 457 (D2) — merge-sets or removes source_meta.attachmentSyncFailedAt + attachmentSyncAttempts.
// Gives up after MAX_ATTACHMENT_ATTEMPTS so a permanently unservable file (deleted / 403 on Desk)
// can't keep its ticket in the retry rotation forever. The counter resets whenever processTicket()
// re-upserts source_meta (Desk ticket modified) — a changed ticket deserves a fresh try. Best-effort.
const MAX_ATTACHMENT_ATTEMPTS = 5;
async function setAttachmentFailStamp(
  inboxId: string,
  deskTicketId: string,
  failed: boolean,
  opts: { countAttempt?: boolean } = {}
): Promise<void> {
  const { data } = await adminClient.from("inbox").select("source_meta").eq("id", inboxId).maybeSingle();
  const meta = { ...((data?.source_meta ?? {}) as Record<string, unknown>) };
  const attempts = (Number(meta.attachmentSyncAttempts) || 0) + (opts.countAttempt === false ? 0 : 1);
  if (failed && attempts < MAX_ATTACHMENT_ATTEMPTS) {
    meta.attachmentSyncFailedAt = new Date().toISOString();
    meta.attachmentSyncAttempts = attempts;
  } else {
    if (failed) {
      console.warn(
        `[cron/desk-ticket-poll] Desk ticket ${deskTicketId}: attachments still failing after ${attempts} attempts; giving up — run backfill-stackshift-messages after fixing`
      );
    }
    delete meta.attachmentSyncFailedAt;
    delete meta.attachmentSyncAttempts;
  }
  const { error } = await adminClient.from("inbox").update({ source_meta: meta }).eq("id", inboxId);
  if (error) console.warn(`[cron/desk-ticket-poll] could not update attachment stamp on ${inboxId}:`, error.message);
}

// Task 457 (D2) — a failed Desk attachment download used to stay missing until the ticket changed
// again. Re-sync up to MAX_ATTACHMENT_RETRIES stamped tickets per run, oldest stamp first (a
// still-failing ticket gets a fresh stamp, so it rotates to the back). syncTicketMessages() skips
// already-stored files before any network call, so only the failed files are re-downloaded.
const MAX_ATTACHMENT_RETRIES = 10;
async function runAttachmentRetries(token: string, startedAt: number) {
  const { data, error } = await adminClient
    .from("inbox")
    .select("id, external_id, source_meta")
    .eq("source_meta->>source", "stackshift-desk-poll")
    .not("source_meta->>attachmentSyncFailedAt", "is", null)
    .order("source_meta->>attachmentSyncFailedAt", { ascending: true })
    .limit(MAX_ATTACHMENT_RETRIES);
  if (error) throw new Error(`retry lookup failed: ${error.message}`);

  let retried = 0;
  let stillFailing = 0;
  for (const row of data ?? []) {
    if (budgetExhausted(startedAt, Date.now(), RUN_BUDGET_MS)) break;
    if (!row.external_id) continue;
    // A retired Desk copy (task 450 D6) is no longer the ticket of record — drop its stamp, don't retry.
    if (isRetired(row.source_meta)) {
      await setAttachmentFailStamp(row.id, String(row.external_id), false);
      continue;
    }
    try {
      const sync = await syncTicketMessages(token, String(row.external_id), row.id);
      retried++;
      if (sync.attachmentsFailed > 0) stillFailing++;
      await setAttachmentFailStamp(row.id, String(row.external_id), sync.attachmentsFailed > 0);
    } catch (e) {
      // Task 610 — out of Desk credits: stop the pass and leave the stamp alone (no attempt used up).
      if (isZohoRateLimited(e)) throw e;
      stillFailing++;
      console.error(`[cron/desk-ticket-poll] attachment retry failed for ${row.external_id}`, e);
    }
  }
  return { attachmentRetries: retried, attachmentsStillFailing: stillFailing };
}


// Task 445 — the StackShift-direct twin of a Desk ticket, matched exactly by the Desk ticket id the
// StackShift app sends during dual-write (inbox.desk_ticket_id, migration 169). Null before the
// migration lands (the query errors) or when StackShift never posted this ticket directly.
async function findDirectTwin(
  deskTicketId: string
): Promise<{ id: string; ticket_number: number; source_meta: Record<string, unknown> } | null> {
  const { data, error } = await adminClient
    .from("inbox")
    .select("id, ticket_number, source_meta")
    .eq("desk_ticket_id", deskTicketId)
    .eq("channel", "stackshift")
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data;
}

// Task 441 — a Desk ticket for an email that also reached the Hub through the Zoho Mail poll is
// the same conversation twice (helpdesk@ also feeds Desk). Flag it, never merge: the Desk copy
// keeps its own fields (Site, Business Name) and the Inbox shows a link to the Mail ticket.
async function findMailDuplicate(
  ticket: DeskTicketSearchRow,
  requesterEmail: string | null
): Promise<{ inboxId: string; ticketNumber: number } | null> {
  const createdMs = Date.parse(String(ticket.createdTime ?? ""));
  if (!requesterEmail || !ticket.subject || !Number.isFinite(createdMs)) return null;
  const HOUR = 3_600_000;
  const { data } = await adminClient
    .from("inbox")
    .select("id, ticket_number, subject, requester_email")
    .eq("channel", "email")
    .ilike("requester_email", requesterEmail)
    .gte("created_at", new Date(createdMs - HOUR).toISOString())
    .lte("created_at", new Date(createdMs + HOUR).toISOString())
    .limit(10);
  const match = (data ?? []).find(
    (t) => (t.requester_email ?? "").toLowerCase() === requesterEmail.toLowerCase() && subjectsMatch(t.subject, ticket.subject!)
  );
  return match ? { inboxId: match.id, ticketNumber: match.ticket_number } : null;
}

// Task 441 — discovery that doesn't depend on Desk's search index. Verified lag: a ticket created
// with the StackShift Site already set (#21083, Desk 21466) wasn't returned by /tickets/search for
// 4 days though a direct fetch worked at once. This pass lists the newest-created tickets
// (`/tickets` is real-time), fetches each unseen one once to read its custom fields (List
// Tickets never returns `cf`), and ingests the StackShift ones through the same processTicket().
// UNVERIFIED at authoring time: `sortBy=-createdTime` on List Tickets — the order check below
// keeps paging if the order proves unreliable, same posture as the search pass.
async function runCreatedPass(token: string, startedAt: number, reconcile: ReconcileContext, triageRun: TriageRun) {
  const { data: cursorRow } = await adminClient
    .from("email_poll_cursor")
    .select("last_received_time")
    .eq("id", CREATED_CURSOR_ID)
    .maybeSingle();
  const cursorBefore = cursorRow?.last_received_time
    ? Number(cursorRow.last_received_time)
    : Date.now() - CREATED_SEED_LOOKBACK_MS;

  const listed: { id: string; createdMs: number }[] = [];
  let currentToken = token;
  let lastSeen = Infinity;
  let orderUnreliable = false;
  for (let page = 0, from = 1; page < 5; page++, from += 100) {
    const { res, token: nextToken, throttleExhausted } = await fetchDeskPage(
      "/tickets",
      currentToken,
      { sortBy: "-createdTime", from: String(from), limit: "100" },
      SEARCH_LABEL
    );
    currentToken = nextToken;
    if (throttleExhausted) throw new Error("Zoho rolling throttle exhausted");
    if (res.status === 204) break;
    if (!res.ok) throw new Error(`Desk ticket list failed: HTTP ${res.status} ${await res.text().catch(() => "")}`);
    const rows = ((await res.json()) as { data?: DeskTicketSearchRow[] }).data ?? [];
    if (rows.length === 0) break;
    let allStale = true;
    for (const t of rows) {
      const createdMs = Date.parse(String(t.createdTime ?? ""));
      if (!Number.isFinite(createdMs) || t.id == null) continue;
      if (createdMs > lastSeen) orderUnreliable = true;
      lastSeen = createdMs;
      if (createdMs > cursorBefore) {
        listed.push({ id: String(t.id), createdMs });
        allStale = false;
      }
    }
    if (!orderUnreliable && allStale) break;
    if (rows.length < 100) break;
  }

  const knownIds = new Set<string>();
  for (let i = 0; i < listed.length; i += 200) {
    const { data } = await adminClient
      .from("inbox")
      .select("external_id")
      .in("external_id", listed.slice(i, i + 200).map((r) => r.id));
    for (const r of data ?? []) if (r.external_id) knownIds.add(String(r.external_id));
  }

  let cursor = cursorBefore;
  let checked = 0;
  let ingested = 0;
  const walk = await walkCandidates(selectUncheckedByCreated(listed, cursorBefore, knownIds), {
    shouldStop: () => checked >= MAX_CREATED_CHECKS || budgetExhausted(startedAt, Date.now(), RUN_BUDGET_MS),
    process: async (c) => {
      // A rate limit throws out of fetchDeskPage/processTicket and stops the walk before the advance (task 610).
      // A failed fetch (non-OK, network error, unreadable body) stops the pass without advancing, so the ticket is retried next run.
      const full = await loadOrStop<DeskTicketSearchRow>(
        async () => {
          const r = await fetchDeskPage(`/tickets/${c.id}`, currentToken, {}, SEARCH_LABEL);
          currentToken = r.token;
          if (!r.res.ok) return "stop";
          return (await r.res.json()) as DeskTicketSearchRow;
        },
        (e) => console.error(`[cron/desk-ticket-poll] created-pass Get Ticket failed for ${c.id}; stopping the pass`, e),
      );
      if (full === "stop") return "stop";
      checked++;
      if (resolveCfField(full.cf, CF_TARGETS.stackShiftSite)) {
        try {
          await processTicket(full, currentToken, reconcile, triageRun);
          ingested++;
        } catch (e) {
          if (isZohoRateLimited(e)) throw e;
          // Skip, don't block the pass on one bad ticket (same stance as the search pass).
          console.error(`[cron/desk-ticket-poll] created-pass failed to process ticket ${c.id}`, e);
        }
      }
      return "done";
    },
    onError: (c, e) => console.error(`[cron/desk-ticket-poll] created-pass check failed for ticket ${c.id}`, e),
    advance: async (c) => {
      cursor = advanceCursor(cursor, c.createdMs);
      await adminClient
        .from("email_poll_cursor")
        .upsert(
          { id: CREATED_CURSOR_ID, last_received_time: String(cursor), updated_at: new Date().toISOString() },
          { onConflict: "id" }
        );
    },
  });
  return { listed: listed.length, checked, ingested, cursorBefore, cursorAfter: cursor, rateLimited: walk.rateLimited };
}

// Task 450 — the deliberate import of a single reconcile miss. Admin session only (never the cron secret). It
// runs the normal ingest path with reconcile OFF, so the ticket becomes a Desk row exactly as it would have
// before the step-down, then marks the miss imported.
async function importMiss(deskTicketId: string, token: string, isCronCall: boolean): Promise<NextResponse> {
  if (isCronCall) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!["admin", "super_admin"].includes(profile?.role ?? "")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data: miss } = await adminClient
    .from("stackshift_reconcile_misses")
    .select("desk_ticket_id, status")
    .eq("desk_ticket_id", deskTicketId)
    .maybeSingle();
  if (!miss) return NextResponse.json({ error: "No such miss" }, { status: 404 });
  if (miss.status !== "open") return NextResponse.json({ error: `Miss is already ${miss.status}` }, { status: 409 });

  let r: Awaited<ReturnType<typeof fetchDeskPage>>;
  try {
    r = await fetchDeskPage(`/tickets/${encodeURIComponent(deskTicketId)}`, token, {}, SEARCH_LABEL);
  } catch (e) {
    if (!isZohoRateLimited(e)) throw e;
    return NextResponse.json({ error: `Zoho Desk API limit reached until ${manilaClock(e.until)} (Manila). Try again after that.` }, { status: 503 });
  }
  if (!r.res.ok) return NextResponse.json({ error: `Desk returned HTTP ${r.res.status}` }, { status: 502 });
  try {
    await processTicket((await r.res.json()) as DeskTicketSearchRow, r.token);
  } catch (e) {
    console.error(`[cron/desk-ticket-poll] import of miss ${deskTicketId} failed`, e);
    return NextResponse.json({ error: "Import failed" }, { status: 500 });
  }
  await adminClient
    .from("stackshift_reconcile_misses")
    .update({ status: "imported", resolved_by: user.id, resolved_at: new Date().toISOString() })
    .eq("desk_ticket_id", deskTicketId);
  return NextResponse.json({ ok: true });
}

// Task 610 — one warn per run, and an in-app + push alert to admins (the StackShift alerts channel) once per
// limit episode, deduped by an email_poll_cursor row holding the alerted `until`. Never throws.
async function reportRateLimit(limit: ZohoRateLimit, pass: string): Promise<void> {
  const clock = manilaClock(limit.until);
  console.warn(`[cron/desk-ticket-poll] Zoho Desk API limit reached (${pass} pass) — stopping this run, cursors unchanged, until ${limit.until} (${clock} Manila)`);
  // A burst 429 that outlasted the short wait also stops the run, but it is not the daily allowance: no alert.
  if (limit.retryAfterSeconds <= ZOHO_MAX_INLINE_RETRY_AFTER_S) return;
  try {
    const { data } = await adminClient.from("email_poll_cursor").select("last_received_time").eq("id", RATE_LIMIT_ALERT_ID).maybeSingle();
    if (!rateLimitAlertDue(data?.last_received_time ?? null, Date.now())) return;
    await notifyAdmins(
      `Zoho Desk API limit reached until ${clock}`,
      `Zoho Desk has used up today's API allowance, so new StackShift tickets from Desk are paused until about ${clock} (Manila). Nothing is lost: the poll picks them up after the reset.`,
      "/desk/inbox",
    );
    const { error } = await adminClient
      .from("email_poll_cursor")
      .upsert({ id: RATE_LIMIT_ALERT_ID, last_received_time: limit.until, updated_at: new Date().toISOString() }, { onConflict: "id" });
    if (error) console.warn("[cron/desk-ticket-poll] could not record the rate-limit alert:", error.message);
  } catch (e) {
    console.warn("[cron/desk-ticket-poll] rate-limit alert failed", e);
  }
}
