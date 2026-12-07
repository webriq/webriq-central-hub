import { unstable_cache } from "next/cache";
import { manilaDate } from "./deadline";
import { loadDecisions, type Decisions } from "./decisions";
import { loadHolidaySet } from "./measures/data";
import { loadTicketFacts } from "./measures/inbox-facts";
import { loadOnTime } from "./measures/ontime";
import { loadSla } from "./measures/sla";
import type { MeasureResult } from "./measures/types";
import { quarterPhase, type MeasureKey, type Period, type QuarterPhase } from "./score";

// Task 519 — the team-wide scorecard for one period, computed once and cached for 5 minutes.
//
// Cache API: `unstable_cache` (revalidate: 300), keyed by the period key. Cache Components (`"use cache"` + cacheLife) is not enabled in
// next.config.ts, and turning it on is an app-wide change, so it is the documented fallback for projects without it
// (node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md). The cached function takes only the period and reads
// nothing from the request (no cookies): the session / permission guard runs in the route, outside it. adminClient is fine inside it
// (R19: team-wide, identical for every viewer). The result is plain JSON (unstable_cache serialises it).
//
// Per-viewer work (item visibility, the permission guard) is NOT cached: it runs on the cached rows afterwards.

export const SCORECARD_CACHE_SECONDS = 300;

export type Scorecard = {
  computed_at: string;
  period: Period;
  phase: QuarterPhase;
  results: Partial<Record<MeasureKey, MeasureResult>>;
  decisions: Decisions;
};

/** The measures that have a loader. 523 (firstpass, rework), 525 (process) and 529 (improve) register here; until then they are "not measured yet". */
const LOADERS: Partial<Record<MeasureKey, (period: Period, now: Date, facts: ReturnType<typeof loadTicketFacts>) => Promise<MeasureResult>>> = {
  ontime: (p, now, facts) => loadOnTime(p, now, facts),
  sla: (p, now, facts) => loadSla(p, now, facts),
};

async function compute(periodKey: string, kind: Period["kind"], start: string, end: string, label: string, newQuarterDay: boolean): Promise<Scorecard> {
  const now = new Date();
  const period: Period = { kind, key: periodKey, label, start, end, newQuarterDay };
  // One pass over the Desk Inbox serves both measures (D2).
  const facts = loadTicketFacts(period, now);
  facts.catch(() => undefined); // each loader awaits it itself; this only prevents an unhandled-rejection warning
  const results: Scorecard["results"] = {};
  await Promise.all(
    (Object.keys(LOADERS) as MeasureKey[]).map(async (k) => {
      results[k] = await LOADERS[k]!(period, now, facts);
    }),
  );
  const holidays = await loadHolidaySet(start, manilaDate(now.toISOString()) > end ? manilaDate(now.toISOString()) : end).catch(() => new Set<string>());
  return { computed_at: now.toISOString(), period, phase: quarterPhase(period, now, [...holidays]), results, decisions: await loadDecisions() };
}

const cached = unstable_cache(compute, ["scorecard-v1"], { revalidate: SCORECARD_CACHE_SECONDS, tags: ["scorecard"] });

/**
 * The scorecard for a period. A FROZEN quarter (phase `final`, D15) is never recomputed: it comes from 529's snapshot rows, which do not
 * exist yet, so it returns null and the route answers 404 "snapshot not available". The current period, the trial month and a quarter
 * still inside its provisional window are computed live.
 */
export async function getScorecard(period: Period, now: Date = new Date()): Promise<Scorecard | null> {
  if (period.kind === "none") return null;
  if (period.kind === "quarter" && manilaDate(now.toISOString()) > period.end) {
    const phase = quarterPhase(period, now);
    if (phase.phase === "final") return null; // 529: read the frozen snapshot here
  }
  return cached(period.key, period.kind, period.start, period.end, period.label, period.newQuarterDay);
}
