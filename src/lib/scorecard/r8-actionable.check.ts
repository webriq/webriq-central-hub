// Task 590 — which undated tasks the overview flags: open ones created on or after the cut-off (Manila date). Run: npx tsx src/lib/scorecard/r8-actionable.check.ts
import assert from "node:assert/strict";
import { r8Actionable } from "./ontime";

const START = "2026-12-01";
const t = (status: string, created_at: string | null = "2026-12-10T09:00:00Z") => ({ status, created_at });

for (const s of ["ready_for_qa", "testing_completed", "for_client_approval", "ready_to_merge", "post_live_qa", "closed", "Closed", "done", "DONE", "cancelled"]) {
  assert.equal(r8Actionable(t(s), START), false, `${s} is skipped`);
}
for (const s of ["open", "in_progress", "on_hold", "Open"]) assert.equal(r8Actionable(t(s), START), true, `${s} is kept`);

assert.equal(r8Actionable(t("open", "2026-11-30T09:00:00Z"), START), false, "created before the start");
assert.equal(r8Actionable(t("open", "2026-12-01T09:00:00Z"), START), true, "created on the start day");
// Manila edge: 16:30Z on Nov 30 is 00:30 on Dec 1 in Manila; 15:59Z is 23:59 on Nov 30.
assert.equal(r8Actionable(t("open", "2026-11-30T16:30:00Z"), START), true, "Dec 1 in Manila");
assert.equal(r8Actionable(t("open", "2026-11-30T15:59:00Z"), START), false, "still Nov 30 in Manila");
assert.equal(r8Actionable(t("open", null), START), false, "no created_at");
assert.equal(r8Actionable(t("open", "not a date"), START), false, "unreadable created_at");
// The cut-off is a parameter: a rolling window is a different second argument.
assert.equal(r8Actionable(t("open", "2026-12-10T09:00:00Z"), "2026-12-11"), false);
assert.equal(r8Actionable(t("open", "2026-12-10T09:00:00Z"), "2026-12-10"), true);
console.log("r8-actionable: all checks passed");
