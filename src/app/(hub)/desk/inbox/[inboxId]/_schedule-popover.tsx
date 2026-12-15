"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { gmtLabel, localToIso } from "@/lib/desk/schedule-rules";

// Task 628 — the "Schedule message" popover. Custom date and time only (no quick picks); the header shows the sender's time zone and the
// chosen instant is sent to the API as an ISO timestamp with that offset (stored as UTC). Below md it is a bottom sheet so the native
// date/time pickers and 44px buttons fit a phone; from md it anchors above the Schedule button.

const pad = (n: number) => String(n).padStart(2, "0");
const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function defaultWhen(initialIso?: string | null): Date {
  if (initialIso) {
    const d = new Date(initialIso);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(0, 0, 0);
  return d;
}

export function SchedulePopover({
  onClose,
  onConfirm,
  initialIso,
  confirmLabel = "Schedule",
}: {
  onClose: () => void;
  /** Resolves to an error message to show in the popover, or null when it worked (the parent then closes it). */
  onConfirm: (sendAtIso: string) => Promise<string | null>;
  initialIso?: string | null;
  confirmLabel?: string;
}) {
  const [initial] = useState(() => defaultWhen(initialIso));
  const [date, setDate] = useState(toDateInput(initial));
  const [time, setTime] = useState(toTimeInput(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const offsetMinutes = -new Date(`${date || toDateInput(initial)}T${time || "00:00"}:00`).getTimezoneOffset();

  useEffect(() => {
    dateRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function confirm() {
    const iso = localToIso(date, time, offsetMinutes);
    if (!iso) {
      setError("Pick a date and a time");
      return;
    }
    setBusy(true);
    setError(null);
    const err = await onConfirm(iso);
    setBusy(false);
    if (err) setError(err);
  }

  const field = "h-11 w-full rounded-[10px] border border-[#E2E7F2] bg-white px-3 text-[13px] text-[#3A4565] outline-none transition-colors focus:border-[#007BFF] focus:ring-[3px] focus:ring-[#007BFF]/[0.14] md:h-9";
  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#0B1533]/30 md:bg-transparent" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-label="Schedule message"
        className={cn(
          "z-50 rounded-[14px] border border-[#E2E7F2] bg-white p-4 shadow-[0_8px_30px_rgba(7,17,51,0.18)]",
          "fixed inset-x-3 bottom-3 md:absolute md:inset-x-auto md:bottom-full md:right-0 md:mb-2 md:w-72"
        )}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#0B1533]">
              <Clock size={14} aria-hidden="true" /> Schedule message
            </div>
            <div className="mt-0.5 text-[11px] text-[#5F6A88]">{gmtLabel(offsetMinutes)}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-[#5F6A88] transition-colors hover:bg-[#F4F6FB] hover:text-[#0B1533] md:min-h-0 md:min-w-0 md:p-1"
          >
            <X size={14} />
          </button>
        </div>
        <div className="space-y-2">
          <label className="block text-[11px] font-medium text-[#5F6A88]">
            Date
            <input ref={dateRef} type="date" value={date} min={toDateInput(new Date())} onChange={(e) => setDate(e.target.value)} className={cn(field, "mt-1")} />
          </label>
          <label className="block text-[11px] font-medium text-[#5F6A88]">
            Time
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={cn(field, "mt-1")} />
          </label>
        </div>
        {error && <div className="mt-2 text-[11px] text-[#C0392B]">{error}</div>}
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E2E7F2] bg-white px-3 text-[12px] font-medium text-[#3A4565] transition-colors hover:border-[#A8C6F5] disabled:opacity-40 md:min-h-0 md:py-1.5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#007BFF] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#0066D6] disabled:opacity-40 md:min-h-0 md:py-1.5"
          >
            {busy ? "Scheduling…" : confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
