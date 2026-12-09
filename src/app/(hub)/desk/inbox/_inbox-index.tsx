"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Inbox, Search, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { V2_ROUTES } from "@/config/constants";
import { InboxTable } from "./_inbox-table";
import { patchTicketKind } from "@/lib/desk/kind-client";
import type { TriageView } from "@/lib/desk/triage";
import { KIND_LABEL, TICKET_KINDS, type TicketKind } from "@/lib/desk/ticket-kind";
import type { DuplicateOf } from "./_duplicate";
import { FilterMultiSelect } from "./_filter-multi-select";
import { useInboxUnreadCount } from "@/components/desk/use-inbox-unread";
import type { UnreadCount } from "@/lib/desk/inbox-unread";
import type { HoldReason } from "@/lib/desk/hold";
import { patchTicketStatus } from "@/lib/desk/status-client";
import { useHoldReasonDialog } from "@/components/reason-dialog/use-hold-reason-dialog";
import {
  parseStatusFilterParam,
  STATUS_FILTER_OPTIONS,
  ARCHIVED_FILTER_VALUE,
  DELETED_FILTER_VALUE,
  HOLD_NO_REASON_FILTER_VALUE,
  NOT_A_TICKET_FILTER_VALUE,
  AI_VERDICTS_FILTER_VALUE,
  VIEW_FILTER_VALUES,
  ALL_STATUS_VALUES,
} from "./_status-filter";

// Ticket ID/Owner/Responded/Due Date moved to the Tickets tab (still task 363's follow-up) — this
// list only needs what it still displays, plus the reverse "Linked Ticket" lookup. "Status" moved
// back here (task 370) as an editable column — it's the origin ticket's own status, so this row
// is the natural place to change it, not a read-only mirror on the Tickets tab.
export type TicketListItem = {
  id: string;
  ticketId: string;
  subject: string;
  contactName: string;
  accountName: string | null;
  receivedAt: string;
  status: "open" | "on_hold" | "escalated" | "closed";
  linkedIssue: { issueDisplayId: string; href: string } | null;
  // Task 380 — gates the "Send Notification" icon button; there's no address to send to.
  hasRequesterEmail: boolean;
  // Task 443 — set when this row is the same conversation as another Hub ticket.
  duplicateOf: DuplicateOf | null;
  // Task 490 — new customer messages since anyone last opened the thread (0 until migration 186).
  unreadCount: number;
  // Task 533 — why the ticket is on hold (null when not on hold, or no reason).
  holdReason: HoldReason | null;
  // Task 526 — the escalation level (524); null when none.
  riskLevel: string | null;
  // Task 594 — the non-ticket tag (null = a Request); always null until migration 233 is applied.
  ticketKind: TicketKind | null;
  // Task 596 — the AI triage (staff only); null when there is none or migration 235 is not applied.
  triage: TriageView | null;
};

export type PaginationMeta = { page: number; pageSize: number; total: number };

const PAGE_SIZES = [20, 50, 100] as const;

export default function InboxIndex({
  tickets: initialTickets,
  paginationMeta,
  deletedSupported,
  kindSupported,
  triageSupported = false,
  typeFilter,
  initialUnread,
  canSetStatus,
  canReply,
}: {
  tickets: TicketListItem[];
  paginationMeta: PaginationMeta;
  // Task 489 — false until migration 185 is applied; the "Deleted" filter option is hidden then.
  deletedSupported: boolean;
  // Task 594 — false until migration 233 is applied: the Type control is disabled and the "Filtered" view and Type filter are hidden.
  kindSupported: boolean;
  // Task 603 — false until migration 235 is applied: the "AI verdicts" view is hidden.
  triageSupported?: boolean;
  typeFilter: string | null;
  // Task 490 — server-rendered unread thread count; the live hook replaces it once loaded.
  initialUnread: UnreadCount;
  // Task 509c — `desk.set_status` / `desk.reply`.
  canSetStatus: boolean;
  canReply: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Task 490 — live "N new" counter. When it changes (a customer wrote in, or someone opened a thread), re-render the
  // server list so the per-row indicators follow. Skips the first value so mounting doesn't trigger a refresh.
  const liveUnread = useInboxUnreadCount(true);
  const unread = liveUnread.supported ? liveUnread : initialUnread;
  const prevLiveCountRef = useRef<number | null>(null);
  useEffect(() => {
    if (!liveUnread.supported) return;
    const prev = prevLiveCountRef.current;
    prevLiveCountRef.current = liveUnread.count;
    if (prev !== null && prev !== liveUnread.count) router.refresh();
  }, [liveUnread.supported, liveUnread.count, router]);
  const unreadOnly = searchParams.get("unread") === "1";

  // Re-sync local state when the server hands us a new page/filter result — same
  // compare-during-render pattern `_filed-issues-index.tsx` uses (not an effect, so it doesn't
  // trip `react-hooks/set-state-in-effect`'s cascading-render warning).
  const [prevInitialTickets, setPrevInitialTickets] = useState(initialTickets);
  const [tickets, setTickets] = useState(initialTickets);
  if (initialTickets !== prevInitialTickets) {
    setPrevInitialTickets(initialTickets);
    setTickets(initialTickets);
  }

  // Optimistic status PATCH — mirrors `_filed-issues-index.tsx`'s `updateIssue`, but against the
  // Desk ticket's own status via the ticket detail page's existing endpoint (`PATCH
  // /api/desk/tickets/[ticketId]/status`, task 303). `ticketId` here carries the row's UUID
  // `id` as of task 382 (that endpoint used to expect the display `ticket_id`, e.g. "TKT-123",
  // through task 326–381 — see page.tsx).
  // Task 533 — On hold asks for a reason first (nothing is saved or shown until the prompt is confirmed; Cancel keeps the old status).
  const holdDialog = useHoldReasonDialog();
  async function updateTicketStatus(ticketId: string, status: TicketListItem["status"]): Promise<void> {
    if (status === "on_hold") {
      const row = tickets.find((t) => t.ticketId === ticketId);
      holdDialog.open({
        subject: row?.subject ?? "",
        onSubmit: async (hold) => {
          const r = await patchTicketStatus(ticketId, "on_hold", hold);
          if (!r.ok) return r.error;
          setTickets((prev) =>
            prev.map((t) => (t.ticketId === ticketId ? { ...t, status: "on_hold", holdReason: r.holdSaved === false ? null : (hold.reason as HoldReason) } : t))
          );
          if (r.holdSaved === false) toast.message("Status saved; reason not recorded yet");
          return null;
        },
      });
      return;
    }
    const snapshot = tickets;
    setTickets((prev) => prev.map((t) => (t.ticketId === ticketId ? { ...t, status, holdReason: null } : t)));
    const r = await patchTicketStatus(ticketId, status);
    if (!r.ok) setTickets(snapshot);
  }

  // Task 594 — the ticket type tag: optimistic like the status select, rolled back with a toast on failure; the row's select is disabled while it saves.
  const [kindBusyId, setKindBusyId] = useState<string | null>(null);
  async function updateTicketKind(ticketId: string, kind: TicketKind | null): Promise<void> {
    const snapshot = tickets;
    setKindBusyId(ticketId);
    setTickets((prev) => prev.map((t) => (t.ticketId === ticketId ? { ...t, ticketKind: kind } : t)));
    const r = await patchTicketKind(ticketId, kind);
    if (r.ok) router.refresh();
    else {
      setTickets(snapshot);
      toast.error(r.error);
    }
    setKindBusyId(null);
  }

  // Task 380 — manual resend of the task-379 "ticket created" email. Nothing in the row itself
  // changes on success, so this only needs a "which row is currently sending" flag (unlike
  // updateTicketStatus above, there's no optimistic row state to update or roll back).
  const [sendingId, setSendingId] = useState<string | null>(null);
  async function sendNotification(ticketId: string): Promise<void> {
    setSendingId(ticketId);
    try {
      const res = await fetch(`/api/desk/tickets/${ticketId}/resend-notification`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to send the notification email.");
        return;
      }
      toast.success("Notification email sent.");
    } catch {
      toast.error("Failed to send the notification email.");
    } finally {
      setSendingId(null);
    }
  }

  const [searchInput, setSearchInput] = useState(searchParams.get("search") ?? "");
  const statusSelected = parseStatusFilterParam(searchParams.get("status"));
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [scrolled, setScrolled] = useState(false);

  function buildUrl(overrides: Record<string, string | number | null>) {
    const p = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(overrides)) {
      if (v === null) { p.delete(k); } else { p.set(k, String(v)); }
    }
    return `${V2_ROUTES.DESK_INBOX}?${p.toString()}`;
  }

  function handleStatusChange(next: string[]) {
    const isAllStatuses =
      next.length === ALL_STATUS_VALUES.length && ALL_STATUS_VALUES.every((v) => next.includes(v));
    const value = next.length === 0 ? "" : isAllStatuses ? "all" : next.join(",");
    router.push(buildUrl({ status: value, page: 1 }));
  }

  const { page, pageSize, total } = paginationMeta;
  const from = (page - 1) * pageSize;
  const hasNext = from + pageSize < total;
  const hasPrev = page > 1;
  const showPagination = total > 0;
  // "Filtered" = a search term is active, or the status selection is anything other than
  // exactly "All" (every status except Archived). The "no results" empty state keys off this.
  const isAllStatusView =
    statusSelected.length === ALL_STATUS_VALUES.length && ALL_STATUS_VALUES.every((v) => statusSelected.includes(v));
  const isFiltered = (searchParams.get("search")?.trim().length ?? 0) > 0 || !isAllStatusView || unreadOnly || !!typeFilter;
  const isDeletedView = statusSelected.includes(DELETED_FILTER_VALUE);
  const isNoReasonView = statusSelected.includes(HOLD_NO_REASON_FILTER_VALUE);
  const visibleStatusOptions = STATUS_FILTER_OPTIONS.filter(
    (o) => (deletedSupported || o.value !== DELETED_FILTER_VALUE) && (kindSupported || o.value !== NOT_A_TICKET_FILTER_VALUE) && (triageSupported || o.value !== AI_VERDICTS_FILTER_VALUE),
  );

  return (
    <div onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)} className="h-full overflow-y-auto scrollbar-light">
      {/* ── Sticky header (title row + toolbar row) ─────────────────────────── */}
      <div className={cn("sticky top-0 z-20 bg-[#F4F6FB] transition-shadow duration-150", scrolled && "shadow-[0_1px_0_0_rgba(7,17,51,0.08)]")}>
        <div className="max-w-[1400px] mx-auto px-4 pt-6 pb-4 md:px-8">
          {/* Title row */}
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h1 className="font-heading text-[22px] font-bold tracking-[-0.02em] text-[#0B1533]">Inbox</h1>
              <div className="flex items-center gap-2 mt-0.5 text-[13px] text-[#5F6A88]">
                <span>{total} ticket{total === 1 ? "" : "s"}</span>
                {/* Task 490 — threads with new customer messages; toggles `?unread=1` across every status. */}
                {unread.supported && (unread.count > 0 || unreadOnly) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      aria-pressed={unreadOnly}
                      onClick={() =>
                        router.push(buildUrl(unreadOnly ? { unread: null, page: 1 } : { unread: "1", status: "all", page: 1 }))
                      }
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#FB914E]/30",
                        unreadOnly
                          ? "bg-[#FB914E] text-[#471F02] hover:bg-[#E2762F]"
                          : "bg-[#FFEFE3] text-[#A94A0E] hover:bg-[#FFE2CF]"
                      )}
                    >
                      <span className={cn("h-1.5 w-1.5 rounded-full", unreadOnly ? "bg-[#471F02]" : "bg-[#FB914E]")} aria-hidden="true" />
                      {unread.count} new
                      {unreadOnly && <X size={11} aria-hidden="true" />}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Toolbar row: search + status filter + pagination (right) */}
          <div className="flex items-center gap-3 flex-wrap">
            {/* Search */}
            <div className="relative min-w-[220px] max-w-md flex-shrink-0 max-md:min-w-0 max-md:w-full max-md:max-w-none">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5F6A88]" />
              <input
                value={searchInput}
                onChange={(e) => {
                  const q = e.target.value;
                  setSearchInput(q);
                  if (debounceRef.current) clearTimeout(debounceRef.current);
                  debounceRef.current = setTimeout(() => {
                    router.push(buildUrl({ search: q || null, page: 1 }));
                  }, 300);
                }}
                placeholder="Search subject, requester email, or ticket ID…"
                className="w-full pl-9 pr-3 py-2 max-md:min-h-11 rounded-[10px] border text-[13px] outline-none transition-colors border-[#E2E7F2] bg-[#F4F6FB] text-[#3A4565] focus:border-[#007BFF] focus:bg-white focus:ring-[3px] focus:ring-[#007BFF]/[0.14] placeholder:text-[#5F6A88]"
              />
            </div>

            {/* Status filter — checkbox multi-select dropdown, matching Portfolio Tracker/Projects'
                FilterMultiSelect design (task 309 follow-up). */}
            <FilterMultiSelect
              label="Status"
              options={visibleStatusOptions}
              selected={statusSelected}
              onChange={handleStatusChange}
              dividerBeforeValue={ARCHIVED_FILTER_VALUE}
              allToggleValues={ALL_STATUS_VALUES}
              exclusiveValues={VIEW_FILTER_VALUES}
            />

            {/* Task 594 — narrow to Requests only or one non-ticket kind (the "Filtered" status view lists every tagged ticket). */}
            {kindSupported && (
              <select
                aria-label="Filter by ticket type"
                value={typeFilter ?? ""}
                onChange={(e) => router.push(buildUrl({ type: e.target.value || null, page: 1 }))}
                className="h-8 cursor-pointer rounded-[10px] border border-[#E2E7F2] bg-white px-2 text-[12px] text-[#3A4565] outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 max-md:min-h-11"
              >
                <option value="">Any type</option>
                <option value="request">Requests only</option>
                {TICKET_KINDS.map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>
                ))}
              </select>
            )}

            {/* Task 450 — Desk copies retired by the duplicate cleanup are hidden by default; this reveals them. */}
            <button
              type="button"
              aria-pressed={searchParams.get("retired") === "1"}
              onClick={() => router.push(buildUrl({ retired: searchParams.get("retired") === "1" ? null : "1", page: 1 }))}
              className={`h-8 px-3 max-md:min-h-11 rounded-[10px] border text-[12px] transition-colors ${
                searchParams.get("retired") === "1"
                  ? "border-[#007BFF] bg-[#E5F1FF] text-[#0063D6]"
                  : "border-[#E2E7F2] bg-white text-[#3A4565] hover:bg-[#F0F7FF]"
              }`}
            >
              {searchParams.get("retired") === "1" ? "Retired copies shown" : "Show retired copies"}
            </button>

            {/* Spacer */}
            <div className="flex-1 min-w-0" />

            {/* Pagination controls — only when there are results */}
            {showPagination && (
              <div className="flex items-center gap-2 shrink-0 max-md:w-full max-md:flex-wrap">
                <select
                  value={pageSize}
                  onChange={(e) => router.push(buildUrl({ pageSize: Number(e.target.value), page: 1 }))}
                  className="h-8 max-md:min-h-11 px-2.5 pr-7 rounded-[10px] border border-[#E2E7F2] bg-white text-[12px] text-[#3A4565] outline-none focus:border-[#007BFF] focus:ring-[3px] focus:ring-[#007BFF]/[0.14] cursor-pointer appearance-none"
                  style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%235F6A88'/%3E%3C/svg%3E\")", backgroundRepeat: "no-repeat", backgroundPosition: "right 8px center" }}
                >
                  {PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>{n} per page</option>
                  ))}
                </select>
                <span className="text-[12px] font-mono text-[#5F6A88] tabular-nums">
                  {from + 1}–{Math.min(from + pageSize, total)} of {total}
                </span>
                <div className="flex items-center gap-1 text-[#5F6A88] max-md:ml-auto">
                  <button
                    onClick={() => router.push(buildUrl({ page: 1 }))}
                    disabled={!hasPrev}
                    className="flex items-center justify-center w-7 h-7 max-md:size-11 rounded-full border border-[#E2E7F2] bg-white hover:bg-[#F0F7FF] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
                    title="First page"
                  >
                    <ChevronsLeft size={14} strokeWidth={2} />
                  </button>
                  <button
                    onClick={() => router.push(buildUrl({ page: page - 1 }))}
                    disabled={!hasPrev}
                    className="flex items-center justify-center w-7 h-7 max-md:size-11 rounded-full border border-[#E2E7F2] bg-white hover:bg-[#F0F7FF] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
                    title="Previous page"
                  >
                    <ChevronLeft size={14} strokeWidth={2} />
                  </button>
                  <button
                    onClick={() => router.push(buildUrl({ page: page + 1 }))}
                    disabled={!hasNext}
                    className="flex items-center justify-center w-7 h-7 max-md:size-11 rounded-full border border-[#E2E7F2] bg-white hover:bg-[#F0F7FF] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
                    title="Next page"
                  >
                    <ChevronRight size={14} strokeWidth={2} />
                  </button>
                  <button
                    onClick={() => router.push(buildUrl({ page: Math.ceil(total / pageSize) }))}
                    disabled={!hasNext}
                    className="flex items-center justify-center w-7 h-7 max-md:size-11 rounded-full border border-[#E2E7F2] bg-white hover:bg-[#F0F7FF] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
                    title="Last page"
                  >
                    <ChevronsRight size={14} strokeWidth={2} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Scrollable content ───────────────────────────────────────────────── */}
      <div className="max-w-[1400px] mx-auto px-4 py-5 md:px-8">
        {tickets.length === 0 ? (
          isFiltered ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 rounded-[14px] border border-[#E2E7F2] bg-white">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-[#FFF3D6]">
                <Search size={24} className="text-[#8A5A00]" />
              </div>
              <div className="text-center">
                <div className="text-[15px] font-semibold text-[#0B1533]">
                  {isDeletedView ? "No deleted threads" : isNoReasonView ? "Every held ticket has a reason" : unreadOnly ? "No new messages" : "No tickets match your filters"}
                </div>
                <p className="text-[13px] text-[#5F6A88] mt-1">
                  {isDeletedView
                    ? "Threads deleted from the Inbox appear here and can be restored."
                    : isNoReasonView
                      ? "No ticket is on hold without a reason."
                      : unreadOnly
                      ? "Every customer message has been seen."
                      : "Try a different search term or clear the status filter."}
                </p>
              </div>
              <button
                onClick={() => { setSearchInput(""); router.push(`${V2_ROUTES.DESK_INBOX}?status=all`); }}
                className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded-full border border-[#E2E7F2] bg-white text-[12px] text-[#3A4565] hover:bg-[#F0F7FF] cursor-pointer transition-colors"
              >
                <X size={13} /> Clear filters
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-20 gap-3 rounded-[14px] border border-[#E2E7F2] bg-white">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-[#F0F7FF]">
                <Inbox size={26} className="text-[#007BFF]" />
              </div>
              <div className="text-center">
                <div className="text-[15px] font-semibold text-[#0B1533]">No tickets yet</div>
                <p className="text-[13px] text-[#5F6A88] mt-1">Imported and incoming Desk tickets will appear here.</p>
              </div>
            </div>
          )
        ) : (
          <InboxTable
            tickets={tickets}
            onUpdateStatus={updateTicketStatus}
            sendingId={sendingId}
            onSendNotification={sendNotification}
            canSetStatus={canSetStatus}
            canReply={canReply}
            onUpdateKind={updateTicketKind}
            kindBusyId={kindBusyId}
            kindSupported={kindSupported}
          />
        )}
      </div>
      {holdDialog.dialog}
    </div>
  );
}
