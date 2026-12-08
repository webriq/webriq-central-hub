import { adminClient } from "@/lib/supabase/admin";
import { fetchAll, guardUnavailable } from "../paginate";
import type { MeasurePeriod, MeasureResult } from "./types";

// Task 529 — Verified improvements (10 points, 3 a quarter): entries VERIFIED inside the period (verified_at, Manila days), test rows
// (is_test, set by migration 227's trigger) excluded for everyone. { good: verified, total: 3 }: 0 verified = 0 points (518 O1), never
// "nothing due". No item rows here: the register has its own API (GET /api/performance/improvements), and MeasureItem has no
// improvement type. adminClient: team-wide read (R19), allowed in src/lib/scorecard/**.
export const IMPROVEMENTS_TARGET = 3;

export async function loadImprove(period: MeasurePeriod): Promise<MeasureResult> {
  return guardUnavailable(async () => {
    const rows = await fetchAll<{ id: string }>("improvements", (from, to) =>
      adminClient
        .from("improvements")
        .select("id")
        .eq("status", "verified")
        .eq("is_test", false)
        .gte("verified_at", `${period.start}T00:00:00+08:00`)
        .lt("verified_at", nextDayStart(period.end))
        .order("id")
        .range(from, to),
    );
    return { good: rows.length, total: IMPROVEMENTS_TARGET, items: [], attention: [] };
  });
}

/** Midnight Manila at the start of the day after `ymd`, as an ISO timestamp with offset. */
function nextDayStart(ymd: string): string {
  const next = new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return `${next}T00:00:00+08:00`;
}
