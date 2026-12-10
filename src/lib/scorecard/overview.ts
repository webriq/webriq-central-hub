import { unstable_cache } from "next/cache";
import { manilaDate } from "./deadline";
import { loadDecisions, type Decisions } from "./decisions";
import { loadHolidaySet } from "./measures/data";
import { loadTicketFacts } from "./measures/inbox-facts";
import { loadOnTime } from "./measures/ontime";
import { loadProcess } from "./measures/process";
import { loadSla } from "./measures/sla";
import { loadFirstPass } from "./measures/firstpass";
import { loadRework } from "./measures/rework";
import { loadImprove } from "./measures/improve";
import { loadFrozenQuarter } from "./snapshot-data";
import { MeasureUnavailable } from "./paginate";
import type { MeasureResult } from "./measures/types";
import { quarterPhase, SCORECARD_CACHE_SECONDS, type MeasureKey, type Period, type QuarterPhase } from "./score";

// Task 519 — the team-wide scorecard for one period, computed once and cached for 5 minutes.
//
// Cache API: `unstable_cache` (revalidate: 300), keyed by the period key. Cache Components (`"use cache"` + cacheLife) is not enabled in
// next.config.ts, and turning it on is an app-wide change, so it is the documented fallback for projects without it
// (node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md). The cached function takes only the period and reads
// nothing from the request (no cookies): the session / permission guard runs in the route, outside it. adminClient is fine inside it
// (R19: team-wide, identical for every viewer). The result is plain JSON (unstable_cache serialises it).
//
// Per-viewer work (item visibility, the permission guard) is NOT cached: it runs on the cached rows afterwards.

export { SCORECARD_CACHE_SECONDS };

export type Scorecard = {
  computed_at: string;
  period: Period;
  phase: QuarterPhase;
  results: Partial<Record<MeasureKey, MeasureResult>>;
  decisions: Decisions;
};

/** The measures that have a loader. 525 (process) registers here; until then it is "not measured yet". firstpass / rework (523) and improve
 *  were registered by task 529. */
const LOADERS: Partial<Record<MeasureKey, (period: Period, now: Date, facts: ReturnType<typeof loadTicketFacts>) => Promise<MeasureResult>>> = {
  ontime: (p, now, facts) => loadOnTime(p, now, facts),
  sla: (p, now, facts) => loadSla(p, now, facts),
  firstpass: (p) => loadFirstPass(p),
  rework: (p) => loadRework(p),
  improve: (p) => loadImprove(p),
  process: (p, now) => loadProcess(p, now),
};

/** Task 529 — the measures that have a loader (a freeze waits while any of them is unavailable). */
export const REGISTERED_MEASURES = Object.keys(LOADERS) as MeasureKey[];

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
  return { computed_at: now.toISOString(), period, phase: quarterPhase(period, now, [...holidays]), results, decisions: await loadDecisions(period) };
}

// v4 (task 612): the decisions counts follow the project list and gained *_outside. v3 (task 579): the decisions block gained fields, so cached v2 entries are not reused. (v2: firstpass / rework / improve registered, task 529.)
const cached = unstable_cache(compute, ["scorecard-v4"], { revalidate: SCORECARD_CACHE_SECONDS, tags: ["scorecard"] });

/** Task 529 — the same computation WITHOUT the 5-minute cache, for the snapshot cron (it must store fresh numbers). */
export function computeScorecard(period: Period): Promise<Scorecard> {
  return compute(period.key, period.kind, period.start, period.end, period.label, period.newQuarterDay);
}

/**
 * The scorecard for a period. A FROZEN quarter (phase `final`, D15) is never recomputed: it is served from its frozen snapshot rows
 * (task 529; numbers only, no item lists), or null while the freeze has not run yet (the route answers 404 "snapshot not available").
 * The current period, the trial month and a quarter still inside its provisional window are computed live.
 */
export async function getScorecard(period: Period, now: Date = new Date()): Promise<Scorecard | null> {
  if (period.kind === "none") return null;
  if (period.kind === "quarter" && manilaDate(now.toISOString()) > period.end) {
    const phase = quarterPhase(period, now);
    if (phase.phase === "final") {
      const frozen = await frozenScorecard(period, now);
      if (frozen) return frozen;
      // No frozen rows yet. With hr_holidays the D15 window can still be open (a holiday in it moves the freeze later): stay live then.
      const holidays = await loadHolidaySet(period.start, manilaDate(now.toISOString())).catch(() => new Set<string>());
      if (quarterPhase(period, now, [...holidays]).phase === "final") return null;
    }
  }
  return cached(period.key, period.kind, period.start, period.end, period.label, period.newQuarterDay);
}

/** Task 529 — a final quarter from its frozen rows: each measured measure as { good, total } (items are not kept), phase `final`.
 *  Task 578: exported for the overview's ?quarter= (a past quarter is read from these rows only, never through the live fallback). */
export async function frozenScorecard(period: Period, now: Date): Promise<Scorecard | null> {
  const frozen = await loadFrozenQuarter(period.key).catch((e) => {
    if (e instanceof MeasureUnavailable) return null; // migration 227 not applied
    throw e;
  });
  if (!frozen) return null;
  const results: Scorecard["results"] = {};
  for (const r of frozen.rows) {
    if (r.measure === "team") continue;
    results[r.measure] = { good: Number(r.good ?? 0), total: Number(r.total ?? 0), items: [], attention: [] };
  }
  const holidays = await loadHolidaySet(period.start, manilaDate(now.toISOString())).catch(() => new Set<string>());
  return { computed_at: frozen.frozen_at, period, phase: quarterPhase(period, now, [...holidays]), results, decisions: await loadDecisions(period) };
}
