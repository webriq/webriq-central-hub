import { NextRequest, NextResponse } from "next/server";
import { compose, ladder, paginate, periodForKey, sortItems } from "@/lib/scorecard/compose";
import { guardPerformance } from "@/lib/scorecard/guard";
import { getScorecard } from "@/lib/scorecard/overview";
import { scoreUnavailable } from "@/lib/scorecard/score-error";
import { MEASURES, periodFor, type MeasureKey } from "@/lib/scorecard/score";
import { ONTIME_COUNTS_TICKETS } from "@/lib/scorecard/ontime";
import { canSetOverride, overrideApplies } from "@/lib/scorecard/ticket-override";
import { limitItems, viewerProjectFilter } from "@/lib/scorecard/visibility";

// GET /api/performance/measures/[key]?quarter=2027-Q1&page=1 (task 519; shape agreed with 526). One measure's score, ladder and item rows,
// 50 per page. Same guard, cache and test-data rules as the overview. Totals are team-wide; rows are limited to projects the caller can open
// (R19) with `hidden_count`. A frozen quarter (529) is read from its snapshot rows, never recomputed (numbers only: no item rows are kept),
// 404 until its freeze has run. `process` (525) answers `unavailable: true` until its loader registers in overview.ts; `improve` has no item
// rows (the register is GET /api/performance/improvements).
export async function GET(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;

  const { key } = await ctx.params;
  const measure = MEASURES.find((m) => m.key === key);
  if (!measure) return NextResponse.json({ error: "Unknown measure" }, { status: 404 });

  const sp = req.nextUrl.searchParams;
  const quarter = sp.get("quarter");
  const period = quarter ? periodForKey(quarter) : periodFor(new Date());
  if (quarter && !period) return NextResponse.json({ error: "Unknown quarter" }, { status: 400 }); // malformed or not a scored period
  // Before the December 2026 trial there is nothing to score: same answer as the overview (200, quarter null, no measure body).
  if (!period || period.kind === "none") return NextResponse.json({ key: measure.key, quarter: null });
  let card: Awaited<ReturnType<typeof getScorecard>>;
  try {
    card = await getScorecard(period);
  } catch (e) {
    return scoreUnavailable("api/performance/measures", e);
  }
  if (!card) return NextResponse.json({ error: "This quarter is frozen and its snapshot is not available yet" }, { status: 404 });

  const result = card.results[measure.key as MeasureKey];
  if (!result || result.unavailable) {
    return NextResponse.json({ key: measure.key, weight: measure.weight, target: measure.target, unavailable: true, reason: result?.reason ?? "not measured yet", items: [], hidden_count: 0, page: 1, pages: 1 });
  }
  const composed = compose({ [measure.key]: result }).measures.find((m) => m.key === measure.key)!;
  const limited = limitItems(sortItems(result.items), await viewerProjectFilter(guard.userId, guard.role));
  const paged = paginate(limited.items, parseInt(sp.get("page") ?? "1", 10));

  return NextResponse.json({
    key: measure.key, weight: measure.weight, points: composed.points, numerator: result.good, denominator: result.total, target: measure.target,
    nothing_due: composed.nothing_due, unavailable: false, computed_at: card.computed_at,
    ladder: ladder(measure.key, result.good, result.total),
    // task 601: admins get the "Count as Met" control on the trial's ticket rows
    can_override: (measure.key === "sla" || (measure.key === "ontime" && ONTIME_COUNTS_TICKETS)) && overrideApplies(period) && canSetOverride(guard.role), // On-time lists no tickets while task 602's switch is off
    items: paged.items, hidden_count: limited.hidden_count, page: paged.page, pages: paged.pages,
  });
}
