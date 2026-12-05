// Task 551: layout hints the dashboard keeps in cookies so the SERVER render already reserves the
// right height (no layout shift when client-only data arrives). A cookie, not localStorage, because
// the server page can read it and the first client render then matches it (no hydration mismatch).
// Both values are used only for placeholder heights, never for access control or anything else.
// No "use client" here on purpose: the server page imports the names and parsers.
export const PROGRAMME_COUNT_COOKIE = "hub-dashboard-programme-count";
export const GREETING_HIDDEN_COOKIE = "hub-dashboard-greeting-hidden";

const DEFAULT_PROGRAMME_COUNT = 6;
const MAX_PROGRAMME_COUNT = 100;

// Integer only, else the default. 0 is the empty state, shown at its own height.
export function parseProgrammeCount(raw: string | undefined): number {
  if (!raw || !/^\d{1,4}$/.test(raw)) return DEFAULT_PROGRAMME_COUNT;
  return Math.min(MAX_PROGRAMME_COUNT, Number(raw));
}

// Browser-only; call from callbacks or effects. Write only after a successful load, never on error.
export function saveProgrammeCount(count: number) {
  const n = Math.min(MAX_PROGRAMME_COUNT, Math.max(0, Math.round(count)));
  document.cookie = `${PROGRAMME_COUNT_COOKIE}=${n}; path=/; max-age=31536000; samesite=lax`;
}

// Task 554: the greeting fades 3 minutes after it is first shown in a browser session
// (use-greeting.ts). The hook mirrors that fade-at time (epoch ms) into a session cookie, and the
// server compares it with now, so a load after the fade never reserves the greeting's height.
export const GREETING_UNTIL_COOKIE = "hub-dashboard-greeting-until";
export const GREETING_FADE_MS = 3 * 60 * 1000;
// Older hint cookies that are no longer used. The hook deletes them if they are still present.
const LEGACY_HINT_COOKIES = ["hub-dashboard-greeting-hidden", "hub-dashboard-late-note-lines", "hub-dashboard-tiles-height"];

// The one parser for the cookie, shared by the server (isGreetingFaded) and the browser
// (readGreetingUntil), so the two cannot disagree. A 13-digit epoch-ms value in
// [now - 1 year, now + 3 min] (a legitimate fade-at is at most "shown just now" + 3 min), else null.
// A bad cookie is ignored, so it can only make the server reserve space, never hide the greeting.
export function parseGreetingUntil(raw: string | undefined, now: number): number | null {
  if (!raw || !/^\d{13}$/.test(raw)) return null;
  const until = Number(raw);
  return until >= now - 365 * 24 * 60 * 60 * 1000 && until <= now + GREETING_FADE_MS ? until : null;
}

// Server side: has the fade already happened?
export function isGreetingFaded(raw: string | undefined): boolean {
  const now = Date.now();
  const until = parseGreetingUntil(raw, now);
  return until !== null && until <= now;
}

// Browser-only. The fade-at time another tab of this browser session stored, or null.
export function readGreetingUntil(now: number): number | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${GREETING_UNTIL_COOKIE}=([^;]*)`));
  return parseGreetingUntil(match?.[1], now);
}

// Browser-only; call from callbacks or effects.
export function setGreetingUntilCookie(untilMs: number) {
  document.cookie = `${GREETING_UNTIL_COOKIE}=${Math.round(untilMs)}; path=/; samesite=lax`;
  for (const name of LEGACY_HINT_COOKIES) {
    document.cookie = `${name}=; path=/; max-age=0; samesite=lax`;
  }
}

// Task 555: the stat-tile row's loaded height in px. The tiles' labels, "of N total" and late names wrap
// differently at every width, and the grid is 2 columns below md (768px) and 4 from md up, so the row
// height differs a lot between the two layouts. One measured height is kept per layout (narrow / wide),
// each as its own cookie, and the server reserves the one that matches the next load. The server cannot
// see the viewport, so it passes both and CSS picks one at the same md breakpoint. Digits only, clamped
// to 96-600, else null (that layout gets no reserve).
export const TILES_HEIGHT_NARROW_COOKIE = "hub-dashboard-tiles-h-narrow";
export const TILES_HEIGHT_WIDE_COOKIE = "hub-dashboard-tiles-h-wide";
export type TilesReserve = { narrow: number | null; wide: number | null };
const TILES_MIN = 96;
const TILES_MAX = 600;

export function parseTilesHeight(raw: string | undefined): number | null {
  if (!raw || !/^\d{2,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= TILES_MIN && n <= TILES_MAX ? n : null;
}

// Browser-only. Call only after a successful load. `wide` = the viewport is at least md (768px).
export function saveTilesHeight(px: number, wide: boolean) {
  const n = Math.min(TILES_MAX, Math.max(TILES_MIN, Math.ceil(px)));
  const name = wide ? TILES_HEIGHT_WIDE_COOKIE : TILES_HEIGHT_NARROW_COOKIE;
  document.cookie = `${name}=${n}; path=/; max-age=31536000; samesite=lax`;
}
