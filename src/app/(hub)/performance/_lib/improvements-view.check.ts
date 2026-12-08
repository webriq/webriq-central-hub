// Run: npx tsx "src/app/(hub)/performance/_lib/improvements-view.check.ts"
import assert from "node:assert/strict";
import {
  OWN_SUBMISSION, TRIAL_GROUP_NOTE, sentence, TRIAL_KEY, benefitText, includeTrialGroup, earlierQuarterKeys, errorsFromResponse, headerFor, rowActions, sortCurrent, splitRows, validateAdd, validateVerify, wikiHref,
  type Improvement,
} from "./improvements-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

const row = (o: Partial<Improvement>): Improvement => ({
  id: "a", title: "T", description: null, status: "proposed", live_at: null, wiki_page_id: null, wiki_page_title: null, evidence: null,
  metric_before: null, metric_after: null, submitted_by: "u1", submitted_by_name: "Una", verified_by: null, verified_by_name: null,
  verified_at: null, is_test: false, created_at: "2027-01-05T00:00:00Z", ...o,
});
const pm = { userId: "u2", role: "pm", canVerify: true };
const dev = { userId: "u3", role: "developer", canVerify: false };

ok("earlier quarters: none for the trial, Q1 2027 or garbage", () => {
  assert.deepEqual(earlierQuarterKeys("2026-12-trial"), []);
  assert.deepEqual(earlierQuarterKeys("2027-Q1"), []);
  assert.deepEqual(earlierQuarterKeys(null), []);
  assert.deepEqual(earlierQuarterKeys("2027-Q5"), []);
});
ok("earlier quarters: newest first, back to Q1 2027, across years, capped at 8", () => {
  assert.deepEqual(earlierQuarterKeys("2027-Q3"), ["2027-Q2", "2027-Q1"]);
  assert.deepEqual(earlierQuarterKeys("2028-Q2"), ["2028-Q1", "2027-Q4", "2027-Q3", "2027-Q2", "2027-Q1"]);
  assert.equal(earlierQuarterKeys("2030-Q1").length, 8);
  assert.equal(earlierQuarterKeys("2030-Q1")[7], "2028-Q1");
});
ok("header: trial shows 0 and when counting starts (8a)", () => {
  const h = headerFor({ quarter: "2026-12-trial", verified_count: 2 });
  assert.equal(h.count, 0);
  assert.equal(h.trial, true);
  assert.equal(h.text, "0 of 3 verified · counting starts Q1 2027");
  assert.equal(headerFor(null).trial, true);
});
ok("header: a 2027 quarter shows the API's verified_count", () => {
  const h = headerFor({ quarter: "2027-Q1", verified_count: 2 });
  assert.deepEqual([h.count, h.trial, h.text], [2, false, "2 of 3 verified this quarter"]);
});
ok("actions: proposed → mark live for the submitter and pm/admin/super_admin, not a developer who didn't submit", () => {
  const p = row({ status: "proposed", submitted_by: "u1" });
  assert.equal(rowActions(p, { userId: "u1", role: "developer", canVerify: false }).markLive, true);
  assert.equal(rowActions(p, pm).markLive, true);
  assert.equal(rowActions(p, { userId: "u9", role: "admin", canVerify: true }).markLive, true);
  assert.equal(rowActions(p, { userId: "u9", role: "super_admin", canVerify: true }).markLive, true);
  assert.equal(rowActions(p, dev).markLive, false);
  assert.equal(rowActions(p, pm).verify, "none");
});
ok("actions: live → Verify for a verifier who didn't submit; the submitter sees the own-submission line, never Verify", () => {
  const l = row({ status: "live", submitted_by: "u2" });
  assert.equal(rowActions(l, pm).verify, "own");
  assert.equal(rowActions(l, { ...pm, userId: "u7" }).verify, "show");
  assert.equal(rowActions(l, dev).verify, "none");
  assert.equal(rowActions(l, { ...pm, userId: "u7" }).markLive, false);
});
ok("actions: verified rows have no action", () => {
  assert.deepEqual(rowActions(row({ status: "verified" }), pm), { markLive: false, verify: "none" });
});
ok("split: current sorted verified → live → proposed; earlier groups keep only verified, deduped, newest first", () => {
  const cur = [row({ id: "p", status: "proposed" }), row({ id: "v", status: "verified", verified_at: "2027-04-02T00:00:00Z" }), row({ id: "l", status: "live" })];
  const earlier = [
    { key: "2027-Q1", items: [row({ id: "p", status: "proposed" }), row({ id: "e1", status: "verified", verified_at: "2027-02-01T00:00:00Z" }), row({ id: "e2", status: "verified", verified_at: "2027-03-01T00:00:00Z" })] },
    { key: "2026-Q4", items: [] },
  ];
  const s = splitRows(cur, earlier);
  assert.deepEqual(s.current.map((r) => r.id), ["v", "l", "p"]);
  assert.equal(s.earlier.length, 1);
  assert.equal(s.earlier[0].label, "Q1 2027");
  assert.deepEqual(s.earlier[0].items.map((r) => r.id), ["e2", "e1"]);
});
ok("split: trial group goes last, only with verified rows, flagged as trial (practice, not counted)", () => {
  const v = (id: string, at: string) => row({ id, status: "verified", verified_at: at });
  const s = splitRows([], [
    { key: TRIAL_KEY, items: [v("t1", "2026-12-10T00:00:00Z"), row({ id: "tp", status: "live" })] },
    { key: "2027-Q2", items: [v("q2", "2027-05-01T00:00:00Z")] },
    { key: "2027-Q1", items: [v("q1", "2027-02-01T00:00:00Z")] },
  ]);
  assert.deepEqual(s.earlier.map((g) => [g.key, g.trial]), [["2027-Q2", false], ["2027-Q1", false], [TRIAL_KEY, true]]);
  assert.equal(s.earlier[2].label, "Trial · December 2026");
  assert.deepEqual(s.earlier[2].items.map((r) => r.id), ["t1"]);
  assert.equal(TRIAL_GROUP_NOTE, "Practice run, not counted in any quarter");
  const none = splitRows([], [{ key: TRIAL_KEY, items: [row({ id: "tp", status: "live" })] }]);
  assert.equal(none.earlier.length, 0);
});
ok("trial group is fetched only once a 2027 quarter is current", () => {
  assert.equal(includeTrialGroup("2027-Q1"), true);
  assert.equal(includeTrialGroup("2026-12-trial"), false);
  assert.equal(includeTrialGroup(null), false);
});
ok("sort: newest first within a status", () => {
  const r = sortCurrent([row({ id: "old", created_at: "2027-01-01T00:00:00Z" }), row({ id: "new", created_at: "2027-02-01T00:00:00Z" })]);
  assert.deepEqual(r.map((x) => x.id), ["new", "old"]);
});
ok("benefit text", () => {
  assert.equal(benefitText({ metric_before: "8", metric_after: "3" }), "8 → 3");
  assert.equal(benefitText({ metric_before: null, metric_after: " 3 " }), "3");
  assert.equal(benefitText({ metric_before: "", metric_after: null }), null);
});
ok("validate add: title required and ≤ 200", () => {
  assert.ok(validateAdd({ title: "  ", description: "", wiki_page_id: null, status: "proposed" }).title);
  assert.ok(validateAdd({ title: "x".repeat(201), description: "", wiki_page_id: null, status: "proposed" }).title);
  assert.deepEqual(validateAdd({ title: "Saved replies", description: "", wiki_page_id: null, status: "live" }), {});
});
ok("validate verify: every field required, the wiki page included", () => {
  const e = validateVerify({ evidence: "", metric_before: " ", metric_after: "", wiki_page_id: null });
  assert.deepEqual(Object.keys(e).sort(), ["evidence", "metric_after", "metric_before", "wiki_page_id"]);
  assert.deepEqual(validateVerify({ evidence: "6 launches", metric_before: "8", metric_after: "3", wiki_page_id: "w" }), {});
});
ok("errors: own_submission 403 shows the line inline", () => {
  assert.deepEqual(errorsFromResponse(403, { error: "own_submission" }), { form: OWN_SUBMISSION, fields: {} });
});
ok("errors: missing_fields / invalid_fields map each field (real {error, fields} shape)", () => {
  const r = errorsFromResponse(422, { error: "missing_fields", fields: { evidence: "required", wiki_page_id: "must be a page id" } });
  assert.equal(r.form, null);
  assert.equal(r.fields.evidence, "This is required.");
  assert.equal(r.fields.wiki_page_id, "Must be a page id.");
});
ok("errors: an API message that already ends in a period gets no second one", () => {
  const r = errorsFromResponse(422, { error: "invalid_fields", fields: { evidence: "Say where it is used.", title: "at most 200 characters", x: "Really?" } });
  assert.equal(r.fields.evidence, "Say where it is used.");
  assert.equal(r.fields.title, "At most 200 characters.");
  assert.equal(r.fields.x, "Really?");
  assert.equal(sentence("  "), "Check this field.");
});
ok("errors: 503 unavailable, 409, unknown, junk body", () => {
  assert.match(errorsFromResponse(503, { error: "x", unavailable: true }).form!, /isn't available/);
  assert.match(errorsFromResponse(409, { error: "already_verified" }).form!, /already verified/);
  assert.equal(errorsFromResponse(500, null).form, "Something went wrong. Try again.");
  assert.equal(errorsFromResponse(403, { error: "Forbidden" }).form, "You don't have permission to do this.");
});
ok("wiki href", () => assert.equal(wikiHref("abc"), "/wiki?page=abc"));

console.log(`\n${n} checks passed`);
