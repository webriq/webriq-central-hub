import { NextRequest, NextResponse } from "next/server";
import { compose, periodForKey } from "@/lib/scorecard/compose";
import { guardPerformance } from "@/lib/scorecard/guard";
import { frozenScorecard, getScorecard } from "@/lib/scorecard/overview";
import { scoreUnavailable } from "@/lib/scorecard/score-error";
import { manilaDate } from "@/lib/scorecard/deadline";
import { deltaOf } from "@/lib/scorecard/snapshot";
import { frozenQuartersOrNone, latestTeamDayBefore } from "@/lib/scorecard/snapshot-data";
import { planOverviewQuarter } from "@/lib/scorecard/quarter-pick";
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
// Task 578 — `?quarter=`: absent or today's period = live (as before); a frozen quarter is served from its frozen rows only (numbers, no item
// lists, never recomputed); an unknown key is 400 and any other unfrozen key (future, the trial, a past quarter not frozen yet) is 404.
// Every answer carries `today` (Manila), `current` (today's period) and `frozen_quarters` for the picker; a failed frozen-list read = none.
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const now = new Date();
  const today = manilaDate(now.toISOString());
  const live = periodFor(now);
  const frozen = await frozenQuartersOrNone("api/performance/overview");
  const plan = planOverviewQuarter(req.nextUrl.searchParams.get("quarter"), live.kind === "none" ? null : live.key, (k) => !!periodForKey(k), frozen);
  if (plan.mode === "reject") return NextResponse.json({ error: plan.error }, { status: plan.status });
  const picker = {
    today,
    current: live.kind === "none" ? null : { key: live.key, label: live.label },
    frozen_quarters: frozen.map((f) => f.quarter),
  };

  let card: Awaited<ReturnType<typeof getScorecard>>;
  try {
    card = plan.mode === "frozen" ? await frozenScorecard(periodForKey(plan.key)!, now) : await getScorecard(live);
  } catch (e) {
    return scoreUnavailable("api/performance/overview", e); // task 581: JSON 503, the page shows its failed state
  }
  if (!card && plan.mode === "frozen") return NextResponse.json({ error: "That quarter's frozen score is not available" }, { status: 404 });
  if (!card) return NextResponse.json({ computed_at: now.toISOString(), quarter: null, score: null, state: null, complete: false, delta: null, measures: [], attention: [], hidden_count: 0, decisions: null, ...picker });

  const composed = compose(card.results);
  const delta = card.period.newQuarterDay || card.phase.phase === "final" ? null : await sinceYesterday(card.period.key, composed.score, composed.complete);
  const candidates: AttentionCandidate[] = Object.values(card.results).flatMap((r) => (r && !r.unavailable ? r.attention : []));
  candidates.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.due ?? "").localeCompare(b.due ?? "") || a.id.localeCompare(b.id));
  const limited = limitAttention(candidates, await viewerProjectFilter(guard.userId, guard.role));

  return NextResponse.json({
    ...picker,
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
    // Task 578: a frozen quarter's page shows no decisions (they are today's work, not part of the frozen score).
    decisions: plan.mode === "frozen" ? null : card.decisions,
  });
}

async function sinceYesterday(periodKey: string, score: number, complete: boolean): Promise<number | null> {
  const prev = await latestTeamDayBefore(periodKey, manilaDate(new Date().toISOString())).catch((e) => {
    console.error("[api/performance/overview] snapshot read failed:", e instanceof Error ? e.message : e);
    return null; // migration 227 not applied, or a read error: no delta rather than a failed overview
  });
  return deltaOf(score, complete, prev);
}
