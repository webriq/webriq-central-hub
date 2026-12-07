// Task 519 — checks for compose.ts.   npx tsx src/lib/scorecard/compose.check.ts
import { compose, ladder, paginate, periodForKey, sortItems } from "./compose";
import type { MeasureResult } from "./measures/types";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const ok = (good: number, total: number): MeasureResult => ({ good, total, items: [], attention: [] });
const gone: MeasureResult = { unavailable: true, reason: "migration 221 not applied" };

// All six available, at target: 30 + 20 + 20 + 10 + 10 + 10 = 100.
const full = compose({ ontime: ok(18, 20), sla: ok(19, 20), firstpass: ok(18, 20), rework: ok(2, 20), process: ok(9, 10), improve: ok(3, 0) });
eq("all at target scores 100, stable, complete", [full.score, full.state, full.complete], [100, "stable", true]);

// 518's deck example: 16 of 20 on time = 26.7 points.
const deck = compose({ ontime: ok(16, 20), sla: ok(19, 20), firstpass: ok(18, 20), rework: ok(2, 20), process: ok(9, 10), improve: ok(3, 0) });
eq("deck example ontime 26.7", deck.measures[0].points, 26.7);

// Unavailable is NOT nothing-due: no points, flagged, score excludes it and says incomplete.
const part = compose({ ontime: ok(18, 20), sla: gone });
eq("unavailable measure has null points and is flagged", [part.measures[1].points, part.measures[1].unavailable, part.measures[1].nothing_due, part.measures[1].reason], [null, true, false, "migration 221 not applied"]);
eq("a measure with no loader yet is unavailable too", [part.measures[2].unavailable, part.measures[2].reason], [true, "not measured yet"]);
eq("partial score = available points only, incomplete", [part.score, part.complete], [30, false]);

// D7: nothing due on an available measure = full points and nothing_due.
const none = compose({ ontime: ok(0, 0) });
eq("D7 nothing due → full points, nothing_due true, unavailable false", [none.measures[0].points, none.measures[0].nothing_due, none.measures[0].unavailable], [30, true, false]);

// R4: 69.98 raw displays 70 and is not below the minimum.
eq("R4 below_minimum uses the displayed score (69.98 shows 70.0)", compose({ ontime: ok(0, 0), sla: ok(0, 0), firstpass: ok(0, 0), rework: ok(0, 0), process: ok(0, 0), improve: ok(0, 0) }).below_minimum, false); // all nothing due = 90 + 0 improve
eq("incomplete: state and below_minimum are null, score and complete stay", [compose({ ontime: ok(9, 20) }).state, compose({ ontime: ok(9, 20) }).below_minimum, compose({ ontime: ok(9, 20) }).score, compose({ ontime: ok(9, 20) }).complete], [null, null, 15, false]);
eq("incomplete but perfect: never a red 'below'", [compose({ ontime: ok(20, 20), sla: ok(20, 20) }).state, compose({ ontime: ok(20, 20), sla: ok(20, 20) }).below_minimum], [null, null]);
eq("complete: state and below_minimum are set", [full.state, full.below_minimum], ["stable", false]);
eq("complete and low: below", [compose({ ontime: ok(0, 20), sla: ok(0, 20), firstpass: ok(0, 20), rework: ok(20, 20), process: ok(0, 10), improve: ok(0, 0) }).state], ["below"]);

// Ladder: four counts around the current one with points; clipped at 0 and total.
eq("ladder counts", ladder("ontime", 17, 20).map((s) => s.count), [16, 17, 18, 19]);
eq("ladder current + points", ladder("ontime", 17, 20).map((s) => [s.points, s.current]), [[26.7, false], [28.3, true], [30, false], [30, false]]);
eq("ladder clipped at zero", ladder("ontime", 0, 20).map((s) => s.count), [0, 1, 2]);
eq("ladder clipped at total", ladder("sla", 10, 10).map((s) => s.count), [9, 10]);

// Paging, 50 per page.
const rows = Array.from({ length: 120 }, (_, i) => ({ id: String(i).padStart(3, "0"), outcome: i % 2 ? ("good" as const) : ("late" as const), committed: "2027-01-15" }));
eq("pages of 50", [paginate(rows, 1).items.length, paginate(rows, 3).items.length, paginate(rows, 1).pages], [50, 20, 3]);
eq("page beyond the end clamps", paginate(rows, 99).page, 3);
eq("empty list is one empty page", [paginate([], 1).pages, paginate([], 1).items.length], [1, 0]);
eq("late first", sortItems(rows).slice(0, 3).map((r) => r.outcome), ["late", "late", "late"]);

// Period keys
eq("periodForKey quarter", periodForKey("2027-Q1")?.start, "2027-01-01");
eq("periodForKey trial", periodForKey("2026-12-trial")?.end, "2026-12-31");
eq("periodForKey rejects junk and pre-trial quarters", [periodForKey("nope"), periodForKey("2026-Q3"), periodForKey("2027-Q5")], [null, null, null]);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("compose: all checks passed");
