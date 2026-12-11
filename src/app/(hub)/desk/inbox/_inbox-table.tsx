import { TicketKindPill, TicketTypeSelect } from "./_ticket-type-select";
import { RowMoodPill, RowNeedsInfoPill } from "./_mood-pill";
import type { TicketKind } from "@/lib/desk/ticket-kind";
import Link from "next/link";
import { RiskChip } from "@/components/risk-chip";
import { DATE_TIME_FULL, LocalDateTime } from "@/components/local-date-time";
import { cn } from "@/lib/utils";
import { Mail, Loader2, Copy } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import type { TicketListItem } from "./_inbox-index";
import { duplicateQualifier } from "./_duplicate";
import { HOLD_REASON_CHIP } from "@/lib/desk/hold";
import { CopyLinkButton } from "@/app/(hub)/projects/_shared/_copy-link-button";

// Task 363 (follow-up) — Ticket ID/Owner/Responded/Due Date moved to the Tickets tab
// (`desk/tickets/_filed-issues-table.tsx`); this table keeps what's still Inbox-specific
// (Subject/Contact/Account/Received) plus a new "Linked Ticket" reverse-lookup column.
//
// Task 370 — "Status" moved back here from the Tickets tab's read-only "Ticket status" mirror,
// now editable in place (this is the origin ticket's own row). Same status vocabulary/colors the
// Tickets tab used, plus the ticket detail page's existing `PATCH .../status` endpoint.
//
// Task 371 — Contact reordered before Subject, and `px-5 py-3` moved from ad-hoc per-cell padding
// onto the row container (both header and data rows), matching `_filed-issues-table.tsx`'s
// pattern. Previously only the first/last cell carried horizontal padding and the header row
// alone carried container padding, so header and data-row column boundaries didn't line up
// (header shifted right relative to data — the "tabbed" misalignment).

type TicketStatus = TicketListItem["status"];

const STATUS_OPTIONS: TicketStatus[] = ["open", "on_hold", "escalated", "closed"];

const STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open", on_hold: "On Hold", escalated: "Escalated", closed: "Closed",
};
const STATUS_STYLE: Record<TicketStatus, { text: string; bg: string }> = {
  open: { text: "#5F6A88", bg: "#EDF0F7" },
  on_hold: { text: "#8A5A00", bg: "#FFF3D6" },
  escalated: { text: "#8A5A00", bg: "#FFF3D6" },
  closed: { text: "#177E48", bg: "#E3F5EA" },
};

// Task 663 — Linked ticket 130px → 160px so the full display ID (~119px) fits beside the copy-link button.
const GRID_COLS = "xl:grid-cols-[170px_1fr_150px_150px_200px_160px_40px]";

// Task 516 — the 850px-minimum grid only fits from `xl`; below it each row stacks (Contact +
// Received, then Subject, then Account / Status / Linked ticket / mail). Same cells and handlers,
// reordered with `max-xl:order-*`; the field labels are visible only while stacked.
const STACKED_LABEL = "text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88] xl:hidden";

export function InboxTable({
  tickets,
  onUpdateStatus,
  sendingId,
  onSendNotification,
  canSetStatus,
  canReply,
  onUpdateKind,
  kindBusyId,
  kindSupported,
}: {
  tickets: TicketListItem[];
  onUpdateStatus: (ticketId: string, status: TicketStatus) => void;
  sendingId: string | null;
  onSendNotification: (ticketId: string) => void;
  // Task 509c — `desk.set_status` / `desk.reply`; the API enforces them, these only stop offering the control.
  canSetStatus: boolean;
  canReply: boolean;
  // Task 594 — the ticket type tag (gated by `desk.set_status`, like the status).
  onUpdateKind: (ticketId: string, kind: TicketKind | null) => void;
  kindBusyId: string | null;
  kindSupported: boolean;
}) {
  return (
    <div className="rounded-[14px] border border-[#E2E7F2] bg-white overflow-hidden">
      <div className={`max-xl:hidden xl:grid ${GRID_COLS} items-center gap-3 px-5 py-2.5 border-b border-[#EDF0F7] bg-[#FAFBFE]`}>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Contact</span>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Subject</span>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Account</span>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Received</span>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Status · Type</span>
        <span className="text-[9.5px] font-bold uppercase tracking-[0.09em] text-[#5F6A88]">Linked ticket</span>
        <span className="sr-only">Actions</span>
      </div>
      {tickets.map((t) => (
        <div
          key={t.id}
          className={`group/row flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 xl:grid ${GRID_COLS} xl:gap-3 xl:px-5 border-b border-[#EDF0F7] last:border-0 hover:bg-[#F0F7FF] transition-colors`}
        >
          {/* Task 490 — unread: dot before the contact (sr-only text, so color isn't the only signal), bold subject,
              and an "N new" pill. */}
          <Link href={`/desk/inbox/${t.ticketId}`} className="flex min-w-0 items-center gap-2 max-xl:order-1 max-xl:flex-1">
            {t.unreadCount > 0 && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#FB914E]">
                <span className="sr-only">Unread</span>
              </span>
            )}
            <span className={cn("text-[13px] truncate block", t.unreadCount > 0 ? "font-semibold text-[#0B1533]" : "text-[#3A4565]")} title={t.contactName}>
              {t.contactName}
            </span>
          </Link>
          <div className="flex min-w-0 items-center gap-2 max-xl:order-3 max-xl:w-full max-xl:flex-wrap">
            <Link href={`/desk/inbox/${t.ticketId}`} className="min-w-0 max-xl:max-w-full">
              <span
                className={cn("text-[13px] text-[#0B1533] truncate block", t.unreadCount > 0 && "font-semibold")}
                title={t.subject}
              >
                {t.subject}
              </span>
            </Link>
            {t.unreadCount > 0 && (
              <span className="shrink-0 rounded-full bg-[#FFEFE3] px-2 py-0.5 text-[10.5px] font-semibold text-[#A94A0E] tabular-nums">
                {t.unreadCount} new
              </span>
            )}
            {t.ticketKind && <TicketKindPill kind={t.ticketKind} />}
            <RowMoodPill triage={t.triage} />
            <RowNeedsInfoPill triage={t.triage} />
            {t.duplicateOf && (
              <Link
                href={`/desk/inbox/${t.duplicateOf.inboxId}`}
                aria-label={`Duplicate of ticket #${t.duplicateOf.ticketNumber} (${duplicateQualifier(t.duplicateOf.via)})`}
                title={`${duplicateQualifier(t.duplicateOf.via)} — open #${t.duplicateOf.ticketNumber}`}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                Duplicate · #{t.duplicateOf.ticketNumber}
              </Link>
            )}
          </div>
          <Link href={`/desk/inbox/${t.ticketId}`} className="min-w-0 max-xl:order-4 max-xl:flex max-xl:max-w-full max-xl:items-baseline max-xl:gap-1.5">
            <span className={STACKED_LABEL}>Account</span>
            <span className="text-[13px] text-[#3A4565] truncate block" title={t.accountName ?? undefined}>{t.accountName ?? "-"}</span>
          </Link>
          <Link href={`/desk/inbox/${t.ticketId}`} className="min-w-0 max-xl:order-2 max-xl:shrink-0">
            <LocalDateTime iso={t.receivedAt} options={DATE_TIME_FULL} className="text-[11px] font-mono text-[#5F6A88] truncate block" withTitle />
          </Link>
          {/* Status — editable, the ticket's own open/on_hold/escalated/closed status. */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-xl:order-5">
          <span className={STACKED_LABEL}>Status</span>
          <select
            value={t.status}
            onChange={(e) => onUpdateStatus(t.ticketId, e.target.value as TicketStatus)}
            disabled={!canSetStatus}
            className="text-[11px] font-semibold rounded-full px-2.5 py-0.5 outline-none cursor-pointer appearance-none w-fit truncate max-md:min-h-11 max-md:px-3"
            style={{ color: STATUS_STYLE[t.status].text, background: STATUS_STYLE[t.status].bg }}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s} className="bg-white text-[#3A4565]">
                {s === "on_hold" && t.status === "on_hold" && t.holdReason ? `${STATUS_LABELS[s]} · ${HOLD_REASON_CHIP[t.holdReason]}` : STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <TicketTypeSelect
            value={t.ticketKind}
            onChange={(kind) => onUpdateKind(t.ticketId, kind)}
            disabled={!canSetStatus}
            busy={kindBusyId === t.ticketId}
            supported={kindSupported}
            compact
          />
          <RiskChip level={t.riskLevel} type="ticket" status={t.status} />
          </div>
          {/* Linked Ticket — reverse of the Tickets tab's "Origin" column. Links straight to the
              filed issue's detail page under Projects (no dedicated Desk-side ticket detail page
              exists); a dash when no issue has been filed from this thread yet. */}
          <div className="flex min-w-0 items-baseline gap-1.5 max-xl:order-6 max-md:min-h-11 max-md:items-center">
            <span className={STACKED_LABEL}>Linked ticket</span>
            {t.linkedIssue ? (
              // Task 663 — copy the ticket's URL without opening it; revealed on row hover/focus at xl, always shown when stacked.
              <span className="flex min-w-0 items-center gap-1.5">
                <Link
                  href={t.linkedIssue.href}
                  className="block text-[11px] font-mono text-[#007BFF] hover:text-[#0063D6] hover:underline truncate"
                >
                  {t.linkedIssue.issueDisplayId}
                </Link>
                <CopyLinkButton
                  url={t.linkedIssue.href}
                  size={12}
                  label={`Copy link to ${t.linkedIssue.issueDisplayId}`}
                  className="mr-1 shrink-0 rounded-md p-1.5 text-[#94A0BE] transition-colors cursor-pointer hover:bg-[#EDF0F7] hover:text-[#007BFF] xl:opacity-0 xl:group-hover/row:opacity-100 xl:focus-visible:opacity-100 max-md:p-2.5"
                />
              </span>
            ) : (
              <span className="block text-[12px] text-[#5F6A88]">—</span>
            )}
          </div>
          {/* Task 380 — manual resend of the task-379 "ticket created" email. Icon-only to keep
              the dense grid narrow; the tooltip carries the explanation. Deliberately NOT a
              native `disabled` button when hasRequesterEmail is false — a disabled button stops
              receiving hover/mouse events in every browser, which would silently kill the
              tooltip in exactly the case it most needs to explain itself. `aria-disabled` +
              guarding the click handler keeps it hoverable/focusable while staying inert. */}
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={() => {
                    if (canReply && t.hasRequesterEmail && sendingId !== t.ticketId) onSendNotification(t.ticketId);
                  }}
                  aria-disabled={!canReply || !t.hasRequesterEmail || sendingId === t.ticketId}
                  aria-label="Send ticket notification email"
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer max-xl:order-7 max-xl:ml-auto max-md:size-11 ${
                    canReply && t.hasRequesterEmail
                      ? "text-[#5F6A88] hover:bg-[#F0F7FF] hover:text-[#007BFF]"
                      : "text-[#5F6A88]/40 cursor-not-allowed"
                  }`}
                >
                  {sendingId === t.ticketId ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Mail size={14} />
                  )}
                </button>
              }
            />
            <TooltipContent side="top">
              {t.hasRequesterEmail ? "Send ticket notification email" : "No requester email on this ticket"}
            </TooltipContent>
          </Tooltip>
        </div>
      ))}
    </div>
  );
}
