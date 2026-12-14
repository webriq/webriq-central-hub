"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarCheck, X } from "lucide-react";
import { V2_ROUTES } from "@/config/constants";
import { todayInTz } from "@/lib/hr/dates";
import type { CalendarLeave } from "@/lib/hr/types";

// Task 660 — "Out today" strip under the Hub header for admins + PMs (the shell gates on role; the
// calendar route also 403s everyone else). Hidden when nobody is out; dismissed until the next Manila day.
const DISMISS_KEY = "hr-out-strip-dismissed";
const MAX_NAMES = 3;

export function WhosOutStrip() {
  const [leaves, setLeaves] = useState<CalendarLeave[]>([]);
  const [today, setToday] = useState("");

  useEffect(() => {
    const t = todayInTz();
    if (localStorage.getItem(DISMISS_KEY) === t) return;
    let live = true;
    fetch(`/api/hr/calendar?from=${t}&to=${t}`)
      .then((r) => (r.ok ? r.json() : { leaves: [] }))
      .then((d: { leaves?: CalendarLeave[] }) => { if (live) { setToday(t); setLeaves(d.leaves ?? []); } })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  if (!leaves.length) return null;

  const names = leaves.slice(0, MAX_NAMES).map((l) => `${l.employee_name}${l.half_day ? " (half day)" : ""}`).join(", ");
  const more = leaves.length > MAX_NAMES ? ` +${leaves.length - MAX_NAMES} more` : "";

  return (
    <div className="flex items-center gap-2 border-b border-[#D6E6FB] bg-[#F0F7FF] px-4 sm:px-6 py-1.5 text-[12px] text-[#0B1533] shrink-0">
      <CalendarCheck size={14} className="shrink-0 text-[#0063D6]" aria-hidden />
      <p className="min-w-0 flex-1 truncate">
        <span className="font-semibold">Out today:</span> {names}{more}
      </p>
      <Link
        href={V2_ROUTES.HR_CALENDAR}
        className="shrink-0 rounded font-medium text-[#0063D6] transition-colors hover:text-[#004FA8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
      >
        View calendar
      </Link>
      <button
        type="button"
        aria-label="Dismiss for today"
        onClick={() => { localStorage.setItem(DISMISS_KEY, today); setLeaves([]); }}
        className="shrink-0 inline-flex size-6 items-center justify-center rounded text-[#5F6A88] transition-colors hover:bg-[#DCEBFD] hover:text-[#0B1533] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40"
      >
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
