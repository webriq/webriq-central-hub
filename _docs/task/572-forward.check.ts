// Task 572 — pure checks for the forward email builder + recipient parsing. Run: npx tsx _docs/task/572-forward.check.ts
import assert from "node:assert/strict";
import { buildForwardHtml, forwardSubject, messageBodyHtml, parseRecipients } from "../../src/lib/desk/outbound-mail";

// Subject: prefixed once, never doubled.
assert.equal(forwardSubject("Site down"), "Fwd: Site down");
assert.equal(forwardSubject("Fwd: Site down"), "Fwd: Site down");
assert.equal(forwardSubject("FW: Site down"), "FW: Site down");
assert.equal(forwardSubject("Re: Site down"), "Fwd: Re: Site down");

// Plain text escaped + newlines; Hub inline images swapped; external images kept.
assert.equal(messageBodyHtml("a <b>\nc", false), "a &lt;b&gt;<br>c");
assert.equal(
  messageBodyHtml('<p>x<img src="/api/desk/tickets/1/inline"> <img src="https://cdn.x/y.png"></p>', true),
  '<p>x[image] <img src="https://cdn.x/y.png"></p>'
);

const html = buildForwardHtml({
  noteHtml: "<p>FYI</p>",
  subject: "Help <now>",
  messages: [
    { author: "Jane <jane@x.com>", createdAt: "2026-12-01T10:00:00Z", body: "first", isHtml: false, to: null, attachmentNames: ["a.pdf"] },
    { author: "WebriQ", createdAt: "2026-12-02T10:00:00Z", body: "<p>second</p>", isHtml: true, to: ["jane@x.com"], attachmentNames: [] },
  ],
});
assert.ok(html.startsWith("<p>FYI</p>"));
assert.equal(html.match(/Forwarded message/g)?.length, 2);
assert.ok(html.includes("From: Jane &lt;jane@x.com&gt;"));
assert.ok(html.includes("Subject: Help &lt;now&gt;"));
assert.ok(html.includes("Attachments: a.pdf"));
assert.ok(html.includes("To: jane@x.com"));
assert.ok(html.indexOf("first") < html.indexOf("second"), "oldest first, order preserved");
assert.ok(!buildForwardHtml({ noteHtml: "", subject: "s", messages: [] }).includes("<br><br>"));

// Recipients: dedupe across lists (To beats Cc beats Bcc), invalid rejected, cap at 20.
assert.deepEqual(parseRecipients({ to: ["A@x.com"], cc: ["a@x.com", "b@x.com"], bcc: ["b@x.com"] }), {
  to: ["A@x.com"],
  cc: ["b@x.com"],
  bcc: [],
});
assert.ok("error" in parseRecipients({ to: ["nope"] }));
assert.ok("error" in parseRecipients({ to: "a@x.com" }));
assert.ok("error" in parseRecipients({ to: Array.from({ length: 21 }, (_, i) => `u${i}@x.com`) }));
assert.deepEqual(parseRecipients({}), { to: null, cc: [], bcc: [] });

console.log("572 forward checks: PASS");
