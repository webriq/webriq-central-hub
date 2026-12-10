// Task 613 — escalation email test mode. Run: node_modules/.bin/tsx src/lib/escalation/email-test.check.ts (pure: no database, no mail, no AI)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emailAddressee, emailLogDetail, markTestEmail, MAX_ONLY_TO, parseAddressList, parseTestTo, resolveRedirect, scrubTestTo, sendErrorForConsole, testModeNotice, testName, testNotice } from "./email-test";
import { parseSettingsRow, SETTINGS_COLS_240, SETTINGS_COLS } from "./settings";
import { validateSettingsPatch } from "./validate";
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
  assert.deepEqual(emailAddressee("dev@webriq.com", TEST), [TEST]);
  assert.deepEqual(emailAddressee("dev@webriq.com", null), ["dev@webriq.com"]);
  assert.deepEqual(emailAddressee("dev@webriq.com", parseTestTo("not-an-email").to), ["dev@webriq.com"], "invalid = normal behaviour");
  assert.deepEqual(emailAddressee("dev@webriq.com", parseTestTo("").to), ["dev@webriq.com"], "empty = normal behaviour");
  assert.deepEqual(emailAddressee("dev@webriq.com", ["a@x.co", "b@x.co"]), ["a@x.co", "b@x.co"], "614: all listed addresses in one email's to");
  assert.deepEqual(emailAddressee("dev@webriq.com", []), ["dev@webriq.com"]);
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
  assert.ok(run.includes("redirectTo ? { to: redirectTo, fullName: names.get(id) ?? null } : undefined"), "one send per original recipient");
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
  assert.ok(run.includes("summary.email = { mode: settings.email_mode, action, recipients: emailTargets.length, test_to: !!redirect, test_source: redirect?.source ?? null };"), "run summary detail.email.test_to (+ source)");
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
ok("613 QA fix: a failed send logs only a scrubbed message in test mode, never the error object", () => {
  // nodemailer's error carries the recipients in .rejected / .response; in test mode only the scrubbed message reaches the console.
  const err = Object.assign(new Error(`Can't send mail - all recipients were rejected: 550 <${TEST}>`), { rejected: [TEST], response: `550 5.1.1 <${TEST}> unknown` });
  const out = sendErrorForConsole(err, [TEST]);
  assert.equal(typeof out, "string");
  assert.equal(String(out).toLowerCase().includes(TEST), false);
  assert.equal(sendErrorForConsole(err, null), err, "normal mode: the error as before");
  const list = ["a@x.co", "B@Y.co"];
  assert.equal(sendErrorForConsole({ message: "rejected a@x.co and b@y.co" }, list), "rejected [test address] and [test address]");
  assert.equal(sendErrorForConsole("raw a@x.co", list), "raw [test address]");
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.ok(run.includes("console.error(`[escalation] email to ${batch[idx][0]} failed:`, sendErrorForConsole(r.reason, redirectTo));"));
  assert.equal(run.includes("failed:`, r.reason)"), false, "the raw error object is never logged");
});
ok("614: address list validation (blank, invalid, more than 5, duplicates)", () => {
  assert.deepEqual(parseAddressList(""), { ok: true, list: [] });
  assert.deepEqual(parseAddressList(" a@x.co , ,A@X.co; b@y.co\n"), { ok: true, list: ["a@x.co", "b@y.co"] }, "trimmed, blanks and case-insensitive duplicates dropped");
  assert.equal(parseAddressList("a@x.co, nope").ok, false);
  assert.equal(parseAddressList(["a@x.co", 3]).ok, false);
  assert.equal(parseAddressList(42).ok, false);
  const six = Array.from({ length: MAX_ONLY_TO + 1 }, (_, i) => `u${i}@x.co`);
  assert.equal(parseAddressList(six).ok, false, "more than 5");
  assert.equal(parseAddressList([...six.slice(0, 5), "U0@X.CO"]).ok, true, "a duplicate doesn't count toward 5");
});
ok("614: order — the env override wins, then Settings 'only', then the normal recipients", () => {
  const env = parseTestTo(TEST);
  const off = parseTestTo("");
  const only = { email_recipients: "only" as const, email_only_to: ["a@x.co", "b@y.co"] };
  assert.deepEqual(resolveRedirect(env, only), { to: [TEST], source: "env" });
  assert.deepEqual(resolveRedirect(off, only), { to: ["a@x.co", "b@y.co"], source: "settings" });
  assert.deepEqual(resolveRedirect(parseTestTo("bad"), only), { to: ["a@x.co", "b@y.co"], source: "settings" }, "an invalid env value doesn't win");
  assert.equal(resolveRedirect(off, { email_recipients: "normal", email_only_to: ["a@x.co"] }), null, "normal: the list is kept but unused");
  assert.equal(resolveRedirect(off, { email_recipients: "only", email_only_to: [] }), null, "only with no address: normal");
  assert.equal(resolveRedirect(off, { email_recipients: "only", email_only_to: ["junk"] }), null, "a stored invalid entry is dropped");
  assert.equal(resolveRedirect(off, {}), null);
});
ok("614: log rows and console never carry any listed address", () => {
  const list = ["a@x.co", "b@y.co"];
  const d = emailLogDetail(2, list, "550 <a@x.co>; 550 <B@Y.CO>");
  assert.deepEqual(d, { items: 2, test_to: true, error: "550 <[test address]>; 550 <[test address]>" });
  assert.equal(JSON.stringify(emailLogDetail(1, list)), JSON.stringify({ items: 1, test_to: true }));
  assert.equal(scrubTestTo("x a@x.co", list), "x [test address]");
});
ok("614: before migration 240 (42703) the settings read as normal", () => {
  const s = parseSettingsRow({ go_live_date: "2026-12-08", email_mode: "live", email_send_cap: 30 });
  assert.equal(s.email_recipients, "normal");
  assert.deepEqual(s.email_only_to, []);
  assert.equal(parseSettingsRow({ email_recipients: "weird" }).email_recipients, "normal");
  assert.deepEqual(parseSettingsRow({ email_recipients: "only", email_only_to: ["a@x.co"] }), { ...parseSettingsRow({}), email_recipients: "only", email_only_to: ["a@x.co"] });
  assert.ok(SETTINGS_COLS_240.startsWith(SETTINGS_COLS) && SETTINGS_COLS_240.endsWith("email_recipients, email_only_to"));
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.ok(run.includes('.select(SETTINGS_COLS_240).maybeSingle();\n  if (error && error.code === "42703") ({ data, error } = await adminClient.from("escalation_settings").select(SETTINGS_COLS).maybeSingle());'), "42703 falls back to the 232 columns");
  const page = readFileSync("src/app/(hub)/settings/page.tsx", "utf8");
  assert.ok(page.includes("recipientsReady = false;"), "the page hides Send to before 240");
  const ui = readFileSync("src/app/(hub)/settings/_escalation-rules.tsx", "utf8");
  assert.ok(ui.includes("const body = recipientsReady ? { ...base, email_recipients: run.email_recipients ?? \"normal\", email_only_to: list } : base;"), "never sent before 240, so saving still works");
});
ok("614: settings PATCH validator", () => {
  assert.deepEqual(validateSettingsPatch({ email_recipients: "only", email_only_to: "a@x.co, b@y.co" }), { ok: true, value: { email_recipients: "only", email_only_to: ["a@x.co", "b@y.co"] } });
  assert.deepEqual(validateSettingsPatch({ email_recipients: "normal", email_only_to: [] }), { ok: true, value: { email_recipients: "normal", email_only_to: [] } });
  assert.equal(validateSettingsPatch({ email_recipients: "only", email_only_to: [] }).ok, false, "only with no address is refused");
  assert.equal(validateSettingsPatch({ email_recipients: "only" }).ok, false, "only must come with its list");
  assert.equal(validateSettingsPatch({ email_recipients: "everyone" }).ok, false);
  assert.equal(validateSettingsPatch({ email_only_to: ["x"] }).ok, false);
  assert.equal(validateSettingsPatch({ email_only_to: Array.from({ length: 6 }, (_, i) => `u${i}@x.co`) }).ok, false);
  assert.deepEqual(validateSettingsPatch({ email_mode: "live" }), { ok: true, value: { email_mode: "live" } }, "older bodies unchanged");
});
console.log(`613/614 email test mode check: ${n} ok`);
