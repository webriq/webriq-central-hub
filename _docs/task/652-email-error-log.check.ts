// Task 652 — a failed-send console line never prints an email address. Run: node_modules/.bin/tsx _docs/task/652-email-error-log.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { maskEmailAddresses, sendErrorForConsole, sendErrorText, emailLogDetail } from "../../src/lib/escalation/email-test";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const ADDR = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+\.[A-Za-z]/;
const line = (r: unknown, to: string | string[] | null = null) => String(sendErrorForConsole(r, to));
const noAddr = (s: string) => assert.ok(!ADDR.test(s.replace(/[A-Za-z0-9]\*\*\*@[A-Za-z0-9.-]+/g, "")), s);

ok("plain, <angle>, quoted and mixed-case addresses are masked; the domain and the first letter stay", () => {
  assert.equal(maskEmailAddresses("550 jane.doe@client.co rejected"), "550 j***@client.co rejected");
  assert.equal(maskEmailAddresses("550 5.1.1 <Jane.Doe@Client.CO>: user unknown"), "550 5.1.1 <J***@Client.CO>: user unknown");
  assert.equal(maskEmailAddresses('bad rcpt "jane doe"@client.co now'), "bad rcpt j***@client.co now");
  assert.equal(maskEmailAddresses("to: BOB+tag@Sub.Example.com."), "to: B***@Sub.Example.com.");
});
ok("several addresses in one message are all masked", () => {
  const out = maskEmailAddresses("rejected a@x.co, <b.c@y.org> and \"q r\"@z.net; cc D@E.io");
  assert.equal(out, "rejected a***@x.co, <b***@y.org> and q***@z.net; cc D***@E.io");
  noAddr(out);
});
ok("an error without an address is unchanged (the same Error object in normal mode, the same text in test mode)", () => {
  const e = new Error("connect ETIMEDOUT 10.0.0.1:587"); assert.equal(sendErrorForConsole(e, null), e);
  assert.equal(sendErrorForConsole("rate limited (429)", null), "rate limited (429)");
  assert.equal(line(e, ["t@x.co"]), "connect ETIMEDOUT 10.0.0.1:587");
  assert.equal(maskEmailAddresses("no at-sign here, 5 @ 3, and user@localhost"), "no at-sign here, 5 @ 3, and user@localhost");
});
ok("normal mode: the message, the SMTP .response and .rejected never reach the console with an address; the provider code and reason stay", () => {
  const err = Object.assign(new Error("Can't send mail - all recipients were rejected: 550 <real.user@client.co>"), { code: "EENVELOPE", rejected: ["real.user@client.co"], response: "550 5.1.1 <real.user@client.co> unknown", envelope: { to: ["real.user@client.co"] } });
  const out = line(err); noAddr(out);
  assert.ok(out.startsWith("EENVELOPE: ") && out.includes("all recipients were rejected") && out.includes("550 5.1.1") && out.includes("r***@client.co"), out);
  const onlyResponse = Object.assign(new Error("Command failed"), { code: "EMESSAGE", response: "550 mailbox x.y@client.co full" });
  noAddr(line(onlyResponse)); assert.ok(line(onlyResponse).includes("550 mailbox x***@client.co full"));
  const obj = { message: "API 422: invalid email Someone@Example.com", status: 422 }; noAddr(line(obj)); assert.ok(line(obj).includes("API 422: invalid email S***@Example.com"));
  noAddr(line("raw u@x.co"));
});
ok("test mode: the redirect addresses are still replaced (any case) and any other address is masked", () => {
  const to = ["Allen.Test@x.co", "b@y.co"];
  const err = Object.assign(new Error("rejected allen.test@x.co, B@Y.CO and real@client.co"), { rejected: to });
  const out = line(err, to);
  assert.equal(out, "rejected [test address], [test address] and r***@client.co"); noAddr(out);
  assert.equal(typeof sendErrorForConsole(err, to), "string", "never the error object in test mode");
});
ok("every caller keeps going through the helper (mood alerts, escalation, Desk reminder, triage digest, ticket check)", () => {
  for (const f of ["src/lib/desk/triage-server.ts", "src/lib/escalation/run.ts", "src/app/api/cron/desk-due-today/run.ts", "src/app/api/cron/desk-triage-digest/run.ts", "src/app/api/cron/ticket-daily-check/run.ts"])
    assert.ok(/sendErrorForConsole\((err|r\.reason), redirectTo\)/.test(readFileSync(f, "utf8")), f);
});
ok("round 2: 100 KB of local-part characters is scanned in under 100 ms (no quadratic backtracking), in every path", () => {
  const big = ["a".repeat(100_000), "a-".repeat(50_000), "a@" + "a-".repeat(50_000), "x.".repeat(50_000) + "@", "a".repeat(100_000) + "@b.co"];
  for (const t of big) {
    const t0 = performance.now(); maskEmailAddresses(t); sendErrorForConsole(new Error(t), null); sendErrorForConsole(new Error(t), ["t@x.co"]);
    assert.ok(performance.now() - t0 < 100, `${t.slice(0, 8)}…: ${(performance.now() - t0).toFixed(0)} ms`);
  }
  const huge = sendErrorText(new Error("fail for real@client.co " + "z".repeat(100_000)), null);
  assert.ok(huge.length <= 4_097 && huge.endsWith("…") && !huge.includes("real@client.co") && huge.includes("r***@client.co"), "capped at 4 KB plus an ellipsis, masked first");
  assert.equal(typeof sendErrorForConsole(new Error("y".repeat(100_000)), null), "string", "an over-long clean error is capped, never returned raw");
  assert.equal(maskEmailAddresses("a.b@c.co"), "a***@c.co", "the lookbehind keeps the same matches");
});
ok("round 2: nested causes: a cause, a cause of a cause, AggregateError.errors, rejectedErrors[].recipient, a thrown {data, error:{message}}", () => {
  const smtp = Object.assign(new Error("550 <deep.user@client.co> unknown"), { code: "EENVELOPE", response: "550 5.1.1 <deep.user@client.co>" });
  const one = new Error("send failed", { cause: smtp });
  const two = new Error("outer", { cause: new Error("middle", { cause: smtp }) });
  const agg = new AggregateError([new Error("first ok"), smtp, Object.assign(new Error("third"), { cause: smtp })], "all failed");
  const rej = Object.assign(new Error("partial"), { rejectedErrors: [{ recipient: "who.ever@client.co", response: "550 nope" }] });
  const resend = { data: null, error: { name: "validation_error", message: "Invalid `to` field: Who.Ever@Client.co" } };
  for (const [name, e] of [["cause", one], ["cause of a cause", two], ["AggregateError", agg], ["rejectedErrors", rej], ["Resend object", resend]] as const) {
    const out = String(sendErrorForConsole(e, null)); noAddr(out);
    assert.equal(typeof sendErrorForConsole(e, null), "string", name);
    assert.ok(!/deep\.user|who\.ever/i.test(out), `${name}: ${out}`);
    noAddr(String(sendErrorForConsole(e, ["t@x.co"])));
  }
  const out = sendErrorText(one, null);
  assert.ok(out.startsWith("send failed ← EENVELOPE: 550 <d***@client.co> unknown | 550 5.1.1 <d***@client.co>"), out);
  assert.ok(sendErrorText(two, null).startsWith("outer ← middle ← EENVELOPE"), "the chain's messages stay");
  assert.ok(sendErrorText(agg, null).startsWith("all failed ["), "the members' messages stay");
  assert.ok(sendErrorText(resend, null).includes("Invalid `to` field: W***@Client.co"), "a thrown Resend object keeps its reason");
  const loop = new Error("loop"); (loop as { cause?: unknown }).cause = loop; assert.equal(typeof sendErrorText(loop, null), "string");
  const clean = new Error("outer", { cause: new Error("inner timeout") }); assert.equal(sendErrorForConsole(clean, null), clean, "no address in the chain: unchanged");
});
ok("round 2: the stored escalation_log error is masked too (never a real address), and the helpers have distinct names", () => {
  const run = readFileSync("src/lib/escalation/run.ts", "utf8");
  assert.ok(run.includes('r.status === "rejected" ? sendErrorText(r.reason, redirectTo) : undefined') && !run.includes("String(r.reason?.message"));
  const src = readFileSync("src/lib/escalation/email-test.ts", "utf8");
  assert.ok(/error: safeLogError\(error, to\)/.test(src) && /function safeLogError[\s\S]*?cap\(maskEmailAddresses\(scrubTestTo\(String\(error\), to\)\)\)/.test(src), "emailLogDetail masks whatever it is given");
  assert.ok(!src.includes("export function maskAddresses") && src.includes("export function maskEmailAddresses"));
  const stored = JSON.stringify(emailLogDetail(1, null, "550 <real@client.co>")); assert.ok(!stored.includes("real@client.co") && stored.includes("r***@client.co"));
});
ok("round 3 A: fail closed at the caps: member 11, entry 11, 35 props, depth below 4 → the scrubbed string, no address", () => {
  const at = (i: number, n: number) => Array.from({ length: n }, (_, k) => (k === i ? new Error("send to far.member@client.co failed") : new Error(`ok ${k}`)));
  const agg11 = new AggregateError(at(10, 12), "many failed");
  const rej11 = Object.assign(new Error("Can't send mail"), { rejected: Array.from({ length: 12 }, (_, k) => (k === 10 ? "far.entry@client.co" : `x${k}.test`)) });
  const props35 = Object.assign(new Error("boom"), Object.fromEntries(Array.from({ length: 35 }, (_, k) => [`p${k}`, k === 34 ? "far.prop@client.co" : "v"])));
  let deep: Record<string, unknown> = { message: "bottom far.deep@client.co" }; for (let k = 0; k < 7; k++) deep = { message: `level ${k}`, cause: deep };
  for (const [name, e] of [["member 11", agg11], ["entry 11", rej11], ["35 props", props35], ["depth", deep]] as const) {
    const out = sendErrorForConsole(e, null);
    assert.equal(typeof out, "string", name); assert.ok(!/far\.(member|entry|prop|deep)/.test(String(out)), `${name}: ${out}`);
  }
  const small = Object.assign(new Error("ten"), { rejected: Array.from({ length: 10 }, (_, k) => `h${k}.test`) }); assert.equal(sendErrorForConsole(small, null), small, "at the limit and clean: unchanged");
});
ok("round 3 B: never throws: a throwing message getter, a throwing enumerable getter, a Proxy whose ownKeys throws", () => {
  const msgGetter = Object.defineProperty(new Error("x"), "message", { get() { throw new Error("no message"); } });
  const enumGetter = Object.defineProperty(new Error("y"), "boom", { enumerable: true, get() { throw new Error("no prop"); } });
  const proxy = new Proxy({ message: "z" }, { ownKeys() { throw new Error("no keys"); } });
  const causeGetter = Object.defineProperty(new Error("w"), "cause", { get() { throw new Error("no cause"); } });
  for (const [name, e] of [["message getter", msgGetter], ["enumerable getter", enumGetter], ["ownKeys Proxy", proxy], ["cause getter", causeGetter]] as const) {
    assert.equal(sendErrorForConsole(e, null), "[send error could not be read]", `${name}: normal mode scans every prop, so it falls back to the fixed text`);
    for (const to of [null, ["t@x.co"]]) {
      assert.doesNotThrow(() => sendErrorForConsole(e, to), name); assert.doesNotThrow(() => sendErrorText(e, to), name);
    }
  }
  for (const e of [msgGetter, causeGetter]) assert.equal(sendErrorText(e, ["t@x.co"]), "[send error could not be read]", "a getter the text itself reads");
  assert.doesNotThrow(() => emailLogDetail(1, null, { toString() { throw new Error("no string"); } } as unknown as string));
  assert.equal((emailLogDetail(1, null, { toString() { throw new Error("x"); } } as unknown as string) as { error: string }).error, "[send error could not be read]");
});
console.log(`652 email error log check: ${n} ok`);
