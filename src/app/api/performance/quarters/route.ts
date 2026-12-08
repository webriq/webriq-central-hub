import { NextRequest, NextResponse } from "next/server";
import { compose, periodForKey } from "@/lib/scorecard/compose";
import { guardPerformance } from "@/lib/scorecard/guard";
import { getScorecard } from "@/lib/scorecard/overview";
import { scoreUnavailable } from "@/lib/scorecard/score-error";
import { loadHolidaySet } from "@/lib/scorecard/measures/data";
import { manilaDate } from "@/lib/scorecard/deadline";
import { quarterPhase, type Period } from "@/lib/scorecard/score";

// GET /api/performance/quarters?year=2027 (task 529; 530's shape) → { year, quarters: [{ key, label, ends_on, phase, provisional_until, week,
// score, state, complete, frozen, measures: [{ key, weight, points }] }] }. Guarded by nav.team_performance.
//  * final quarters come from their frozen snapshot rows (score null while the freeze hasn't run yet);
//  * the in-progress or provisional quarter comes from 519's live overview (the 5-minute cache);
//  * a quarter that hasn't started is `not_started` with no score.
// R18: the December 2026 trial and Q4 2026 are never returned (a year before 2027 answers quarters: []). D8: scores only.
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const now = new Date();
  const today = manilaDate(now.toISOString());
  const yearParam = req.nextUrl.searchParams.get("year");
  const year = yearParam === null ? +today.slice(0, 4) : /^\d{4}$/.test(yearParam) ? +yearParam : NaN;
  if (!Number.isFinite(year)) return NextResponse.json({ error: "year must be YYYY" }, { status: 400 });
  if (year < 2027) return NextResponse.json({ year, quarters: [] });

  const holidays = [...(await loadHolidaySet(`${year}-01-01`, today > `${year}-12-31` ? today : `${year}-12-31`).catch(() => new Set<string>()))];
  try {
    return NextResponse.json({ year, quarters: await quarterRows(year, today, now, holidays) });
  } catch (e) {
    return scoreUnavailable("api/performance/quarters", e);
  }
}

async function quarterRows(year: number, today: string, now: Date, holidays: string[]) {
  return Promise.all(
    [1, 2, 3, 4].map(async (n) => {
      const p = periodForKey(`${year}-Q${n}`) as Period;
      const base = { key: p.key, label: p.label, ends_on: p.end };
      if (today < p.start) {
        return { ...base, phase: "not_started" as const, provisional_until: null, week: null, score: null, state: null, complete: false, frozen: false, measures: [] };
      }
      const phase = quarterPhase(p, now, holidays);
      const card = await getScorecard(p, now);
      if (!card) {
        return { ...base, phase: phase.phase, provisional_until: phase.provisional_until, week: phase.week, score: null, state: null, complete: false, frozen: false, measures: [] };
      }
      const composed = compose(card.results);
      return {
        ...base,
        phase: phase.phase,
        provisional_until: phase.provisional_until,
        week: phase.week,
        score: composed.score,
        state: composed.state,
        complete: composed.complete,
        frozen: phase.phase === "final",
        measures: composed.measures.map((m) => ({ key: m.key, weight: m.weight, points: m.points })),
      };
    }),
  );
}
