import { NextResponse } from "next/server";
import { compose } from "@/lib/scorecard/compose";
import { guardPerformance } from "@/lib/scorecard/guard";
import { getScorecard } from "@/lib/scorecard/overview";
import { scoreUnavailable } from "@/lib/scorecard/score-error";
import { manilaDate } from "@/lib/scorecard/deadline";
import { deltaOf } from "@/lib/scorecard/snapshot";
import { latestTeamDayBefore } from "@/lib/scorecard/snapshot-data";
import { periodFor } from "@/lib/scorecard/score";
import { limitAttention, viewerProjectFilter } from "@/lib/scorecard/visibility";
import type { AttentionCandidate } from "@/lib/scorecard/measures/types";

const ATTENTION_MAX = 20;
// Order of the loader rows: holds with no reason, unconfirmed kickoffs, then R8 flags. They carry no risk level (level null);
// escalated items with a level come from GET /api/performance/escalations and the page lists them first (task 581, mergeAttention).
const KIND_ORDER = { hold_without_reason: 0, kickoff_unconfirmed: 1, r8_flag: 2 } as const;

// GET /api/performance/overview (task 519; shape agreed with 521). Today's period score for all six measures, cached 5 minutes.
// The score, every count and `decisions` are team-wide and identical for every viewer (R19); only the `attention` ROWS are limited to
// projects the caller can open, with `hidden_count` for the rest.
// `measures[].unavailable` = NOT MEASURED YET (a migration or loader is missing). It is different from `nothing_due` (D7: nothing was due,
// full points). While any measure is unavailable the score is the sum of the measured ones and `complete` is false: show it as partial.
// `delta` (task 529) = the live team score minus the latest earlier daily snapshot of the same period ("since yesterday"). null on a period's
// first day (`quarter.new_day`: show "New quarter"), before the first snapshot, when the completeness changed since that snapshot (a measure
// became measured), and for a frozen quarter.
export async function GET() {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const period = periodFor(new Date());
  let card: Awaited<ReturnType<typeof getScorecard>>;
  try {
    card = await getScorecard(period);
  } catch (e) {
    return scoreUnavailable("api/performance/overview", e); // task 581: JSON 503, the page shows its failed state
  }
  if (!card) return NextResponse.json({ computed_at: new Date().toISOString(), quarter: null, score: null, state: null, complete: false, delta: null, measures: [], attention: [], hidden_count: 0, decisions: null });

  const composed = compose(card.results);
  const delta = card.period.newQuarterDay || card.phase.phase === "final" ? null : await sinceYesterday(card.period.key, composed.score, composed.complete);
  const candidates: AttentionCandidate[] = Object.values(card.results).flatMap((r) => (r && !r.unavailable ? r.attention : []));
  candidates.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.due ?? "").localeCompare(b.due ?? "") || a.id.localeCompare(b.id));
  const limited = limitAttention(candidates, await viewerProjectFilter(guard.userId, guard.role));

  return NextResponse.json({
    computed_at: card.computed_at,
    quarter: {
      key: card.period.key, label: card.period.label, ends_on: card.period.end, new_day: card.period.newQuarterDay,
      week: card.phase.week, weeks: card.phase.weeks, days_left: card.phase.days_left, phase: card.phase.phase, provisional_until: card.phase.provisional_until,
    },
    score: composed.score,
    state: composed.state,
    below_minimum: composed.below_minimum,
    complete: composed.complete,
    delta,
    measures: composed.measures,
    // `level` is always null here: loader rows have no risk level (escalated rows come from /api/performance/escalations).
    attention: limited.rows.slice(0, ATTENTION_MAX).map((r) => ({ level: null, ...r })),
    attention_total: limited.rows.length,
    // Task 587: the same rows counted by kind, so the Needs attention footer can name what the non-escalation rows are.
    attention_by_kind: limited.rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.kind]: (acc[r.kind] ?? 0) + 1 }), {}),
    hidden_count: limited.hidden_count,
    decisions: card.decisions,
  });
}

async function sinceYesterday(periodKey: string, score: number, complete: boolean): Promise<number | null> {
  const prev = await latestTeamDayBefore(periodKey, manilaDate(new Date().toISOString())).catch((e) => {
    console.error("[api/performance/overview] snapshot read failed:", e instanceof Error ? e.message : e);
    return null; // migration 227 not applied, or a read error: no delta rather than a failed overview
  });
  return deltaOf(score, complete, prev);
}
