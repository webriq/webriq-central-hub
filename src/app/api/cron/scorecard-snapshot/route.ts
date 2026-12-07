import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { computeScorecard, REGISTERED_MEASURES } from "@/lib/scorecard/overview";
import { loadHolidaySet } from "@/lib/scorecard/measures/data";
import { MeasureUnavailable } from "@/lib/scorecard/paginate";
import { manilaDate } from "@/lib/scorecard/deadline";
import { freezeBlockers, planRun, rowsFrom } from "@/lib/scorecard/snapshot";
import { hasDayRow, hasFrozenQuarter, insertFrozenQuarter, writeDayRows } from "@/lib/scorecard/snapshot-data";

// POST /api/cron/scorecard-snapshot (task 529). pg_cron calls it at 00:05 Asia/Manila (16:05 UTC) with x-cron-secret
// (supabase/manual/227b_scorecard_snapshot_cron.sql, Vault URL + secret); an admin / super_admin / pm session may also run it
// (authorizeCronOrStaff: a client or developer session may not).
//  1. Day row: the Manila day that just ended, computed live through 519's loaders WITHOUT the 5-minute cache; one row per measured
//     measure + `team` (O2: an unavailable measure gets none). The December 2026 trial writes rows with quarter '2026-12-trial' (R18).
//     A SESSION-triggered run leaves an already-written day alone: later in the day the live numbers include today's work, and
//     overwriting yesterday's row with them would flatten "since yesterday". The cron (00:05) always upserts.
//  2. Freeze (D15): every quarter from 2027-Q1 whose window closed (5 business days after its end, hr_holidays skipped) and that has no
//     frozen rows yet gets its `quarter` rows, frozen. Exceptions still pending at that moment count as not approved: the freeze simply
//     computes now. A frozen row is never overwritten (ON CONFLICT DO NOTHING + migration 227's trigger). Missed runs catch up.
//     The freeze WAITS (and is retried the next night) while a measure that has a loader comes back unavailable: a frozen quarter can
//     never be corrected. A measure with no loader yet (process until 525) does not block it and is frozen as "not measured".
// Idempotent: a second run the same day writes the same day rows and skips frozen quarters. Writes use adminClient (cron only).
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;

  const now = new Date();
  try {
    const today = manilaDate(now.toISOString());
    const holidays = [...(await loadHolidaySet("2027-01-01", today > "2027-01-01" ? today : "2027-01-01"))];
    const plan = planRun(now, holidays);

    let day: { date: string; period: string; rows: number } | { date: string; skipped: string } | null = null;
    if (plan.day && !auth.isCron && (await hasDayRow(plan.day.date))) {
      day = { date: plan.day.date, skipped: "already written (session run)" };
    } else if (plan.day) {
      const card = await computeScorecard(plan.day.period);
      const rows = rowsFrom(card.results, { period_type: "day", period: plan.day.date, quarter: plan.day.period.key });
      await writeDayRows(rows);
      day = { date: plan.day.date, period: plan.day.period.key, rows: rows.length };
    }

    const frozen: string[] = [];
    const deferred: { quarter: string; unavailable: string[] }[] = [];
    for (const q of plan.freeze) {
      if (await hasFrozenQuarter(q.key)) continue;
      const card = await computeScorecard(q);
      const blockers = freezeBlockers(card.results, REGISTERED_MEASURES);
      if (blockers.length) {
        deferred.push({ quarter: q.key, unavailable: blockers });
        console.error(`[cron/scorecard-snapshot] freeze of ${q.key} deferred: unavailable ${blockers.join(", ")}`);
        continue;
      }
      await insertFrozenQuarter(rowsFrom(card.results, { period_type: "quarter", period: q.start, quarter: q.key }));
      frozen.push(q.key);
    }

    const summary = { ok: true, ran_at: now.toISOString(), trigger: auth.isCron ? "cron" : "session", day, frozen, deferred };
    console.log("[cron/scorecard-snapshot]", JSON.stringify(summary));
    return NextResponse.json(summary);
  } catch (err) {
    if (err instanceof MeasureUnavailable) {
      return NextResponse.json({ error: "Snapshots are not available yet (migration 227 not applied)", unavailable: true }, { status: 503 });
    }
    console.error("[cron/scorecard-snapshot] run failed:", err);
    return NextResponse.json({ error: "Snapshot failed" }, { status: 500 });
  }
}
