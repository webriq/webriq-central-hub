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
// Task 551's cookie, replaced by the one above. The hook deletes it if it is still present.
const LEGACY_GREETING_HIDDEN_COOKIE = "hub-dashboard-greeting-hidden";

// Digits only (a 13-digit epoch-ms value), already past, and within the last year; else "not faded".
// A far-future value (a legit one is at most now + 3 min) is therefore ignored too, so a bad cookie
// can only make the server reserve the space, never hide the greeting for good.
export function isGreetingFaded(raw: string | undefined): boolean {
  if (!raw || !/^\d{13}$/.test(raw)) return false;
  const until = Number(raw);
  const now = Date.now();
  return until <= now && until > now - 365 * 24 * 60 * 60 * 1000;
}

// Browser-only; call from callbacks or effects.
export function setGreetingUntilCookie(untilMs: number) {
  document.cookie = `${GREETING_UNTIL_COOKIE}=${Math.round(untilMs)}; path=/; samesite=lax`;
  document.cookie = `${LEGACY_GREETING_HIDDEN_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

// Task 554: the Running-late tile's note (company names, 11px) wraps to 0–2 lines once data
// arrives. The line count is remembered so the loading tile reserves exactly that height.
export const LATE_NOTE_LINES_COOKIE = "hub-dashboard-late-note-lines";
export type LateNoteLines = 0 | 1 | 2;

// A single digit 0-2, anything else counts as 0.
export function parseLateNoteLines(raw: string | undefined): LateNoteLines {
  return raw === "1" ? 1 : raw === "2" ? 2 : 0;
}

// Browser-only. Call only after a successful load.
export function saveLateNoteLines(lines: number) {
  const n = Math.min(2, Math.max(0, Math.round(lines)));
  document.cookie = `${LATE_NOTE_LINES_COOKIE}=${n}; path=/; max-age=31536000; samesite=lax`;
}
