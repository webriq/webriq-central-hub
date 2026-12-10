// Task 613 — escalation email test mode. Run: node_modules/.bin/tsx src/lib/escalation/email-test.check.ts (pure: no database, no mail, no AI)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emailAddressee, emailLogDetail, markTestEmail, parseTestTo, scrubTestTo, testModeNotice, testName, testNotice } from "./email-test";
import { emailAction } from "./plan";
import { normaliseLogRow } from "./log-rows";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const TEST = "tester@example.com";

ok("env value: valid = on, empty = off, invalid = off and flagged", () => {
  assert.deepEqual(parseTestTo(TEST), { to: TEST, invalid: false });
  assert.deepEqual(parseTestTo(`  ${TEST}  `), { to: TEST, invalid: false }, "trimmed");
  for (const v of [undefined, null, "", "   "]) assert.deepEqual(parseTestTo(v), { to: null, invalid: false }, String(v));
  for (const v of ["allen", "allen@", "@example.com", "a b@example.com", "Allen <a@example.com>", "a@example", "a@b.com,c@d.com"]) {
    assert.deepEqual(parseTestTo(v), { to: null, invalid: true }, v);
  }
});
ok("addressing: test mode sends to the test address, otherwise to the recipient", () => {
  assert.equal(emailAddressee("dev@webriq.com", TEST), TEST);
  assert.equal(emailAddressee("dev@webriq.com", null), "dev@webriq.com");
  assert.equal(emailAddressee("dev@webriq.com", parseTestTo("not-an-email").to), "dev@webriq.com", "invalid = normal behaviour");
  assert.equal(emailAddressee("dev@webriq.com", parseTestTo("").to), "dev@webriq.com", "empty = normal behaviour");
});
ok("subject and body marks name the original recipient", () => {
  const built = { subject: "[Hub] Overdue: Fix footer", text: "These items need attention:\n- Overdue: Fix footer", html: "<table>x</table>" };
  const m = markTestEmail(built, testName("Dana Cruz", "dana@webriq.com"), "dana@webriq.com");
  assert.equal(m.subject, "[TEST for Dana Cruz] [Hub] Overdue: Fix footer");
  assert.ok(m.text.startsWith("Test mode: this email would have gone to Dana Cruz (dana@webriq.com).\n\nThese items need attention:"));
  assert.ok(m.html.includes("Test mode: this email would have gone to Dana Cruz (dana@webriq.com).") && m.html.endsWith("<table>x</table>"));
  assert.equal(testName(null, "x@webriq.com"), "x@webriq.com", "no name: the email");
  assert.equal(testName("  ", "x@webriq.com"), "x@webriq.com");
  assert.equal(markTestEmail(built, "A <b>", "a@b.co").html.includes("A &lt;b&gt;"), true, "escaped in HTML");
  assert.equal(testNotice("Dana", "d@w.com"), "Test mode: this email would have gone to Dana (d@w.com).");
});
ok("the cap counts the original recipients (unchanged emailAction)", () => {
  // 31 people to email with a cap of 30: no emails, even though test mode would send them all to one address.
  assert.equal(emailAction("live", 31, 30), "cap_exceeded");
  assert.equal(emailAction("live", 30, 30), "send");
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.ok(run.includes("const action = emailAction(settings.email_mode, emailTargets.length, settings.email_send_cap);"), "counted on emailTargets (one per original recipient)");
  assert.ok(run.includes("testTo.to ? { to: testTo.to, fullName: names.get(id) ?? null } : undefined"), "one send per original recipient");
});
ok("log rows: real recipient, test_to, never the test address", () => {
  const sent = normaliseLogRow({ scope: "daily", kind: "email", status: "ok", recipient_ids: ["user-1"], channels: ["email"], detail: emailLogDetail(3, TEST) });
  assert.deepEqual(sent.recipient_ids, ["user-1"]);
  assert.deepEqual(sent.detail, { items: 3, test_to: true });
  const failed = emailLogDetail(2, TEST, `550 mailbox unavailable for ${TEST} / ${TEST.toUpperCase()}`);
  assert.equal(JSON.stringify(failed).toLowerCase().includes(TEST), false, "scrubbed from the error, any case");
  assert.equal(failed.error, "550 mailbox unavailable for [test address] / [test address]");
  assert.deepEqual(emailLogDetail(3, null), { items: 3, test_to: false });
  assert.equal(scrubTestTo("boom", null), "boom");
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.equal(/detail:\s*\{\s*items:\s*(batch\[idx\]\[1\]|evs)\.length/.test(run), false, "every email row goes through emailLogDetail");
  assert.ok(run.includes("summary.email = { mode: settings.email_mode, action, recipients: emailTargets.length, test_to: !!testTo.to };"), "run summary detail.email.test_to");
  assert.ok(run.includes("console.warn(`[escalation] ${TEST_TO_ENV} is set but is not a valid email address"), "invalid: one warning per run, without the value");
});
ok("in-app notifications are unchanged", () => {
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.ok(run.includes("await createNotification(m.profileId, payload, { push: m.push });"));
});
ok("Settings notice", () => {
  assert.equal(testModeNotice(TEST), `Test mode: all escalation emails go to ${TEST} instead of the real recipients.`);
  assert.equal(testModeNotice(null), null, "off: today's look");
  assert.equal(readFileSync("src/lib/escalation/email-test.ts", "utf8").includes("NEXT_PUBLIC_"), false);
});
console.log(`613 email test mode check: ${n} ok`);
