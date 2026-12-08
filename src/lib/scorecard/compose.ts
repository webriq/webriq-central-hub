// Task 519 — pure composition of the overview from the six measure results (no server imports, run by compose.check.ts).
// 521 consumes the shapes below; "unavailable" means NOT MEASURED YET and must be shown differently from "nothing due" (D7).
import { MEASURES, displayPoints, isBelow70, points, stateOf, teamScore, periodFor, type MeasureKey, type Period, type ScoreState } from "./score";
import type { MeasureItem, MeasureResult } from "./measures/types";

export type OverviewMeasure = {
  key: MeasureKey;
  name: string;
  weight: number;
  /** Displayed points (one decimal); null when unavailable. */
  points: number | null;
  numerator: number | null;
  denominator: number | null;
  target: number;
  /** D7: nothing was due, so the measure earns full points. Only true for an AVAILABLE measure with a zero denominator. */
  nothing_due: boolean;
  /** Not measured yet (migration or loader missing). Different from nothing_due. */
  unavailable: boolean;
  reason?: string;
};

export type Composed = {
  measures: OverviewMeasure[];
  /** Sum of the AVAILABLE measures' points (R4: unrounded sum, rounded once). `complete` is false while any measure is unavailable, and then state and below_minimum are null. */
  score: number;
  /** null while `complete` is false: a partial sum must not read as "below 70". */
  state: ScoreState | null;
  below_minimum: boolean | null;
  complete: boolean;
};

export function compose(results: Partial<Record<MeasureKey, MeasureResult>>): Composed {
  const raw: number[] = [];
  const measures = MEASURES.map((m): OverviewMeasure => {
    const r = results[m.key];
    const base = { key: m.key, name: m.label, weight: m.weight, target: m.target };
    if (!r || r.unavailable) {
      return { ...base, points: null, numerator: null, denominator: null, nothing_due: false, unavailable: true, reason: r?.reason ?? "not measured yet" };
    }
    const p = points(m.key, r.good, r.total);
    raw.push(p.points);
    return { ...base, points: displayPoints(p.points), numerator: r.good, denominator: r.total, nothing_due: p.nothingDue, unavailable: false };
  });
  const score = teamScore(raw);
  const complete = measures.every((m) => !m.unavailable);
  return { measures, score, state: complete ? stateOf(score) : null, below_minimum: complete ? isBelow70(score) : null, complete };
}

// ── measures/[key]: ladder and paging ────────────────────────────────────────────────────────────────────────────────

export type LadderStep = { count: number; points: number; current: boolean };

/** Four counts around the current one (one below, the current, two above), clipped to 0..total, with the points each would earn. */
export function ladder(key: MeasureKey, good: number, total: number): LadderStep[] {
  const counts = [good - 1, good, good + 1, good + 2].filter((c) => c >= 0 && (key === "improve" || c <= total));
  return counts.map((count) => ({ count, points: displayPoints(points(key, count, total).points), current: count === good }));
}

export const ITEMS_PER_PAGE = 50;

/** Late / missed first, then by committed date, then id (stable). */
export function sortItems<T extends Pick<MeasureItem, "outcome" | "committed" | "id">>(items: T[]): T[] {
  const bad = (i: T) => (i.outcome === "late" || i.outcome === "missed" ? 0 : 1);
  return [...items].sort((a, b) => bad(a) - bad(b) || (a.committed ?? "").localeCompare(b.committed ?? "") || a.id.localeCompare(b.id));
}

export function paginate<T>(items: T[], page: number, size = ITEMS_PER_PAGE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  return { items: items.slice((p - 1) * size, p * size), page: p, pages };
}

/** "2027-Q1" or "2026-12-trial" → its Period, or null when the key is not a scored period. */
export function periodForKey(key: string): Period | null {
  const q = /^(\d{4})-Q([1-4])$/.exec(key);
  const date = q ? `${q[1]}-${String((Number(q[2]) - 1) * 3 + 2).padStart(2, "0")}-15` : key === "2026-12-trial" ? "2026-12-15" : null;
  if (!date) return null;
  const p = periodFor(new Date(`${date}T12:00:00+08:00`));
  return p.kind !== "none" && p.key === key ? p : null;
}
