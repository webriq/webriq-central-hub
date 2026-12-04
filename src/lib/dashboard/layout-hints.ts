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

// The greeting block fades after 3 minutes of a browser session (use-greeting.ts). A session cookie
// (no max-age) mirrors "already faded" so the server doesn't reserve space for a greeting that will
// collapse right after mount. `hidden=false` clears it.
export function setGreetingHiddenCookie(hidden: boolean) {
  document.cookie = hidden
    ? `${GREETING_HIDDEN_COOKIE}=1; path=/; samesite=lax`
    : `${GREETING_HIDDEN_COOKIE}=; path=/; max-age=0; samesite=lax`;
}
