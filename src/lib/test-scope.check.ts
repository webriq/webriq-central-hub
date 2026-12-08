// Task 581 — the test scope fails closed.   npx tsx src/lib/test-scope.check.ts
import assert from "node:assert/strict";
import { flagsAppliedFromProbe, testScopeFrom, TestScopeError } from "./test-recipients";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

ok("both reads ok → the ids", () => {
  assert.deepEqual(testScopeFrom({ data: [{ id: "p1" }], error: null }, { data: [{ customer_id: "WRQ-CLIENT-0001" }], error: null }), { projectIds: ["p1"], customerIds: ["WRQ-CLIENT-0001"] });
  assert.deepEqual(testScopeFrom({ data: null, error: null }, { data: [], error: null }), { projectIds: [], customerIds: [] });
});
ok("project read error → TestScopeError (never an empty scope)", () => {
  assert.throws(() => testScopeFrom({ data: null, error: { message: "timeout" } }, { data: [], error: null }), (e) => e instanceof TestScopeError && /test projects: timeout/.test(e.message));
});
ok("customer read error → TestScopeError", () => {
  assert.throws(() => testScopeFrom({ data: [], error: null }, { data: null, error: { message: "boom" } }), TestScopeError);
});
ok("probe: missing column (42703 / PGRST204) means migration 181 not applied", () => {
  assert.equal(flagsAppliedFromProbe({ code: "42703" }), false);
  assert.equal(flagsAppliedFromProbe({ code: "PGRST204" }), false);
  assert.equal(flagsAppliedFromProbe(null), true);
});
ok("probe: any other error throws (loadTestScope wraps it as TestScopeError)", () => {
  assert.throws(() => flagsAppliedFromProbe({ code: "57014" }));
  assert.throws(() => flagsAppliedFromProbe({}));
});

console.log(`\n${n} checks passed`);
