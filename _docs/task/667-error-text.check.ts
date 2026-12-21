// Task 667 — the invite email failure and the scheduled Desk reply failure carry no raw mail error text. Run: node_modules/.bin/tsx _docs/task/667-error-text.check.ts
// Source checks (the actions need a session, Supabase and a mail server) plus the masking helpers the code relies on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { maskEmailAddresses, sendErrorText } from "../../src/lib/escalation/email-test";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const actions = readFileSync("src/app/(auth)/actions.ts", "utf8");
const invite = actions.slice(actions.indexOf("export async function inviteUser("), actions.indexOf("export async function registerFromInvite("));
const page = readFileSync("src/app/(hub)/admin/hub-users/page.tsx", "utf8");
const deliver = readFileSync("src/lib/desk/deliver-scheduled.ts", "utf8");
const sendReply = readFileSync("src/lib/desk/send-reply.ts", "utf8");

ok("invite: the send is caught, logged through emailErrorForLog, and returns the temp password with emailSent:false", () => {
  assert.ok(/try \{\s*await sendInvitationEmail\(email, fullName, tempPassword\);\s*\} catch \(e\) \{\s*console\.error\("\[inviteUser\] invitation email failed:", emailErrorForLog\(e\)\);\s*return \{ tempPassword, emailSent: false \};\s*\}\s*return \{ tempPassword \};/.test(invite));
  assert.ok(invite.includes("emailSent?: false") && invite.split("sendInvitationEmail(").length === 2, "one send, no uncaught second one");
  assert.ok(!/console\.(error|log)\([^()]*, e\)/.test(invite), "the raw error is never logged");
});
ok("invite page: loading is reset in a finally, a throw shows a message, and an unsent email shows the notice above the password", () => {
  assert.ok(/try \{\s*const res = await inviteUser[\s\S]*?\} catch \{[\s\S]*?\} finally \{\s*setLoading\(false\)/.test(page));
  assert.ok(page.includes("emailSent: res.emailSent !== false"));
  assert.ok(page.includes("The account was created, but the invitation email could not be sent. Share this temporary password yourself."));
  assert.ok(page.indexOf("could not be sent") < page.indexOf("{result.tempPassword}") && page.includes("Invitation sent to "));
});
ok("scheduled: one masked reason is stored, notified and returned; the catch uses sendErrorText", () => {
  assert.ok(deliver.includes("? sendErrorText(e, null) : \"Send failed\" };"));
  assert.ok(deliver.includes("const reason = maskEmailAddresses(result.error);"));
  assert.ok(deliver.includes("error: reason.slice(0, 500)") && deliver.includes("await notifyAuthor(row, reason);") && deliver.includes('return { outcome: "failed", error: reason };'));
  assert.ok(!deliver.includes("result.error.slice(0, 500)") && !/notifyAuthor\(row, result\.error\)/.test(deliver) && !deliver.includes("error: e instanceof Error ? e.message"));
});
ok("scheduled: the catch reads a thrown non-Error as \"Send failed\" (not undefined or [object Object]); an object with a message is masked", () => {
  const catchText = (e: unknown) => (e instanceof Error || (typeof e === "object" && e !== null && "message" in e) ? sendErrorText(e, null) : "Send failed");
  assert.ok(deliver.includes('error: e instanceof Error || (typeof e === "object" && e !== null && "message" in e) ? sendErrorText(e, null) : "Send failed" };'), "the same expression as the source");
  for (const e of ["boom", undefined, null, 42, { status: 500 }]) assert.equal(catchText(e), "Send failed", String(e));
  assert.equal(catchText({ message: "550 <a.b@c.co> rejected", code: "EENVELOPE" }), "EENVELOPE: 550 <a***@c.co> rejected");
  assert.equal(catchText(new Error("Zoho down")), "Zoho down");
});
ok("scheduled: the immediate send-reply 502 body is unchanged (staff just typed the recipients)", () => {
  assert.equal(sendReply.split("status: 502, error: e instanceof Error ? e.message : ").length - 1, 2, "reply and forward");
});
ok("scheduled: a raw provider reason loses its addresses; a clean one reads the same; an Error with a cause is masked too", () => {
  assert.equal(maskEmailAddresses("550 5.1.1 <jane.doe@client.co>: Recipient address rejected"), "550 5.1.1 <j***@client.co>: Recipient address rejected");
  assert.equal(maskEmailAddresses("Zoho Mail 429: rate limit reached, try later"), "Zoho Mail 429: rate limit reached, try later");
  assert.equal(sendErrorText(new Error("Failed to send reply"), null), "Failed to send reply");
  const e = new Error("send failed", { cause: Object.assign(new Error("550 <a.b@c.co> no"), { code: "EENVELOPE" }) });
  assert.ok(!/a\.b@/.test(sendErrorText(e, null)) && sendErrorText(e, null).startsWith("send failed ← EENVELOPE"));
  const notice = `Subject — ${maskEmailAddresses("550 <jane.doe@client.co>")}`.slice(0, 500); assert.ok(!notice.includes("jane.doe"));
});
console.log(`667 error text check: ${n} ok`);
