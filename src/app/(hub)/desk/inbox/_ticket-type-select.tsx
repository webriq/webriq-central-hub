"use client";

import { cn } from "@/lib/utils";
import { KIND_LABEL, TICKET_KINDS, isKind, type TicketKind } from "@/lib/desk/ticket-kind";

// Task 594 — the ticket type control (Request, or a non-ticket kind). "Request" clears the tag ("This is a ticket"). Shared by the Inbox row and
// the ticket page. Disabled without `desk.set_status`, while a save runs, or (with a note, via `title`) until migration 233 is applied.
export function TicketTypeSelect({
  value, onChange, disabled, busy, supported, compact,
}: {
  value: TicketKind | null;
  onChange: (kind: TicketKind | null) => void;
  disabled: boolean;
  busy: boolean;
  supported: boolean;
  compact?: boolean;
}) {
  return (
    <select
      aria-label="Ticket type"
      title={supported ? undefined : "Ticket types need migration 233"}
      value={value ?? ""}
      onChange={(e) => onChange(isKind(e.target.value) ? e.target.value : null)}
      disabled={disabled || busy || !supported}
      className={cn(
        "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:cursor-not-allowed disabled:opacity-60",
        compact
          ? "w-fit max-w-full truncate rounded-full border border-[#E2E7F2] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#3A4565] max-md:min-h-11"
          : "h-8 w-full rounded-[8px] border border-[#E2E7F2] bg-white px-2 text-[12px] text-[#3A4565] focus:border-[#007BFF]",
      )}
    >
      <option value="">Request</option>
      {TICKET_KINDS.map((k) => (
        <option key={k} value={k}>{KIND_LABEL[k]}</option>
      ))}
    </select>
  );
}

/** The small "not a ticket" pill shown on a tagged row and on the ticket page. */
export function TicketKindPill({ kind }: { kind: TicketKind }) {
  return (
    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700">
      {KIND_LABEL[kind]} · not a ticket
    </span>
  );
}
