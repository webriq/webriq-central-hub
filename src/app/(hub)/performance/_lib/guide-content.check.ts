// Run: npx tsx "src/app/(hub)/performance/_lib/guide-content.check.ts"
import assert from "node:assert/strict";
import { MEASURES, MINIMUM_SCORE, SCORECARD_CACHE_SECONDS, TARGET_SCORE, WATCH_SCORE, PROVISIONAL_BUSINESS_DAYS } from "@/lib/scorecard/score";
import { ESCALATION_DATA_USED, ESCALATION_RULES } from "@/lib/scorecard/escalation";
import { MEASURE_COPY, MEASURE_TARGET_TEXT } from "./measure-copy";
import { GUIDE, IMAGE_KEY_RE, guideImageKeys, guideProblems, imagePath, stepAlt, type GuideWalkthrough } from "./guide-content";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const w = (o: Partial<GuideWalkthrough> = {}): GuideWalkthrough => ({ id: "a", title: "A", steps: [{ text: "x", image: "a.one" }], ...o });

ok("the shipped content is valid", () => { assert.deepEqual(guideProblems(GUIDE), []); });
ok("the 12 walkthroughs are present, in order", () => {
  assert.equal(GUIDE.length, 12);
  assert.equal(GUIDE[0].title, "Open Team Performance");
  assert.equal(GUIDE[11].title, "Daily, weekly and monthly checklists");
});
ok("task 588: the score walkthrough sits right after the overview, text only", () => {
  const i = GUIDE.findIndex((x) => x.id === "overview");
  assert.equal(GUIDE[i + 1].id, "score");
  assert.equal(GUIDE[i + 1].title, "How the score is calculated");
  assert.ok(GUIDE[i + 1].steps.every((s) => s.image === null));
});
ok("task 588: one step per measure, with its weight, target and how the points work", () => {
  const steps = GUIDE.find((x) => x.id === "score")!.steps;
  assert.equal(steps.length, 1 + MEASURES.length + 2);
  MEASURES.forEach((m, k) => {
    const t = steps[1 + k].text;
    assert.ok(t.startsWith(m.label), m.key);
    assert.ok(t.includes(`${m.weight} points`), m.key);
    assert.ok(t.toLowerCase().includes(MEASURE_TARGET_TEXT[m.key].toLowerCase()), m.key);
    assert.ok(t.includes(MEASURE_COPY[m.key].howPoints), m.key);
    assert.ok(t.includes(`Data used: ${MEASURE_COPY[m.key].dataUsed}`), m.key);
    assert.ok(MEASURE_COPY[m.key].dataUsed.includes("("), `${m.key}: table.column in parentheses`);
  });
  assert.equal(MEASURES.reduce((s, m) => s + m.weight, 0), 100);
});
ok("task 588: the total, periods and escalation steps name the constants", () => {
  const steps = GUIDE.find((x) => x.id === "score")!.steps;
  const total = steps[0].text;
  for (const n of [TARGET_SCORE, WATCH_SCORE, MINIMUM_SCORE]) assert.ok(total.includes(String(n)), String(n));
  assert.ok(steps[steps.length - 2].text.includes(`${PROVISIONAL_BUSINESS_DAYS} business days`));
  const esc = steps[steps.length - 1].text;
  for (const r of ESCALATION_RULES) assert.ok(esc.includes(r.guide), r.level);
  assert.ok(esc.includes("2 business days") && esc.includes("1 business day") && esc.includes("2 hours"));
  assert.ok(esc.includes("alerted once"));
  assert.ok(esc.includes(`Data used: ${ESCALATION_DATA_USED}`));
  assert.ok(total.includes(`every ${SCORECARD_CACHE_SECONDS / 60} minutes`) && total.includes("daily snapshot"));
});
ok("task 588: the escalation walkthrough no longer restates the level rules", () => {
  const t = GUIDE.find((x) => x.id === "escalation")!.steps[0].text;
  assert.ok(t.includes("How the score is calculated"));
  assert.equal(/business days?|2 hours/.test(t), false);
});
ok("image keys: unique, well formed, mapped to <key>.png", () => {
  const keys = guideImageKeys();
  assert.equal(new Set(keys).size, keys.length);
  for (const k of keys) assert.ok(IMAGE_KEY_RE.test(k), k);
  assert.equal(imagePath("overview.score"), "overview.score.png");
});
ok("key regex rejects traversal and odd names", () => {
  for (const bad of ["../x.y", "a/b.c", "A.b", "a.b.c", "a", ".a.b", "a..b", "a.b.png", "a b.c", "a.b-", "a_b.c", ""]) assert.equal(IMAGE_KEY_RE.test(bad), false, bad);
  for (const good of ["a.b", "spot-check.review", "x1.y2-z3"]) assert.equal(IMAGE_KEY_RE.test(good), true, good);
});
ok("validation catches each problem", () => {
  assert.deepEqual(guideProblems([w()]), []);
  assert.match(guideProblems([w(), w()]).join("|"), /duplicate walkthrough id "a"/);
  assert.match(guideProblems([w({ steps: [{ text: " ", image: "a.one" }] })]).join("|"), /no text/);
  assert.match(guideProblems([w({ steps: [] })]).join("|"), /no steps/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "b.one" }] })]).join("|"), /must start with "a\."/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "A.one" }] })]).join("|"), /malformed/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "a.one" }, { text: "y", image: "a.one" }] })]).join("|"), /duplicate image key/);
  assert.match(guideProblems([w({ id: "Bad id" })]).join("|"), /not lowercase/);
  assert.match(guideProblems([w({ title: "" })]).join("|"), /no title/);
  assert.deepEqual(guideProblems([w({ steps: [{ text: "x", image: null }] })]), []);
});
ok("alt text names the walkthrough and step, and is capped", () => {
  assert.equal(stepAlt({ title: "Read the Overview" }, 1, "Look at the score"), "Read the Overview, step 2: Look at the score");
  assert.equal(stepAlt({ title: "T" }, 0, "x".repeat(500)).length, 200);
});
console.log(`${n} ok`);
