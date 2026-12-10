// Task 578 — pure rules for picking a past quarter on the Team Performance overview, and the Exceptions page's D15 line. No server imports:
// run by overview-view.check.ts and exceptions-view.check.ts.
import { quarterOf } from "./quarter";

/** A frozen quarter (scorecard_snapshots, period_type 'quarter', frozen) and when it froze. */
export type FrozenMark = { quarter: string; frozen_at: string };

export type QuarterPlan =
  | { mode: "live" }
  | { mode: "frozen"; key: string; frozen_at: string }
  | { mode: "reject"; status: 400 | 404; error: string };

/**
 * GET /api/performance/overview?quarter= — which card to serve. No key, or today's period: live, as before. A key that is not a scored
 * period: 400. Any other key must be a FROZEN quarter (served from its frozen rows, never recomputed); a future quarter, the trial or a past
 * quarter that hasn't frozen yet is 404.
 */
export function planOverviewQuarter(asked: string | null, currentKey: string | null, isKnown: (key: string) => boolean, frozen: readonly FrozenMark[]): QuarterPlan {
  if (asked === null || asked === "" || asked === currentKey) return { mode: "live" };
  if (!isKnown(asked)) return { mode: "reject", status: 400, error: "Unknown quarter" };
  const mark = frozen.find((f) => f.quarter === asked);
  if (!mark) return { mode: "reject", status: 404, error: "That quarter isn't final yet, so there is no frozen score to show" };
  return { mode: "frozen", key: asked, frozen_at: mark.frozen_at };
}

/**
 * D15 (task 578 item 2) — an approval that came after the item's quarter froze: the frozen score counted the item late and can't change, so
 * the excuse counts in no quarter. Only `approve` (acknowledge / reject give the result the frozen score already used). The item's quarter is
 * the one its committed date fell in while the change was undecided: the deadline in force, else the change's old date. null = no line.
 */
export function approvedAfterFreeze(
  r: { decision: string | null; approved_at: string | null; deadline_in_force: string | null; old_date: string | null },
  frozen: readonly FrozenMark[],
): { quarter: string } | null {
  if (r.decision !== "approve" || !r.approved_at) return null;
  const date = r.deadline_in_force ?? r.old_date;
  const q = date && /^\d{4}-\d{2}-\d{2}$/.test(date.slice(0, 10)) ? quarterOf(date.slice(0, 10)) : null;
  const mark = q ? frozen.find((f) => f.quarter === q) : undefined;
  if (!mark) return null;
  return Date.parse(r.approved_at) > Date.parse(mark.frozen_at) ? { quarter: mark.quarter } : null;
}
