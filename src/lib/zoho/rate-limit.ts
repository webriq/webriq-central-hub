// Task 610 — Zoho 429 handling shared by fetchZohoWithRetry (Projects/Desk/WorkDrive) and the Zoho Mail client.
// A short Retry-After is a burst limit: wait and retry once. A long one (Desk answers ~3–4 h when the org's
// daily API credits run out) must never be slept inside a request: Vercel kills the function at 300 s and the
// run never reports anything. Callers get a typed signal instead and stop the run with cursors unchanged.

/** Longest Retry-After (seconds) worth waiting for inside a request. */
export const ZOHO_MAX_INLINE_RETRY_AFTER_S = 30;
/** Used when Zoho sends a 429 without a usable Retry-After (the old behaviour also assumed 5 s). */
export const ZOHO_DEFAULT_RETRY_AFTER_S = 5;

export type ZohoRateLimit = { retryAfterSeconds: number; until: string };

/** Retry-After as seconds: delta-seconds or an HTTP date. Missing or unparsable → the 5 s default. */
export function parseRetryAfter(header: string | null, nowMs = Date.now()): number {
  const raw = (header ?? "").trim();
  if (!raw) return ZOHO_DEFAULT_RETRY_AFTER_S;
  if (/^\d+$/.test(raw)) return Number(raw);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - nowMs) / 1000));
  return ZOHO_DEFAULT_RETRY_AFTER_S;
}

export function shouldWaitInline(retryAfterSeconds: number): boolean {
  return retryAfterSeconds <= ZOHO_MAX_INLINE_RETRY_AFTER_S;
}

export function rateLimitFrom(retryAfterSeconds: number, nowMs = Date.now()): ZohoRateLimit {
  return { retryAfterSeconds, until: new Date(nowMs + retryAfterSeconds * 1000).toISOString() };
}

/** Thrown by the Desk helpers (fetchDeskPage and everything built on it) on a long 429. Every catch on a
 *  cursor path must rethrow it (`if (isZohoRateLimited(e)) throw e;`), never count it as one failed item. */
export class ZohoRateLimitedError extends Error {
  readonly retryAfterSeconds: number;
  readonly until: string;
  constructor(label: string, limit: ZohoRateLimit) {
    super(`[${label}] Zoho API limit reached; retry after ${limit.retryAfterSeconds}s (until ${limit.until})`);
    this.name = "ZohoRateLimitedError";
    this.retryAfterSeconds = limit.retryAfterSeconds;
    this.until = limit.until;
  }
}

export function isZohoRateLimited(e: unknown): e is ZohoRateLimitedError {
  return e instanceof ZohoRateLimitedError;
}

/** "16:02" in Manila time, for the staff alert. */
export function manilaClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}
