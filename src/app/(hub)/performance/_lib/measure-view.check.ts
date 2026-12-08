// Run: npx tsx "src/app/(hub)/performance/_lib/measure-view.check.ts"
import assert from "node:assert/strict";
import { outcomePill, measureSentence, hiddenLine, isMeasureKey, copyFor } from "./measure-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

ok("sentence: share measure short of target", () => {
  assert.equal(measureSentence({ key: "ontime", weight: 30, points: 26.7, numerator: 16, denominator: 20, target: 0.9, nothing_due: false }),
    "Target is 90% of 20 = 18. We have 16, so 16 ÷ 18 gives 26.7 of 30 points.");
});
ok("sentence: target met", () => {
  assert.equal(measureSentence({ key: "sla", weight: 20, points: 20, numerator: 19, denominator: 20, target: 0.95, nothing_due: false }),
    "Target is 95% of 20 = 19. We have 19, which meets it, so the measure earns full points: 20.0 of 20 points.");
});
ok("sentence: rework over and within the limit", () => {
  assert.equal(measureSentence({ key: "rework", weight: 10, points: 8, numerator: 5, denominator: 40, target: 0.1, nothing_due: false }),
    "Allowed: 10% of 40 = 4. We have 5 reworked, so 4 ÷ 5 gives 8.0 of 10 points.");
  assert.match(measureSentence({ key: "rework", weight: 10, points: 10, numerator: 0, denominator: 40, target: 0.1, nothing_due: false }), /Nothing was reworked/);
  assert.match(measureSentence({ key: "rework", weight: 10, points: 10, numerator: 3, denominator: 40, target: 0.1, nothing_due: false }), /within the limit/);
});
ok("sentence: nothing due and improvements", () => {
  assert.equal(measureSentence({ key: "firstpass", weight: 20, points: 20, numerator: 0, denominator: 0, target: 0.9, nothing_due: true }), "Nothing was due, so the measure earns full points: 20.0 of 20 points.");
  assert.equal(measureSentence({ key: "improve", weight: 10, points: 3.3, numerator: 1, denominator: 0, target: 3, nothing_due: false }), "Target is 3 verified improvements a quarter. We have 1, so 1 ÷ 3 gives 3.3 of 10 points.");
  assert.equal(measureSentence({ key: "improve", weight: 10, points: 10, numerator: 4, denominator: 0, target: 3, nothing_due: false }), "Target is 3 verified improvements a quarter. We have 4, so the measure earns full points: 10.0 of 10 points.");
});
ok("sentence: fractional target count rounds to one decimal", () => {
  assert.match(measureSentence({ key: "sla", weight: 20, points: 19, numerator: 35, denominator: 37, target: 0.95, nothing_due: false }), /95% of 37 = 35\.2\./);
});
ok("sentence: unavailable data gives nothing", () => {
  assert.equal(measureSentence({ key: "ontime", weight: 30, points: null, numerator: undefined, denominator: undefined, target: 0.9 }), "");
});
ok("pills: words for every measure", () => {
  assert.equal(outcomePill("ontime", { outcome: "good", exception_id: null }).text, "On time");
  assert.equal(outcomePill("ontime", { outcome: "late", exception_id: null }).text, "Late");
  assert.equal(outcomePill("sla", { outcome: "met", exception_id: null }).text, "Met");
  assert.equal(outcomePill("sla", { outcome: "missed", exception_id: null }).text, "Missed");
  assert.equal(outcomePill("firstpass", { outcome: "good", exception_id: null }).text, "Accepted");
  assert.equal(outcomePill("firstpass", { outcome: "missed", exception_id: null }).text, "Not accepted");
  assert.equal(outcomePill("rework", { outcome: "missed", exception_id: null }).text, "Reworked");
  assert.equal(outcomePill("rework", { outcome: "good", exception_id: null }).text, "Not reworked");
  assert.equal(outcomePill("process", { outcome: "good", exception_id: null }).text, "Pass");
  assert.equal(outcomePill("process", { outcome: "missed", exception_id: null }).text, "Fail");
});
ok("pills: Excused only for an on-time item moved by an in-force change", () => {
  const e = outcomePill("ontime", { outcome: "good", exception_id: 42 });
  assert.equal(e.text, "Excused");
  assert.equal(e.excusedBy, 42);
  assert.equal(outcomePill("ontime", { outcome: "late", exception_id: 42 }).text, "Late");
  assert.equal(outcomePill("sla", { outcome: "met", exception_id: 42 }).excusedBy, null);
});
ok("hidden line", () => {
  assert.equal(hiddenLine(0), null);
  assert.equal(hiddenLine(undefined), null);
  assert.equal(hiddenLine(1), "1 more item from projects you can't open is counted but not listed.");
  assert.equal(hiddenLine(2), "2 more items from projects you can't open are counted but not listed.");
});
ok("keys and copy", () => {
  assert.ok(isMeasureKey("ontime") && isMeasureKey("improve"));
  assert.ok(!isMeasureKey("spot-checks") && !isMeasureKey("rules") && !isMeasureKey("escalations"));
  assert.ok(copyFor("process")?.notCountedLabel);
  assert.equal(copyFor("nope"), null);
});
console.log(`${n} groups passed`);
