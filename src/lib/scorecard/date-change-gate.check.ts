// Task 514 — pure-logic check for src/lib/scorecard/date-change-gate.ts. Run: npx tsx src/lib/scorecard/date-change-gate.check.ts
import { committedOrBaseline, dateMove, footerKind, isCommittableDate, isLate, manilaToday, needsReason, shiftLabel } from "./date-change-gate";

let failed = 0, n = 0;
function t(name: string, got: unknown, want: unknown) {
  n++;
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failed++; console.error(`FAIL ${name}: got ${g}, want ${w}`); }
}

// move kinds
t("same", dateMove("2027-02-03", "2027-02-03"), "same");
t("both empty = same", dateMove(null, ""), "same");
t("first date", dateMove(null, "2027-02-03"), "first");
t("first date from empty string", dateMove("", "2027-02-03"), "first");
t("later", dateMove("2027-02-03", "2027-02-08"), "later");
t("earlier", dateMove("2027-02-08", "2027-02-03"), "earlier");
t("cleared", dateMove("2027-02-03", null), "cleared");
t("cleared from empty input", dateMove("2027-02-03", ""), "cleared");
t("timestamps are cut to the date", dateMove("2027-02-03T00:00:00Z", "2027-02-03"), "same");

// when a reason is needed (R12): baseline + later/cleared only
t("later with baseline asks", needsReason("later", "2027-02-03"), true);
t("cleared with baseline asks", needsReason("cleared", "2027-02-03"), true);
t("earlier never asks", needsReason("earlier", "2027-02-03"), false);
t("first never asks", needsReason("first", null), false);
t("later without baseline saves", needsReason("later", null), false);
t("later with blank baseline saves", needsReason("later", ""), false);
t("same never asks", needsReason("same", "2027-02-03"), false);

// commit rule: a full valid date, year 2000+
t("full date commits", isCommittableDate("2027-02-08"), true);
t("empty does not (clearing is a blur/Enter action)", isCommittableDate(""), false);
t("partial year digit-by-digit does not", ["0002-02-08", "0020-02-08", "0202-02-08", "1999-12-31"].map(isCommittableDate), [false, false, false, false]);
t("year 2000 commits", isCommittableDate("2000-01-01"), true);
t("invalid calendar day does not", isCommittableDate("2027-02-31"), false);
t("malformed does not", [isCommittableDate("2027-2-8"), isCommittableDate("27-02-08"), isCommittableDate(null), isCommittableDate(undefined)], [false, false, false, false]);

// late flag (Manila): the deadline day itself is on time
t("manilaToday at 23:30 UTC rolls to the next day", manilaToday(new Date("2027-02-03T23:30:00Z")), "2027-02-04");
t("manilaToday at 15:59 UTC is still today", manilaToday(new Date("2027-02-03T15:59:00Z")), "2027-02-03");
t("on the deadline day: not late", isLate("2027-02-03", "2027-02-03"), false);
t("the day after: late", isLate("2027-02-04", "2027-02-03"), true);
t("before: not late", isLate("2027-02-01", "2027-02-03"), false);
t("no committed date: not late", isLate("2027-02-04", null), false);

// committed fallback
t("committed wins", committedOrBaseline("2027-02-10", "2027-02-03"), "2027-02-10");
t("falls back to the baseline", committedOrBaseline(null, "2027-02-03"), "2027-02-03");
t("neither", committedOrBaseline(null, null), null);

// subject line
t("+5 days", shiftLabel("2027-02-03", "2027-02-08"), "+5 days");
t("+1 day", shiftLabel("2027-02-03", "2027-02-04"), "+1 day");
t("-2 days", shiftLabel("2027-02-08", "2027-02-06"), "-2 days");
t("cleared label", shiftLabel("2027-02-03", null), "no due date");
t("month boundary", shiftLabel("2027-01-30", "2027-02-02"), "+3 days");

// footer sentence (D5)
t("client delay on time -> review", footerKind("client_delay", false), "review");
t("scope change on time -> review", footerKind("scope_change", false), "review");
t("internal -> logged", footerKind("internal", false), "logged");
t("late client delay -> logged", footerKind("client_delay", true), "logged");
t("no reason yet -> none", footerKind(null, false), "none");

if (failed) { console.error(`${failed} of ${n} FAILED`); process.exit(1); }
console.log(`514 date-change gate: all checks passed (${n} cases)`);
