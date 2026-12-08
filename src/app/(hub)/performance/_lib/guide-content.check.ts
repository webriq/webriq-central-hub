// Run: npx tsx "src/app/(hub)/performance/_lib/guide-content.check.ts"
import assert from "node:assert/strict";
import { GUIDE, IMAGE_KEY_RE, guideImageKeys, guideProblems, imagePath, stepAlt, type GuideWalkthrough } from "./guide-content";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const w = (o: Partial<GuideWalkthrough> = {}): GuideWalkthrough => ({ id: "a", title: "A", steps: [{ text: "x", image: "a.one" }], ...o });

ok("the shipped content is valid", () => { assert.deepEqual(guideProblems(GUIDE), []); });
ok("the 11 walkthroughs of the doc are present, in order", () => {
  assert.equal(GUIDE.length, 11);
  assert.equal(GUIDE[0].title, "Open Team Performance");
  assert.equal(GUIDE[10].title, "Daily, weekly and monthly checklists");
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
