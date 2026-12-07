// Task 529 A1 — `npx tsx src/lib/scorecard/quarter.check.ts`. freezeDate through QA's QUARTER_PHASE_FIXTURES (D15) and quarterOf at Manila
// midnight boundaries. The snapshot plan / rows / delta are checked in snapshot.check.ts.
import { QUARTER_PHASE_FIXTURES } from "../../../_docs/testing/516-score-fixtures";
import { manilaDate } from "./deadline";
import { freezeDate, periodOfDate, quarterOf } from "./quarter";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
}

// freezeDate (D15)
eq("2027-Q1 freezes after Wed Apr 7 (no holidays in Apr 1–7)", freezeDate("2027-Q1"), "2027-04-07");
eq("2027-Q1 freezes after Fri Apr 9 when Apr 1–2 are holidays", freezeDate("2027-Q1", ["2027-04-01", "2027-04-02"]), "2027-04-09");
eq("a holiday outside the window changes nothing", freezeDate("2027-Q1", ["2027-04-12"]), "2027-04-07");
eq("2027-Q2 (ends Wed Jun 30) freezes after Wed Jul 7", freezeDate("2027-Q2"), "2027-07-07");
eq("2027-Q4 (ends Fri Dec 31) freezes after Fri Jan 7 2028", freezeDate("2027-Q4"), "2028-01-07");
eq("the trial is never frozen (R18)", freezeDate("2026-12-trial"), null);
eq("unknown key", freezeDate("2027-Q5"), null);
for (const f of QUARTER_PHASE_FIXTURES.filter((x) => x.provisionalUntil)) {
  eq(`516 fixture ${f.id}`, freezeDate(f.period, f.holidays), f.provisionalUntil);
}

// quarterOf at Manila midnight boundaries (the instant is converted with manilaDate first)
const q = (iso: string) => quarterOf(manilaDate(iso));
eq("2026-11-30T15:59:59Z = Nov 30 23:59:59 Manila: before the trial", q("2026-11-30T15:59:59Z"), null);
eq("2026-11-30T16:00:00Z = Dec 1 00:00 Manila: trial", q("2026-11-30T16:00:00Z"), "2026-12-trial");
eq("2026-12-31T15:59:59Z = Dec 31 23:59:59 Manila: trial", q("2026-12-31T15:59:59Z"), "2026-12-trial");
eq("2026-12-31T16:00:00Z = Jan 1 00:00 Manila: 2027-Q1", q("2026-12-31T16:00:00Z"), "2027-Q1");
eq("2027-03-31T15:59:59Z = Mar 31 23:59:59 Manila: Q1", q("2027-03-31T15:59:59Z"), "2027-Q1");
eq("2027-03-31T16:00:00Z = Apr 1 00:00 Manila: Q2", q("2027-03-31T16:00:00Z"), "2027-Q2");
eq("2027-12-31T16:00:00Z = Jan 1 2028 Manila: 2028-Q1", q("2027-12-31T16:00:00Z"), "2028-Q1");
eq("periodOfDate gives the period bounds", (() => { const p = periodOfDate("2027-05-20"); return [p.key, p.start, p.end]; })(), ["2027-Q2", "2027-04-01", "2027-06-30"]);
eq("periodOfDate before the trial is none", periodOfDate("2026-11-30").kind, "none");

console.log(failed ? `\n${failed} FAILED` : "\nA1 quarter checks: ALL PASS");
process.exit(failed ? 1 : 0);
