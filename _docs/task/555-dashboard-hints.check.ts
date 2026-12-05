// Task 555 (replaces 554's check): pure logic of the dashboard layout-hint cookies.
// Run: npx tsx _docs/task/555-dashboard-hints.check.ts
import {
  GREETING_FADE_MS,
  isGreetingFaded,
  parseGreetingUntil,
  parseProgrammeCount,
  parseTilesHeight,
} from "../../src/lib/dashboard/layout-hints";

const now = Date.now();
const t = (name: string, ok: boolean) => {
  console.log(ok ? "ok  " : "FAIL", name);
  if (!ok) process.exitCode = 1;
};

// Greeting fade-at: shared by the server (isGreetingFaded) and the browser (readGreetingUntil).
t("past 13-digit = faded", isGreetingFaded(String(now - 1000)));
t("future within 3 min = not faded", !isGreetingFaded(String(now + 1000)));
t("far future = ignored", !isGreetingFaded(String(now + 1e11)) && parseGreetingUntil(String(now + 1e11), now) === null);
t("garbage = ignored", ["abc", "1", "", "12345678901234", "-1234567890123", "1e12345678901"].every((v) => parseGreetingUntil(v, now) === null) && parseGreetingUntil(undefined, now) === null);
t("over a year old = ignored", parseGreetingUntil(String(now - 4e10), now) === null);
t("new tab: valid past value gives shownAt = until - 180000", (() => {
  const until = now - 60_000;
  return parseGreetingUntil(String(until), now) === until && until - GREETING_FADE_MS === now - 60_000 - 180_000;
})());
t("new tab: value still in the fade window is accepted", parseGreetingUntil(String(now + GREETING_FADE_MS), now) !== null);

// Programme count: integer only, default 6, cap 100, 0 stays 0.
t("count", parseProgrammeCount("0") === 0 && parseProgrammeCount("39") === 39 && parseProgrammeCount("999") === 100 && parseProgrammeCount("-1") === 6 && parseProgrammeCount("1.5") === 6 && parseProgrammeCount(undefined) === 6);

// Stat-tile row height (one cookie per layout, narrow/wide; each parsed on its own): digits only, 96-600, else null (no reserve).
t("tiles height", parseTilesHeight("139") === 139 && parseTilesHeight("96") === 96 && parseTilesHeight("400") === 400 && parseTilesHeight("512") === 512 && parseTilesHeight("600") === 600);
t("tiles height out of range or bad = null", ["95", "601", "99999", "abc", "13.5", "-139", "", " 139"].every((v) => parseTilesHeight(v) === null) && parseTilesHeight(undefined) === null);
