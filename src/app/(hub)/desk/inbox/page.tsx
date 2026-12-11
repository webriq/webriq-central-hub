import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { V2_ROUTES } from "@/config/constants";
import { buildProjectHref, buildItemHref } from "@/lib/projects/deep-links";
import InboxIndex, { type PaginationMeta, type TicketListItem } from "./_inbox-index";
import { parseStatusFilterParam, STATUS_FILTER_OPTIONS, ARCHIVED_FILTER_VALUE, DELETED_FILTER_VALUE, HOLD_NO_REASON_FILTER_VALUE, EXCLUSIVE_ONLY_VALUES, VIEW_FILTER_VALUES, NOT_A_TICKET_FILTER_VALUE, AI_VERDICTS_FILTER_VALUE } from "./_status-filter";
import { isKind, isKindColumnMissing, parseKind } from "@/lib/desk/ticket-kind";
import { isTriageMissing, parseThreshold, toTriageView, TRIAGE_SELECT, TRIAGE_SELECT_WITH_NEEDS_INFO, withNeedsInfoFallback, type TriageView } from "@/lib/desk/triage";
import { excludingDeleted } from "@/lib/desk/inbox-deleted";
import { isHoldReason } from "@/lib/desk/hold";
import { countUnreadThreads, isMissingUnreadColumn, NOT_ARCHIVED_OR } from "@/lib/desk/inbox-unread";
import { resolveContactName, type ContactRow } from "./_resolve";
import { parseDuplicateOf } from "./_duplicate";
import { deskCan, loadDeskAbilities } from "@/lib/desk/permissions";

// Desk > Inbox (task 309, renamed from "Tickets" then "Mailbox" by task 363) — activates the
// sidebar's "Desk" nav item. Mirrors `customers/page.tsx`'s exact searchParams-driven
// pagination/search/status pattern (not `dashboard/timelogs`'s client-fetch pattern, which
// doesn't fit a URL-shareable paginated list as well). Gated to roles with real
// `tickets_staff_all` RLS access (migration 048): admin, super_admin, pm. `developer` stays
// hidden per the sidebar's existing `!isDev` gate (unchanged by this task); hr/client/marketing
// have no tickets RLS access at all, so they're redirected away rather than shown an empty page.
//
// Task 363 split this page in two: this is the raw helpdesk-email inbox (unchanged data model,
// unchanged `/api/desk/tickets/**` API routes — only this page route moved from `/desk/tickets`,
// then from `/desk/mailbox`). The new `/desk/tickets` route is a different feature entirely: a
// cross-project listing of issues filed from a ticket thread message (see
// `src/app/(hub)/desk/tickets/page.tsx`).
//
// Follow-up (still task 363) — Ticket ID/Owner/Responded/Due Date moved off this list table onto
// the Tickets tab (they're still shown on this page's own ticket detail view, unaffected — only
// the list table's columns changed). `first_response_at`/`sla_due_at`/`source_meta` are
// consequently no longer selected here: the status FILTER dropdown still works
// (`buildStatusOrClause`/`NOT_ARCHIVED_OR` below filter server-side via `.or()`, which doesn't
// require the filtered columns to be in the `select` list at all), only the removed columns'
// *display* is gone. In their place: a "Linked Ticket" column — a reverse lookup of any
// `tickets.source_inbox_id` (renamed from `issues.source_ticket_id` by migration 147) pointing
// at this row, linking to that filed ticket's existing detail
// page under Projects (no dedicated Desk-side ticket detail page exists).
//
// Follow-up (task 370) — the Tickets tab's read-only "Ticket status" column (the origin ticket's
// own open/on_hold/escalated/closed status) moved back here as an editable "Status" column: this
// is the *origin ticket's own row*, so editing it in place (same `PATCH .../status` endpoint the
// ticket detail page already uses) is more direct than a read-only mirror one tab over. `status`
// is therefore selected again.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Desk · Inbox" };

type TicketRow = {
  id: string;
  subject: string;
  requester_email: string | null;
  external_contact_id: string | null;
  status: "open" | "on_hold" | "escalated" | "closed";
  hold_reason?: string | null; // task 533
  risk_level?: string | null; // task 524 (migration 228)
  not_a_ticket_kind?: string | null; // task 594 (migration 233)
  created_at: string;
  customers: { company_name: string } | null;
  duplicate_of: unknown; // task 443 — aliased `source_meta->duplicateOf` JSON path, not the whole source_meta
  unread_count?: number; // task 490 — absent until migration 186 is applied
};

type LinkedIssueRow = {
  source_inbox_id: string | null;
  display_id: string | null;
  created_at: string;
  projects: { project_id: string; external_project_id: string | null } | null;
};

// Translates the curated status selection (`STATUS_FILTER_OPTIONS` keys: open/on_hold/
// escalated/closed/overdue — NOT "archived", which is handled separately below) into a
// PostgREST `.or()` clause fragment. open/on_hold/escalated/closed are real `tickets.status`
// values (task 326); "Overdue" is a computed condition (`sla_due_at` in the past, not yet
// closed), expressed as a nested `and(...)` group. Returns "" when nothing status-y is selected.
function buildStatusOrClause(selected: string[]): string {
  const nowIso = new Date().toISOString();
  const parts: string[] = [];
  if (selected.includes("open")) parts.push("status.eq.open");
  if (selected.includes("on_hold")) parts.push("status.eq.on_hold");
  if (selected.includes("escalated")) parts.push("status.eq.escalated");
  if (selected.includes("closed")) parts.push("status.eq.closed");
  if (selected.includes("overdue")) parts.push(`and(sla_due_at.lt.${nowIso},status.neq.closed)`);
  return parts.join(",");
}

// A row is "not archived" when source_meta.isArchived is absent (NULL — every Hub-native
// email-poll ticket, which is inserted with no source_meta) or explicitly "false" (live Zoho
// imports). Only "true" (task 325's archive import) is archived. Expressed NULL-safely so the
// exclusion doesn't silently drop Hub-native tickets. `NOT_ARCHIVED_OR` lives in inbox-unread.ts
// (task 490) so the unread counter applies the exact same exclusion.
const IS_ARCHIVED = "source_meta->>isArchived.eq.true";

export default async function DeskInboxPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string; search?: string; status?: string; retired?: string; unread?: string; type?: string }>;
}) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = claims.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;

  if (!(await deskCan(role, "desk.view_inbox"))) redirect(V2_ROUTES.DASHBOARD);
  const abilities = await loadDeskAbilities(role);

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? "1", 10));
  const pageSize = Math.max(1, parseInt(params.pageSize ?? "20", 10));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const searchQ = params.search?.trim() ?? "";
  const statusSelected = parseStatusFilterParam(params.status ?? null);
  const archivedChecked = statusSelected.includes(ARCHIVED_FILTER_VALUE);
  // Task 489 — "Deleted" is its own view: only soft-deleted threads, status/archive filters ignored.
  const deletedChecked = statusSelected.includes(DELETED_FILTER_VALUE);
  // Task 533 — "On hold, no reason" is its own view (status on_hold, no hold_reason).
  const holdNoReasonChecked = statusSelected.includes(HOLD_NO_REASON_FILTER_VALUE);
  // Task 594 — "Filtered" is its own view (every tagged non-ticket); `?type=` narrows any view to Requests only or one kind.
  const filteredChecked = statusSelected.includes(NOT_A_TICKET_FILTER_VALUE);
  // Task 603 — "AI verdicts" is its own view: tickets whose AI triage said "not a ticket" or was under the threshold. The settings read is the
  // probe (staff with desk.view_inbox may read it): an error means migration 235 is not applied and the view is hidden and empty.
  const aiChecked = statusSelected.includes(AI_VERDICTS_FILTER_VALUE);
  const { data: triageCfg, error: triageCfgError } = await supabase.from("desk_triage_settings").select("nonticket_threshold").maybeSingle();
  if (triageCfgError && !isTriageMissing(triageCfgError)) console.error("[desk/inbox] triage settings read failed:", triageCfgError.message);
  const triageSupported = !triageCfgError;
  const triageThreshold = parseThreshold(triageCfg?.nonticket_threshold);
  const typeParam = params.type === "request" || isKind(params.type) ? params.type : null;
  const realStatuses = statusSelected.filter((s) => !VIEW_FILTER_VALUES.includes(s));
  const statusClause = buildStatusOrClause(realStatuses);
  const NO_ROW_ID = "00000000-0000-0000-0000-000000000000";
  // Task 490 — `?unread=1` (the header's "N new" toggle) narrows to threads with new customer messages.
  const unreadOnly = params.unread === "1";

  // `exclude` is false only when migration 185 isn't applied yet (excludingDeleted re-runs on 42703) — then nothing
  // can be deleted, so the normal view needs no filter and the "Deleted" view is empty. `withUnread` is false only
  // when migration 186 isn't applied yet — then no column to select and nothing is unread.
  function buildTicketsQuery(exclude: boolean, withUnread: boolean, withKind: boolean) {
    let ticketsQuery = supabase
      .from("inbox")
      .select(
        `id, subject, requester_email, external_contact_id, status, created_at, duplicate_of:source_meta->duplicateOf, customers(company_name), hold_reason, risk_level${withKind ? ", not_a_ticket_kind" : ""}${withUnread ? ", unread_count" : ""}${aiChecked && triageSupported ? ", inbox_triage!inner(ticket, confidence)" : ""}`,
        { count: "exact" }
      )
      .order("created_at", { ascending: false });
    if (unreadOnly) ticketsQuery = withUnread ? ticketsQuery.gt("unread_count", 0) : ticketsQuery.eq("id", NO_ROW_ID);

    if (deletedChecked) {
      ticketsQuery = exclude ? ticketsQuery.not("deleted_at", "is", null) : ticketsQuery.eq("id", NO_ROW_ID);
    } else if (filteredChecked) {
      ticketsQuery = withKind ? ticketsQuery.not("not_a_ticket_kind", "is", null) : ticketsQuery.eq("id", NO_ROW_ID);
      if (exclude) ticketsQuery = ticketsQuery.is("deleted_at", null);
    } else if (aiChecked) {
      ticketsQuery = triageSupported
        ? ticketsQuery.or(`ticket.eq.NON_TICKET,confidence.lt.${triageThreshold}`, { referencedTable: "inbox_triage" })
        : ticketsQuery.eq("id", NO_ROW_ID);
      if (exclude) ticketsQuery = ticketsQuery.is("deleted_at", null);
    } else if (holdNoReasonChecked) {
      ticketsQuery = ticketsQuery.eq("status", "on_hold").is("hold_reason", null);
      if (exclude) ticketsQuery = ticketsQuery.is("deleted_at", null);
    } else {
      if (statusSelected.length === 0) {
        // Explicit zero-selection ("uncheck everything") — guaranteed to match no row rather than
        // silently falling back to "all", matching the checkbox's literal state.
        ticketsQuery = ticketsQuery.eq("id", NO_ROW_ID);
      } else if (STATUS_FILTER_OPTIONS.filter((o) => !EXCLUSIVE_ONLY_VALUES.includes(o.value)).every((o) => statusSelected.includes(o.value))) {
        // Every option checked except the exclusive views "Deleted" / "On hold, no reason" (incl. "Archived") — no status/archive filter at all.
      } else if (archivedChecked) {
        // "Archived" is checked: OR the archived rows in alongside whatever real statuses are
        // selected ("Closed" + "Archived" → all closed; "Archived" alone → every archived ticket).
        ticketsQuery = ticketsQuery.or(statusClause ? `${statusClause},${IS_ARCHIVED}` : IS_ARCHIVED);
      } else {
        // "Archived" is unchecked (the default): apply the status union AND exclude archived rows,
        // so e.g. checking "Closed" shows live closed tickets only, not the imported Zoho archive.
        if (statusClause) ticketsQuery = ticketsQuery.or(statusClause);
        ticketsQuery = ticketsQuery.or(NOT_ARCHIVED_OR);
      }
      if (exclude) ticketsQuery = ticketsQuery.is("deleted_at", null);
    }
    if (typeParam === "request") ticketsQuery = withKind ? ticketsQuery.is("not_a_ticket_kind", null) : ticketsQuery;
    else if (typeParam) ticketsQuery = withKind ? ticketsQuery.eq("not_a_ticket_kind", typeParam) : ticketsQuery.eq("id", NO_ROW_ID);
    // Task 450 — hide Desk copies the duplicate cleanup retired (source_meta.retiredInto set); `?retired=1` shows
    // them. A row without the key has a NULL json path, so this is a no-op until the cleanup has run.
    if (params.retired !== "1") ticketsQuery = ticketsQuery.is("source_meta->retiredInto", null);
    if (searchQ) {
      // Strip characters that would break PostgREST's `.or()` filter-list syntax.
      const esc = searchQ.replace(/[%,()]/g, "");
      ticketsQuery = ticketsQuery.or(
        `subject.ilike.%${esc}%,requester_email.ilike.%${esc}%,external_id.ilike.%${esc}%`
      );
    }
    return ticketsQuery.range(from, to);
  }

  const runList = (withUnread: boolean, withKind: boolean) => excludingDeleted((exclude) => buildTicketsQuery(exclude, withUnread, withKind));
  let unreadSupported = true;
  let kindSupported = true;
  let ticketsRes = await runList(true, true);
  // Each optional column (migration 186 unread, 233 ticket type) is dropped on its own 42703; two passes cover both missing.
  for (let pass = 0; pass < 2; pass++) {
    if (kindSupported && isKindColumnMissing(ticketsRes.error)) { kindSupported = false; ticketsRes = await runList(unreadSupported, false); }
    else if (unreadSupported && isMissingUnreadColumn(ticketsRes.error)) { unreadSupported = false; ticketsRes = await runList(false, kindSupported); }
  }
  // Task 443 — this page used to swallow query errors (a bad select showed an empty list with no trace).
  if (ticketsRes.error) console.error("[desk/inbox] ticket list query failed:", ticketsRes.error.message);
  const ticketRows = (ticketsRes.data ?? []) as unknown as TicketRow[];
  // Task 490 — initial header counter; the client's live hook takes over once it has loaded.
  const initialUnread = unreadSupported
    ? await countUnreadThreads(supabase).catch(() => ({ count: 0, supported: false }))
    : { count: 0, supported: false };

  // Contact Name has no declared FK to `tickets` (migration 114 added a plain text column, not
  // a foreign key) — resolve it with a scoped lookup Map, same discipline `customers/page.tsx`
  // already applies to its own per-page `contacts`/`projects` lookups.
  const contactExternalIds = [...new Set(ticketRows.map((t) => t.external_contact_id).filter((v): v is string => !!v))];
  const contactByExternalId = new Map<string, ContactRow>();
  if (contactExternalIds.length > 0) {
    const { data: contactRows } = await supabase
      .from("contacts")
      .select("external_id, full_name, first_name, last_name, email")
      .in("external_id", contactExternalIds);
    for (const c of contactRows ?? []) {
      if (c.external_id) contactByExternalId.set(c.external_id, c);
    }
  }

  // Linked Ticket — the reverse of the Tickets tab's "Origin Ticket" column: does any filed
  // ticket point back at this inbox row via `source_inbox_id`? At most one is shown per row
  // (the most recently filed, if more than one somehow exists — no DB constraint enforces
  // uniqueness, but in practice an inbox message is filed into a ticket once).
  const ticketIds = ticketRows.map((t) => t.id);
  const linkedIssueByTicketId = new Map<string, { issueDisplayId: string; href: string }>();
  if (ticketIds.length > 0) {
    const { data: linkedRows } = await supabase
      .from("tickets")
      .select("source_inbox_id, display_id, created_at, projects(project_id, external_project_id)")
      .in("source_inbox_id", ticketIds)
      .order("created_at", { ascending: false });
    for (const iss of (linkedRows ?? []) as unknown as LinkedIssueRow[]) {
      if (!iss.source_inbox_id || linkedIssueByTicketId.has(iss.source_inbox_id)) continue;
      const projectHref = buildProjectHref({
        projectDisplayId: iss.projects?.project_id ?? null,
        isLegacy: !!iss.projects?.external_project_id,
      });
      const href = buildItemHref(projectHref, "ticket", iss.display_id);
      if (iss.display_id && href) {
        linkedIssueByTicketId.set(iss.source_inbox_id, { issueDisplayId: iss.display_id, href });
      }
    }
  }

  // Task 382 — `ticketId` now carries the row's UUID (`id`), the routing key for both the
  // detail-page Link and the status/resend-notification API calls in _inbox-table.tsx /
  // _inbox-index.tsx (was `ticket_id`, the "TKT-<n>" display key, through task 326–381).
  const tickets: TicketListItem[] = ticketRows.map((t) => ({
    id: t.id,
    ticketId: t.id,
    subject: t.subject,
    contactName: resolveContactName(t, contactByExternalId.get(t.external_contact_id ?? "")),
    accountName: t.customers?.company_name ?? null,
    receivedAt: t.created_at,
    status: t.status,
    linkedIssue: linkedIssueByTicketId.get(t.id) ?? null,
    hasRequesterEmail: !!t.requester_email,
    duplicateOf: parseDuplicateOf(t.duplicate_of, t.id),
    unreadCount: t.unread_count ?? 0,
    holdReason: isHoldReason(t.hold_reason) ? t.hold_reason : null,
    riskLevel: t.risk_level ?? null,
    ticketKind: parseKind(t.not_a_ticket_kind ?? null) ?? null,
    triage: null,
  }));

  // Task 596 — AI triage for the rows on this page (staff-only table; session client so its RLS applies). Missing table = no pills.
  // Task 618: with migration 244's needs-info columns when they exist, else without (no "Needs info" chip).
  const triageById = new Map<string, TriageView>();
  if (ticketIds.length > 0) {
    const { data: triageRows, error: triageError } = await withNeedsInfoFallback((withNeedsInfo) =>
      supabase.from("inbox_triage").select(withNeedsInfo ? TRIAGE_SELECT_WITH_NEEDS_INFO : TRIAGE_SELECT).in("inbox_id", ticketIds),
    );
    if (triageError && !isTriageMissing(triageError)) console.error("[desk/inbox] triage lookup failed:", triageError.message);
    for (const r of (triageRows ?? []) as unknown as (Parameters<typeof toTriageView>[0] & { inbox_id: string })[]) {
      const v = toTriageView(r);
      if (v) triageById.set(r.inbox_id, v);
    }
  }
  for (const t of tickets) t.triage = triageById.get(t.id) ?? null;

  const paginationMeta: PaginationMeta = {
    page,
    pageSize,
    total: ticketsRes.count ?? 0,
  };

  return (
    <InboxIndex
      tickets={tickets}
      paginationMeta={paginationMeta}
      deletedSupported={ticketsRes.deletedSupported}
      kindSupported={kindSupported}
      triageSupported={triageSupported}
      typeFilter={typeParam}
      initialUnread={initialUnread}
      canSetStatus={abilities.setStatus}
      canReply={abilities.reply}
    />
  );
}
