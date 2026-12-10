"use client";

import { useEffect, useState } from "react";
import { addDays, todayInTz } from "@/lib/hr/dates";
import type { CalendarLeave } from "@/lib/hr/types";

// Task 660 — approved leaves between today and `dueDate` (today only without one, capped at the
// calendar route's 100 days). The route answers managers + PMs only; anyone else gets [] (no warning, no leak).
// shortcut: cached per window for the page's lifetime, so a leave approved after the first lookup shows after a reload.
const cache = new Map<string, Promise<CalendarLeave[]>>();

export function leaveWindow(dueDate: string | null | undefined, today = todayInTz()): { from: string; to: string } {
  const due = dueDate?.slice(0, 10) ?? today;
  const max = addDays(today, 99);
  return { from: today, to: due < today ? today : due > max ? max : due };
}

export function useLeavesInWindow(enabled: boolean, dueDate: string | null | undefined): CalendarLeave[] {
  const [leaves, setLeaves] = useState<CalendarLeave[]>([]);
  const { from, to } = leaveWindow(dueDate);
  useEffect(() => {
    if (!enabled) return;
    const key = `${from}|${to}`;
    let req = cache.get(key);
    if (!req) {
      req = fetch(`/api/hr/calendar?from=${from}&to=${to}`)
        .then((r) => (r.ok ? r.json() : { leaves: [] }))
        .then((d: { leaves?: CalendarLeave[] }) => d.leaves ?? [])
        .catch(() => []);
      cache.set(key, req);
    }
    let live = true;
    req.then((l) => { if (live) setLeaves(l); });
    return () => { live = false; };
  }, [enabled, from, to]);
  return leaves;
}
