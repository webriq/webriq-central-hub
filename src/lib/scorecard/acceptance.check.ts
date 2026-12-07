// Task 523 — pure checks for acceptance.ts (run: npx tsx src/lib/scorecard/acceptance.check.ts)
import {
  ACCEPTANCE_OUTCOME_REQUIRED, firstPassCounts, mustGiveOutcome, parseAcceptance, reworkCounts, type ReviewLite,
} from "./acceptance";

let fails = 0;
function eq(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.error(`FAIL ${name}: got ${g}, want ${w}`); }
}
const r = (outcome: ReviewLite["outcome"], submission_no = 1, return_reason: ReviewLite["return_reason"] = null): ReviewLite => ({ outcome, return_reason, submission_no });

eq("switch is off until the UI ships", ACCEPTANCE_OUTCOME_REQUIRED, false);

// D4: a rework drops both measures
const mix = [r("accepted"), r("accepted_minor"), r("major_correction", 1, "not_as_instructed"), r("major_correction", 1, "client_changed"), r("major_correction", 1, "new_scope")];
eq("first-pass: accepted + accepted_minor over all five first submissions", firstPassCounts(mix), { good: 2, total: 5 });
eq("rework: only not_as_instructed counts as reworked", reworkCounts(mix), { good: 1, total: 5 });
eq("D4: one rework is first-pass ✗ AND rework ✓", [firstPassCounts([r("major_correction", 1, "not_as_instructed")]), reworkCounts([r("major_correction", 1, "not_as_instructed")])], [{ good: 0, total: 1 }, { good: 1, total: 1 }]);
eq("client_changed / new_scope fail first-pass but are not rework", [firstPassCounts([r("major_correction", 1, "client_changed")]), reworkCounts([r("major_correction", 1, "client_changed")])], [{ good: 0, total: 1 }, { good: 0, total: 1 }]);

// new_request is excluded from both
eq("new_request excluded from first-pass", firstPassCounts([r("new_request"), r("accepted")]), { good: 1, total: 1 });
eq("new_request excluded from rework", reworkCounts([r("new_request"), r("accepted")]), { good: 0, total: 1 });
eq("only new_request: nothing to count", [firstPassCounts([r("new_request")]), reworkCounts([r("new_request")])], [{ good: 0, total: 0 }, { good: 0, total: 0 }]);

// first submission only for first-pass; every round for rework
const rounds = [r("major_correction", 1, "not_as_instructed"), r("accepted", 2), r("major_correction", 2, "not_as_instructed"), r("accepted", 3)];
eq("first-pass ignores later submissions", firstPassCounts(rounds), { good: 0, total: 1 });
eq("rework counts every round", reworkCounts(rounds), { good: 2, total: 4 });
eq("empty input", [firstPassCounts([]), reworkCounts([])], [{ good: 0, total: 0 }, { good: 0, total: 0 }]);

// parseAcceptance
eq("not sent", parseAcceptance(undefined), { ok: true, value: null });
eq("accepted", parseAcceptance({ outcome: "accepted", note: "  fine  " }), { ok: true, value: { outcome: "accepted", note: "fine" } });
eq("major correction with a reason", parseAcceptance({ outcome: "major_correction", return_reason: "new_scope" }), { ok: true, value: { outcome: "major_correction", return_reason: "new_scope" } });
eq("major correction without a reason", parseAcceptance({ outcome: "major_correction" }).ok, false);
eq("a reason on another outcome", parseAcceptance({ outcome: "accepted", return_reason: "new_scope" }).ok, false);
eq("unknown outcome", parseAcceptance({ outcome: "great" }).ok, false);
eq("unknown reason", parseAcceptance({ outcome: "major_correction", return_reason: "meh" }).ok, false);
eq("not an object", parseAcceptance("accepted").ok, false);

// who must give the outcome (D5)
eq("pm, admin, super_admin must; developer, client, marketing, null need not", ["pm", "admin", "super_admin", "developer", "client", "marketing", null].map(mustGiveOutcome), [true, true, true, false, false, false, false]);

if (fails) { console.error(`${fails} failed`); process.exit(1); }
console.log("523 acceptance: all checks passed");
