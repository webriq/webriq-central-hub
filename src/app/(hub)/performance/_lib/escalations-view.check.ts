// Run: npx tsx "src/app/(hub)/performance/_lib/escalations-view.check.ts"
import assert from "node:assert/strict";
import { filterCount, filterParam, channelsText, hiddenEscLine, lastActivityText, ESC_FILTERS } from "./escalations-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const counts = { stale: 3, high_risk: 2, critical: 1, overdue: 4, all_hands: 1 };

ok("filters and counts", () => {
  assert.deepEqual(ESC_FILTERS.map((f) => f.key), ["all", "critical", "overdue", "high_risk", "stale"]);
  assert.equal(filterCount(counts, "all"), 11);
  assert.equal(filterCount(counts, "critical"), 1);
  assert.equal(filterCount(counts, "overdue"), 4);
  assert.equal(filterCount(counts, "high_risk"), 2);
  assert.equal(filterCount(counts, "stale"), 3);
  assert.equal(filterCount(undefined, "all"), 0);
  assert.equal(filterCount({ stale: 2 }, "critical"), 0);
});
ok("query", () => { assert.equal(filterParam("all"), ""); assert.equal(filterParam("high_risk"), "&level=high_risk"); });
ok("text helpers", () => {
  assert.equal(channelsText([]), "Not sent");
  assert.equal(channelsText(["in_app", "email"]), "In-app, Email");
  assert.equal(hiddenEscLine(0), null);
  assert.equal(hiddenEscLine(1), "1 more escalated item from projects you can't open.");
  assert.equal(hiddenEscLine(5), "5 more escalated items from projects you can't open.");
  assert.equal(lastActivityText(null), "—");
  assert.equal(lastActivityText("2027-02-08T02:05:00Z"), "Mon, Feb 8");
});
console.log(`${n} groups passed`);
