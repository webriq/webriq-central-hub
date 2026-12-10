// Task 610 — the per-ticket loop shared by the Desk poll's search and created passes, kept free of I/O so
// _docs/task/610-zoho-desk-429.check.ts can prove the cursor rule: a ticket that fails for its own reasons is
// skipped (the cursor moves past it, as before), but a Zoho rate limit stops the pass BEFORE the cursor moves,
// so that ticket and everything after it are offered again on the next run.
import { isZohoRateLimited, type ZohoRateLimit } from "@/lib/zoho/rate-limit";

/** "stop" ends the pass without advancing past this item (e.g. a failed Get Ticket in the created pass). */
export type StepOutcome = "done" | "stop";

export type WalkResult = {
  processed: number;
  failed: number;
  budgetHit: boolean;
  stopped: boolean;
  rateLimited: ZohoRateLimit | null;
};

export async function walkCandidates<T>(
  items: T[],
  deps: {
    shouldStop: () => boolean;
    process: (item: T) => Promise<StepOutcome>;
    advance: (item: T) => Promise<void>;
    onError: (item: T, e: unknown) => void;
  }
): Promise<WalkResult> {
  const out: WalkResult = { processed: 0, failed: 0, budgetHit: false, stopped: false, rateLimited: null };
  for (const item of items) {
    if (deps.shouldStop()) {
      out.budgetHit = true;
      break;
    }
    let outcome: StepOutcome = "done";
    try {
      outcome = await deps.process(item);
      if (outcome === "done") out.processed++;
    } catch (e) {
      if (isZohoRateLimited(e)) {
        out.rateLimited = { retryAfterSeconds: e.retryAfterSeconds, until: e.until };
        return out; // no advance: this ticket is retried after the reset
      }
      out.failed++;
      deps.onError(item, e);
    }
    if (outcome === "stop") {
      out.stopped = true;
      break;
    }
    await deps.advance(item);
  }
  return out;
}

/** Task 610 QA — the created pass's Get Ticket step: any error other than a rate limit (network, a bad JSON body) means "stop the
 *  pass without advancing", like a non-OK answer, so the ticket is checked again next run. A rate limit is rethrown for walkCandidates. */
export async function loadOrStop<T>(load: () => Promise<T | "stop">, onError: (e: unknown) => void): Promise<T | "stop"> {
  try {
    return await load();
  } catch (e) {
    if (isZohoRateLimited(e)) throw e;
    onError(e);
    return "stop";
  }
}

/** Alert once per limit episode: only when no earlier alert's `until` is still in the future. Retry-After
 *  counts down towards the same reset, so comparing for equality would re-alert every run. */
export function rateLimitAlertDue(storedUntil: string | null, nowMs: number): boolean {
  if (!storedUntil) return true;
  const until = Date.parse(storedUntil);
  return !Number.isFinite(until) || until <= nowMs;
}
