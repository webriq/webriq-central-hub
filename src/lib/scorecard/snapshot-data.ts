import { adminClient } from "@/lib/supabase/admin";
import { raise } from "./paginate";
import type { MeasureKey } from "./score";
import type { SnapshotRow } from "./snapshot";

// Task 529 — scorecard_snapshots reads and writes (migration 227). adminClient: the cron is the only writer (service_role; the table has
// no write grant for sessions) and the reads are team-wide (R19), allowed in src/lib/scorecard/**. A missing table (migration not
// applied) surfaces as MeasureUnavailable through raise(); callers treat it as "no snapshot".

const TABLE = "scorecard_snapshots";
type Stored = { measure: MeasureKey | "team"; good: number | string | null; total: number | string | null; points: number | string; complete: boolean | null; created_at: string };

/** Upsert one day's rows and drop that day's rows for measures that are no longer measured (O2; day rows are never frozen). */
export async function writeDayRows(rows: SnapshotRow[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await adminClient.from(TABLE).upsert(rows, { onConflict: "period_type,period,measure" });
  if (error) raise(error, "scorecard_snapshots upsert");
  const keep = rows.map((r) => r.measure);
  const { error: delError } = await adminClient
    .from(TABLE)
    .delete()
    .eq("period_type", "day")
    .eq("period", rows[0].period)
    .not("measure", "in", `(${keep.join(",")})`);
  if (delError) raise(delError, "scorecard_snapshots stale day rows");
}

/** True when the day's team row is already written (a session-triggered run then leaves the day alone). */
export async function hasDayRow(date: string): Promise<boolean> {
  const { data, error } = await adminClient.from(TABLE).select("id").eq("period_type", "day").eq("period", date).eq("measure", "team").limit(1);
  if (error) raise(error, "scorecard_snapshots day lookup");
  return (data?.length ?? 0) > 0;
}

/** True when the quarter already has frozen rows (its team row is written in the same statement as the rest). */
export async function hasFrozenQuarter(quarterKey: string): Promise<boolean> {
  const { data, error } = await adminClient.from(TABLE).select("id").eq("period_type", "quarter").eq("quarter", quarterKey).eq("measure", "team").limit(1);
  if (error) raise(error, "scorecard_snapshots frozen lookup");
  return (data?.length ?? 0) > 0;
}

/** Insert a quarter's frozen rows in ONE statement; an existing row is never overwritten (ON CONFLICT DO NOTHING). */
export async function insertFrozenQuarter(rows: SnapshotRow[]): Promise<void> {
  const { error } = await adminClient.from(TABLE).upsert(rows, { onConflict: "period_type,period,measure", ignoreDuplicates: true });
  if (error) raise(error, "scorecard_snapshots freeze");
}

export type FrozenQuarter = { rows: Stored[]; frozen_at: string };

/** A quarter's frozen rows, or null when it has none. */
export async function loadFrozenQuarter(quarterKey: string): Promise<FrozenQuarter | null> {
  const { data, error } = await adminClient
    .from(TABLE)
    .select("measure, good, total, points, complete, created_at")
    .eq("period_type", "quarter")
    .eq("quarter", quarterKey)
    .eq("frozen", true);
  if (error) raise(error, "scorecard_snapshots frozen read");
  const rows = (data ?? []) as Stored[];
  const team = rows.find((r) => r.measure === "team");
  return team ? { rows, frozen_at: team.created_at } : null;
}

/** The latest `day` team row of a period strictly before `beforeDate` (Manila), for "since yesterday". */
export async function latestTeamDayBefore(periodKey: string, beforeDate: string): Promise<{ points: number; complete: boolean | null; period: string } | null> {
  const { data, error } = await adminClient
    .from(TABLE)
    .select("points, complete, period")
    .eq("period_type", "day")
    .eq("quarter", periodKey)
    .eq("measure", "team")
    .lt("period", beforeDate)
    .order("period", { ascending: false })
    .limit(1);
  if (error) raise(error, "scorecard_snapshots latest day");
  const r = data?.[0] as { points: number | string; complete: boolean | null; period: string } | undefined;
  return r ? { points: Number(r.points), complete: r.complete, period: r.period } : null;
}
