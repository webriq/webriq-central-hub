// Task 653 — every failed-send log in the app masks recipient addresses. Run: node_modules/.bin/tsx _docs/task/653-email-error-logs.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emailErrorForLog, sendErrorForConsole, sendErrorText } from "../../src/lib/escalation/email-test";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const ADDR = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+\.[A-Za-z]/;
const everything = (x: unknown) => `${typeof x === "string" ? x : JSON.stringify(x, Object.getOwnPropertyNames(Object(x)))} ${String(x)}`;
const noAddr = (x: unknown) => assert.ok(!ADDR.test(everything(x).replace(/[A-Za-z0-9]\*\*\*@[A-Za-z0-9.-]+/g, "")), everything(x));

ok("emailErrorForLog is sendErrorForConsole with no redirect", () => {
  const e = new Error("connect ETIMEDOUT 10.0.0.1:587");
  assert.equal(emailErrorForLog(e), e, "no address: the same Error, as before");
  assert.equal(emailErrorForLog("rate limited (429)"), "rate limited (429)");
  const err = Object.assign(new Error("Can't send mail"), { code: "EENVELOPE", rejected: ["real.user@client.co"] });
  assert.equal(emailErrorForLog(err), sendErrorForConsole(err, null));
});
ok("nodemailer-shaped errors: message, .response, .rejected, .envelope and a nested cause never keep an address", () => {
  const cases: unknown[] = [
    Object.assign(new Error("Recipient rejected: <jane.doe@client.co>"), { code: "EENVELOPE" }),
    Object.assign(new Error("Command failed"), { code: "EMESSAGE", response: "550 5.1.1 <jane.doe@client.co>: user unknown" }),
    Object.assign(new Error("all recipients were rejected"), { rejected: ["jane.doe@client.co", "b@y.org"], envelope: { from: "noreply@webriq.com", to: ["jane.doe@client.co"] } }),
    Object.assign(new Error("send failed"), { cause: new Error("550 mailbox jane.doe@client.co unavailable") }),
  ];
  for (const c of cases) { const out = emailErrorForLog(c); assert.equal(typeof out, "string"); noAddr(out); }
  assert.ok(String(emailErrorForLog(cases[0])).includes("EENVELOPE") && String(emailErrorForLog(cases[0])).includes("j***@client.co"));
});
ok("Resend-shaped errors (plain objects and strings) never keep an address", () => {
  const resend = { name: "validation_error", message: "Invalid `to` field: Someone.Else@Example.com is not valid", statusCode: 422 };
  const out = emailErrorForLog(resend); noAddr(out);
  assert.ok(String(out).includes("S***@Example.com") && String(out).includes("Invalid `to` field"));
  noAddr(emailErrorForLog("raw failure for a@b.co"));
  noAddr(sendErrorText(resend, null));
  assert.equal(emailErrorForLog(null), null);
  assert.equal(emailErrorForLog(undefined), undefined);
});
ok("the string form used by the Desk reply logs masks too", () => {
  const e = new Error("550 <x.y@client.co> rejected");
  const out = sendErrorText(e, null); assert.equal(typeof out, "string"); noAddr(out); assert.ok(out.includes("x***@client.co"));
});

// Each listed place logs the failure through the helper, with its own tag unchanged, and no longer logs the raw error.
const SITES: { file: string; fn: "emailErrorForLog" | "sendErrorText"; logs: string[]; raw: string[] }[] = [
  { file: "src/app/api/admin/hub-users/invite/route.ts", fn: "emailErrorForLog", logs: ['console.error("[hub-users/invite] sendHubInviteEmail failed:", emailErrorForLog(emailErr));'], raw: ["sendHubInviteEmail failed:\", emailErr)"] },
  { file: "src/app/api/webhooks/stackshift-order/route.ts", fn: "emailErrorForLog", logs: ['console.error("[stackshift-order] notification email failed:", emailErrorForLog(err));'], raw: ["notification email failed:\", err)"] },
  { file: "src/app/api/stackshift-orders/[orderId]/resend/route.ts", fn: "emailErrorForLog", logs: ['console.error("[stackshift-order] resend failed:", emailErrorForLog(err));'], raw: ["resend failed:\", err)"] },
  { file: "src/lib/desk/send-reply.ts", fn: "sendErrorText", logs: ['console.error("[api/desk/tickets/[ticketId]/reply] send failed:", sendErrorText(e, null));', 'console.error("[api/desk/tickets/[ticketId]/forward] send failed:", sendErrorText(e, null));'], raw: ["send failed:\", e instanceof Error ? e.message : e)"] },
  { file: "src/app/(auth)/actions.ts", fn: "emailErrorForLog", logs: ['console.error("[postLoginGate] OTP email FAILED:", emailErrorForLog(emailErr));', 'console.error("[requestPasswordReset] email failed:", emailErrorForLog(e));'], raw: ["OTP email FAILED:\", emailErr)", "email failed:\", e)"] },
  { file: "src/lib/auth/otp-lockout.ts", fn: "emailErrorForLog", logs: ['console.error("[registerOtpFailure] lockout email failed:", emailErrorForLog(e));'], raw: ["lockout email failed:\", e)"] },
  { file: "src/lib/stackshift-support/direct-reply.ts", fn: "emailErrorForLog", logs: ['console.error("[stackshift-support] customer reply email failed:", emailErrorForLog(err));'], raw: ["customer reply email failed:\", err)"] },
  { file: "src/lib/hr/team-email.ts", fn: "emailErrorForLog", logs: ['console.error("[hr] team email failed:", emailErrorForLog(err))'], raw: ["team email failed:\", err)"] },
  { file: "src/lib/desk/customer-view-access.ts", fn: "emailErrorForLog", logs: ['console.error("[notifyCustomerTicketCreated] failed:", emailErrorForLog(e));'], raw: ["notifyCustomerTicketCreated] failed:\", e)"] },
  { file: "src/lib/drive/notify-share.ts", fn: "emailErrorForLog", logs: ["failed:`, emailErrorForLog(res.reason));"], raw: ["failed:`, res.reason)"] },
];
ok("the 10 listed places, the Drive share email log and the customer ticket-created email through the helper (12 sites in 10 files)", () => {
  assert.equal(SITES.reduce((a, s) => a + s.logs.length, 0), 12);
  for (const s of SITES) {
    const src = readFileSync(s.file, "utf8");
    assert.ok(src.includes(`import { ${s.fn} } from "@/lib/escalation/email-test";`), `${s.file}: imports ${s.fn}`);
    for (const l of s.logs) assert.ok(src.includes(l), `${s.file}: ${l}`);
    for (const r of s.raw) assert.equal(src.includes(r), false, `${s.file}: still logs the raw error (${r})`);
  }
});
ok("the user-facing responses are unchanged: the Desk reply and forward still return their own message, the others their fixed text", () => {
  const sr = readFileSync("src/lib/desk/send-reply.ts", "utf8");
  assert.ok(sr.includes('error: e instanceof Error ? e.message : "Failed to send reply"') && sr.includes('error: e instanceof Error ? e.message : "Failed to forward"'));
  assert.ok(readFileSync("src/app/api/admin/hub-users/invite/route.ts", "utf8").includes("User created, but the invite email failed to send."));
  assert.ok(readFileSync("src/app/api/stackshift-orders/[orderId]/resend/route.ts", "utf8").includes('{ error: "Failed to send notification email" }'));
});
console.log(`${n} ok`);
