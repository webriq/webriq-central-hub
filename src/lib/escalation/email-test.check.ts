// Task 613 — escalation email test mode. Run: node_modules/.bin/tsx src/lib/escalation/email-test.check.ts (pure: no database, no mail, no AI)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addressEmail, emailAddressee, emailDelivery, emailLogDetail, markTestEmail, MAX_ONLY_TO, parseAddressList, parseTestTo, resolveRedirect, scrubTestTo, sendErrorForConsole, testModeNotice, testName, testNotice } from "./email-test";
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
  assert.throws(() => emailAddressee("dev@webriq.com", []), /redirect list is empty/, "615: an empty redirect never falls back to the real address");
  assert.throws(() => emailAddressee("dev@webriq.com", ["  "]), /redirect list is empty/);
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
  assert.ok(!String(sendErrorForConsole(err, null)).toLowerCase().includes(TEST), "normal mode (task 652): the address is masked too");
  const clean = new Error("connect ETIMEDOUT"); assert.equal(sendErrorForConsole(clean, null), clean, "no address anywhere: the error as before");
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
  // Task 615: "only" with no valid address fails closed (every send throws), never the real recipients.
  assert.deepEqual(resolveRedirect(off, { email_recipients: "only", email_only_to: [] }), { to: [], source: "settings" }, "only with no address: fail closed");
  assert.deepEqual(resolveRedirect(off, { email_recipients: "only", email_only_to: ["junk"] }), { to: [], source: "settings" }, "a stored invalid entry is dropped");
  assert.deepEqual(resolveRedirect(off, { email_recipients: "only", email_only_to: null }), { to: [], source: "settings" });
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
ok("615: the shared decision (env wins, then Settings only, else normal; off unless dry_run/live)", () => {
  const only = { email_mode: "live", email_recipients: "only", email_only_to: ["a@x.co", "b@x.co"] };
  assert.deepEqual(emailDelivery(undefined, only), { mode: "live", redirect: { to: ["a@x.co", "b@x.co"], source: "settings" }, envInvalid: false });
  assert.deepEqual(emailDelivery(TEST, only), { mode: "live", redirect: { to: [TEST], source: "env" }, envInvalid: false }, "env wins");
  assert.deepEqual(emailDelivery(undefined, { ...only, email_recipients: "normal" }), { mode: "live", redirect: null, envInvalid: false });
  assert.deepEqual(emailDelivery("nope", { email_mode: "live" }), { mode: "live", redirect: null, envInvalid: true }, "invalid env: ignored, flagged");
  assert.deepEqual(emailDelivery(undefined, { email_mode: "live" }), { mode: "live", redirect: null, envInvalid: false }, "before 240 (mode only) = normal");
  assert.deepEqual(emailDelivery(TEST, { email_mode: "dry_run" }), { mode: "dry_run", redirect: { to: [TEST], source: "env" }, envInvalid: false }, "env applies before 240");
  assert.equal(emailDelivery(undefined, null).mode, "off", "no row / read failed = off");
  assert.equal(emailDelivery(undefined, { email_mode: "weird" }).mode, "off");
  assert.equal(emailDelivery(undefined, { email_mode: "off", email_recipients: "only", email_only_to: ["a@x.co"] }).mode, "off");
  assert.deepEqual(emailDelivery(undefined, { email_mode: "live", email_recipients: "only", email_only_to: "a@x.co" }).redirect, { to: [], source: "settings" }, "a non-array list: fail closed");
  assert.deepEqual(emailDelivery(undefined, { email_mode: "live", email_recipients: "only", email_only_to: [] }).redirect, { to: [], source: "settings" }, "only + empty: fail closed");
  const closed = emailDelivery(undefined, { email_mode: "live", email_recipients: "only", email_only_to: [] }).redirect!;
  assert.throws(() => addressEmail({ subject: "s", text: "t", html: "h" }, "pm@webriq.com", { to: closed.to, fullName: "Dana" }), /redirect list is empty/, "so the send throws");
  assert.deepEqual(emailDelivery(undefined, { email_mode: "live", email_recipients: "only", email_only_to: ["bad", 3, "c@x.co"] }).redirect, { to: ["c@x.co"], source: "settings" });
});
ok("615: addressEmail (all three senders): real address untouched, or the redirect list with the marks; empty throws", () => {
  const built = { subject: "[Hub] AI triage digest", text: "body", html: "<p>b</p>" };
  assert.deepEqual(addressEmail(built, "pm@webriq.com"), { ...built, to: ["pm@webriq.com"] });
  assert.deepEqual(addressEmail(built, "pm@webriq.com", null), { ...built, to: ["pm@webriq.com"] });
  const t = addressEmail(built, "pm@webriq.com", { to: ["a@x.co", "b@x.co"], fullName: "Dana Cruz" });
  assert.deepEqual(t.to, ["a@x.co", "b@x.co"]);
  assert.equal(t.subject, "[TEST for Dana Cruz] [Hub] AI triage digest");
  assert.ok(t.text.startsWith("Test mode: this email would have gone to Dana Cruz (pm@webriq.com)."));
  assert.equal(addressEmail(built, "pm@webriq.com", { to: [TEST], fullName: null }).subject, "[TEST for pm@webriq.com] [Hub] AI triage digest");
  assert.throws(() => addressEmail(built, "pm@webriq.com", { to: [], fullName: "Dana" }), /redirect list is empty/);
});
ok("615: the digest, mood alert and escalation senders all go through addressEmail and the shared rule", () => {
  for (const f of ["src/lib/email/triage-digest-email.ts", "src/lib/email/mood-alert-email.ts", "src/lib/email/escalation-email.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(src.includes("addressEmail(") && src.includes("to: m.to,"), `${f}: addressed by addressEmail`);
    assert.ok(!/sendMail\(\{ from: FROM, to,/.test(src), `${f}: never the bare real address`);
  }
  const digest = readFileSync("src/app/api/cron/desk-triage-digest/run.ts", "utf8");
  const mood = readFileSync("src/lib/desk/triage-server.ts", "utf8");
  for (const [f, src, tag] of [["digest", digest, "cron/desk-triage-digest"], ["mood", mood, "triage"]] as const) {
    assert.ok(src.includes(`await loadEmailDelivery("${tag}")`), `${f}: loads the shared rule`);
    assert.ok(!src.includes('from("escalation_settings")'), `${f}: no own escalation_settings read`);
    assert.ok(src.includes("sendErrorForConsole(err, redirectTo)"), `${f}: console errors scrubbed`);
    assert.ok(src.includes("redirectTo ? { to: redirectTo, fullName: names.get("), `${f}: test send with the name`);
  }
  const loader = readFileSync("src/lib/escalation/email-delivery.ts", "utf8");
  assert.ok(loader.includes('if (error && error.code === "42703") ({ data, error } = await adminClient.from("escalation_settings").select("email_mode").maybeSingle());'), "before 240: the mode alone");
  assert.ok(loader.includes("emailDelivery(process.env[TEST_TO_ENV], row)"), "the pure decision, env included");
});
ok("615: no console line in test mode carries the redirect address", () => {
  const to = ["a@x.co", "Allen.Test@x.co"];
  const e = Object.assign(new Error("Can't send mail - all recipients were rejected: 550 <allen.test@x.co>"), { rejected: to, response: "550 a@x.co" });
  const line = sendErrorForConsole(e, to);
  assert.equal(typeof line, "string");
  assert.ok(!/a@x\.co|allen\.test@x\.co/i.test(String(line)), String(line));
  assert.ok(!/a@x\.co|allen\.test@x\.co/i.test(String(sendErrorForConsole(e, null))), "normal recipients (task 652): masked, not the raw error");
});
console.log(`613/614/615 email test mode check: ${n} ok`);
