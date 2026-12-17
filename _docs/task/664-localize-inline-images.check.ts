// Task 664 — pure checks for the Desk inline-image finder and URL rewrite. Run: npx tsx _docs/task/664-localize-inline-images.check.ts
import assert from "node:assert/strict";
import { deskInlineCopyPath, findDeskInlineImageRefs, replaceUrls } from "../../src/lib/desk/localize-inline-images";

const INBOX = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const A1 = "33333333-3333-4333-8333-333333333333";
const A2 = "44444444-4444-4444-8444-444444444444";
const rel = (a: string) => `/api/desk/tickets/${INBOX}/messages/${MSG}/inline-images/${a}`;
const abs = (a: string) => `https://hub.webriqs.com${rel(a)}`;

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}

check("no html / no images", () => {
  assert.deepEqual(findDeskInlineImageRefs(null), []);
  assert.deepEqual(findDeskInlineImageRefs(""), []);
  assert.deepEqual(findDeskInlineImageRefs("<p>Hi</p><img src=\"https://x.test/a.png\">"), []);
});

check("relative URL", () => {
  const refs = findDeskInlineImageRefs(`<p>x</p><img src="${rel(A1)}">`);
  assert.deepEqual(refs, [{ url: rel(A1), inboxId: INBOX, messageId: MSG, attachmentId: A1 }]);
});

check("absolute URL keeps its origin in the match", () => {
  const refs = findDeskInlineImageRefs(`<img src='${abs(A1)}'>`);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].url, abs(A1));
});

check("two images, one repeated, are unique in order", () => {
  const html = `<img src="${rel(A1)}"><img src="${rel(A2)}"><a href="${rel(A1)}"><img src="${rel(A1)}"></a>`;
  assert.deepEqual(findDeskInlineImageRefs(html).map((r) => r.attachmentId), [A1, A2]);
});

check("other /api URLs and malformed ids are ignored", () => {
  const html = `<img src="/api/v2/files/${A1}"><img src="/api/desk/tickets/TKT-12/messages/${MSG}/inline-images/${A1}">`;
  assert.deepEqual(findDeskInlineImageRefs(html), []);
});

check("rewrite replaces every occurrence and leaves the rest", () => {
  const html = `<img src="${rel(A1)}"><p>keep</p><img src="${rel(A1)}"><img src="${rel(A2)}">`;
  const out = replaceUrls(html, new Map([[rel(A1), "https://cdn.test/a1.png"]]));
  assert.equal(out, `<img src="https://cdn.test/a1.png"><p>keep</p><img src="https://cdn.test/a1.png"><img src="${rel(A2)}">`);
  assert.equal(findDeskInlineImageRefs(out).length, 1);
});

check("copy path is fixed per attachment and sanitised", () => {
  assert.equal(deskInlineCopyPath("proj", A1, "Screen Shot (1).png"), `proj/desk-inline/${A1}_Screen_Shot__1_.png`);
});

console.log(`\n${passed} checks passed`);
