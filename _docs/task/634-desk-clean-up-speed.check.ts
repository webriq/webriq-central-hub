// Task 634 — Desk text clean-up stays fast on odd emails, with identical output. Run: node_modules/.bin/tsx _docs/task/634-desk-clean-up-speed.check.ts
//   SEED=123 N=200000 node_modules/.bin/tsx _docs/task/634-desk-clean-up-speed.check.ts   (a failure prints its seed and the input, so it can be repeated)
// Proves: (1) the old regex versions (copied below, task 596 as of ee72bd7) and the new scanners give the same output on seeded random input, on
// hand-made edge cases and on made-up addresses around the BODY_MAX cut; (2) both slow inputs and their variants take under 100 ms at 80,000 and
// 200,000 characters; (3) no address reaches the model unmasked. Made-up addresses only.
import assert from "node:assert/strict";
import { BODY_MAX, FORWARD_START, QUOTE_START, hasCssDeclaration, htmlToText, maskAddresses, prepareTriageText } from "../../src/lib/desk/triage";
import { splitMessage } from "../../src/lib/desk/suggest-reply-split";
import { stripQuotedHeader } from "../../src/lib/desk/suggest-reply-context";

const N = Number(process.env.N ?? 200_000);
const SEED = Number(process.env.SEED ?? 634);

// ---- the old (regex) versions, copied unchanged from ee72bd7 ----
const oldMask = (text: string) => text.replace(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "…@$1");
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#34": '"' };
const safeChar = (code: number) => (Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ");
const oldDecode = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => safeChar(Number(d))).replace(/&([a-z]+|#\d+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
const oldHtmlToText = (html: string) =>
  oldDecode(
    html
      .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  );
const oldDecl = (line: string) => /\b[a-z-]+\s*:\s*[^;]+;/.test(line);
const oldLooksLikeCss = (line: string) => /[{};]/.test(line) && oldDecl(line) && !/[.!?]\s*$/.test(line) && (line.match(/[{};]/g)?.length ?? 0) >= 2;
const HEADER_LINE = /^(From|To|Cc|Bcc|Date|Sent|Subject|Van|Aan|Datum|Onderwerp|Verzonden):\s/i;
const SIGNATURE_START = [/^--\s*$/, /^Sent from my /i, /^Verzonden vanaf mijn /i];
function oldPrepare(input: { html?: string | null; text?: string | null }): string {
  const raw = input.text && input.text.trim() ? input.text : input.html ? oldHtmlToText(input.html) : "";
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim());
  const out: string[] = [];
  let inForwardHeader = false;
  let inSignature = false;
  for (const line of lines) {
    if (QUOTE_START.some((re) => re.test(line))) break;
    if (line.startsWith(">")) continue;
    if (FORWARD_START.some((re) => re.test(line))) { inForwardHeader = true; inSignature = false; continue; }
    if (inForwardHeader) { if (HEADER_LINE.test(line) || line === "") continue; inForwardHeader = false; }
    if (SIGNATURE_START.some((re) => re.test(line))) { inSignature = true; continue; }
    if (inSignature) continue;
    if (oldLooksLikeCss(line)) continue;
    out.push(line);
  }
  return oldMask(out.join("\n").replace(/\n{3,}/g, "\n\n").trim()).slice(0, BODY_MAX).trim();
}

// ---- seeded random input (mulberry32): the same SEED gives the same strings ----
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gen = (r: () => number, tokens: string[], min: number, max: number) => { const n = min + Math.floor(r() * (max - min + 1)); let s = ""; for (let i = 0; i < n; i++) s += tokens[Math.floor(r() * tokens.length)]; return s; };
const ADDR = ["a", "B", "1", "_", "%", "+", "-", ".", ".", "@", "@", "..", "com", "org", "x", "co", "c1", "ab", "é", " ", "\n", "<", ">", "…", "I", "\u0130"];
const HTML = ["<", ">", "<>", "<style", "<STYLE", "</style>", "</Style>", "<script", "</script>", "<head", "<header", "<title", "</title>", "</head>", "<!--", "-->", "<!-->", "<!--->", "<br", "<br/>", "<br >", "</p>", "</div>", "&#x41;", "&#65;", "&amp;", "&lt;", "&", "#", ";", "x", "a@b.com", " ", "\n", "\t", "/", "-", "\u0130", "\u017f", "\u212a", "color:red;", "{", "}"];
const LINE = ["a", "-", "A", "1", "_", ":", ":", ";", ";", " ", "\t", "\u000b", "\u2028", "{", "}", ".", "!", "?", "x:y;", "color:red;", "é", "\u00a0", "ab"];
const PREP = [...HTML, ...ADDR, "On Mon wrote:", "\n> quoted", "\n-- \n", "\nSent from my phone\n", "\n---------- Forwarded message ---------\nFrom: x\n", "\n", "\n\n\n", "{a:b;}", "text ", "user@example.com ", "\r\n"];
const POOLS: [string, string[]][] = [["mask", ADDR], ["html", HTML], ["css", LINE], ["prepare", PREP]];

let failures = 0;
const fail = (name: string, seed: number, input: string, a: unknown, b: unknown) => { failures++; if (failures <= 5) console.log(`DIFF ${name} seed=${seed}\n  input=${JSON.stringify(input.slice(0, 300))}\n  old=${JSON.stringify(String(a).slice(0, 200))}\n  new=${JSON.stringify(String(b).slice(0, 200))}`); };

function same(name: string, input: string, oldF: (s: string) => unknown, newF: (s: string) => unknown, seed: number) {
  const a = oldF(input), b = newF(input);
  if (a !== b) fail(name, seed, input, a, b);
}

// 1. hand-made cases (the manager's list plus the cut cases)
const FIXED_MASK = ["a@.com", "a@..com", "a@b.com.x", "a@b.c1", "a@b.com-", "a@b@c.com", "a@b.com@d.org", "a@b.com.c@d.org", "a@b.comx@y.org", "a@b.co.m", "a@b.c", "a@b.cc", "a@b.com.", "a@b..", "..@a.com", "@a.com", "a@", "@", "a@@b.com", "a.b@c-d.e.fg", "x a@b.com y c@d.org", "é@b.com", "a@é.com", "a@b.çom", "A@B.COM", "a@b.c0m", "a@b-.com", "a@-.com", "a%b+c_d@e.fr", "a@b.com@", "a@b.com.@c.de", "a@b.xx.yy", "a@1.23", "a@b.12.ab", "me@x.org, you@y.org"];
for (const t of FIXED_MASK) same("fixed mask", t, oldMask, maskAddresses, 0);
assert.equal(maskAddresses("a@.com"), "a@.com", "a@.com is not an address");
assert.equal(maskAddresses("a@..com"), "…@..com", "a@..com is");
assert.equal(maskAddresses("a@b.com.x"), "…@b.com.x", "a@b.com.x: the domain ends after com");
assert.equal(maskAddresses("a@b.c1"), "a@b.c1");
assert.equal(maskAddresses("a@b.com-"), "…@b.com-");
assert.equal(maskAddresses("a@b@c.com"), "a@…@c.com", "the first @ has no domain; the second has the local part 'b'");
const FIXED_HTML = ["<>", "<<>", "<>>", "<\n>", "a<b", "a<b>c<d", "<a>b<", "<<<>>>", "<<<", ">>>", "<style", "<style>", "<style><style></style>", "<style></script></style>", "<script></style>x", "<STYLE>a</style>b", "<style>a</STYLE>b<Style>c</sTYLE>", "<head><title>t</title></head>x", "<header>x</header>", "<!-->x-->y", "<!--->x", "<!---->x", "<!-- a --> b <!-- c", "<style>a<!-- </style> -->b", "<!-- <style> --> a </style>", "<style><!-- </style> --> b", "<br><br/><br /><br\n/>x", "<p>a</p><div>b</div>", "<style>x</style", "a<style>b", "<styl", "<style\u0130>x</style>", "\u017ftyle", "&#x41;&amp;&lt;b&gt;", "<b>1 < 2 > 0</b>", "<a href='x>y'>z</a>", "<!-- unclosed <b>x</b>", "<title>x", "<head>", "x</head>", "<style a=1>x</style>", "<style/>y</style>", "<script>if (a<b) {}</script>z"];
for (const t of FIXED_HTML) same("fixed html", t, oldHtmlToText, htmlToText, 0);
assert.equal(htmlToText("<>"), "<>"); assert.equal(htmlToText("a<>>b"), "a<>>b"); assert.equal(htmlToText("x<\n>y"), "x y"); assert.equal(htmlToText("a<b>c<d"), "a c<d", "a < after the last > stays");
const FIXED_CSS = ["a:b;", "a: b;", "a :b;", "a:;", "a: ;", "a:b", "A:b;", "1a:b;", "_a:b;", "-a:b;", "a-:b;", "a-b:c;", "aB:c;", "Ab:c;", "a1:b;", "1:b;", "x 1a:b;", "x a:b;", "x A-a:b;", "x_a:b;", "color:red;", "color : red ;", "color:red", ":;", "::;", "a::;", "a:b:c;", "a;b:c", "{a:b;}", "a\u000b:b;", "a \u2028 :b;", "é:b;", "éa:b;", "aé:b;", "a:\u00a0;", "a:  ;"];
for (const t of FIXED_CSS) { if (oldDecl(t) !== hasCssDeclaration(t)) fail("fixed css", 0, t, oldDecl(t), hasCssDeclaration(t)); }
assert.equal(hasCssDeclaration("a:;"), false); assert.equal(hasCssDeclaration("a: ;"), true); assert.equal(hasCssDeclaration("Ab:c;"), false, "no word boundary inside a word");

// 2. around the BODY_MAX cut: an address that starts, straddles or ends at the cut is masked before the cut, so nothing of it gets through
const ADDRS = ["jane.doe@acme.example.com", "a@b.co", "x_y+z@sub.example.org", "q@w.ee"];
for (const addr of ADDRS) for (let pad = BODY_MAX - addr.length - 6; pad <= BODY_MAX + 6; pad++) for (const sep of [" ", "\n", "."]) {
  const t = "x".repeat(Math.max(0, pad)) + sep + addr + " end";
  const a = oldPrepare({ text: t }), b = prepareTriageText({ text: t });
  if (a !== b) fail("cut", 0, `pad=${pad} ${addr}`, a, b);
  assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(b), `no unmasked address in the output (pad=${pad}, ${addr})`);
  assert.ok(b.length <= BODY_MAX);
}
const longLocal = "l".repeat(5000) + "@example.com";
assert.ok(!/@example\.com/.test(prepareTriageText({ text: longLocal })) || prepareTriageText({ text: longLocal }).startsWith("…@"), "a long local part before a valid domain is masked whole");
assert.equal(prepareTriageText({ text: "see " + longLocal }), oldPrepare({ text: "see " + longLocal }));

// 3. seeded random: at least N strings per function; short ones plus a few thousand characters long
for (const [name, tokens] of POOLS) {
  const r = rng(SEED + name.length);
  for (let i = 0; i < N; i++) {
    const seed = SEED * 1_000_003 + i; const rr = rng(seed);
    const s = gen(rr, tokens, 0, i % 2000 === 0 ? 4000 : 40);
    if (name === "mask") same(name, s, oldMask, maskAddresses, seed);
    else if (name === "html") same(name, s, oldHtmlToText, htmlToText, seed);
    else if (name === "css") { if (oldDecl(s) !== hasCssDeclaration(s)) fail(name, seed, s, oldDecl(s), hasCssDeclaration(s)); }
    else { const a = oldPrepare({ text: s }), b = prepareTriageText({ text: s }); if (a !== b) fail(name + " text", seed, s, a, b); const h = oldPrepare({ html: s }), g = prepareTriageText({ html: s }); if (h !== g) fail(name + " html", seed, s, h, g); }
  }
  void r;
}
assert.equal(failures, 0, `${failures} differences between the old and the new functions (the first ones are printed above; repeat with SEED=<seed from the output>)`);
console.log(`identical: ${N} random strings each for maskAddresses, htmlToText, the CSS test and prepareTriageText (text and html), seed ${SEED}`);

// 4. speed: the odd inputs, each under 100 ms at 80,000 and 200,000 characters
const rep = (s: string, n: number) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const INPUTS: [string, (n: number) => { text?: string; html?: string }][] = [
  ["letters, no space", (n) => ({ text: "a".repeat(n) })],
  ["'<' only", (n) => ({ html: "<".repeat(n) })],
  ["'<' with a late '>'", (n) => ({ html: "<".repeat(n) + ">" })],
  ["'<' then '>' only after a text", (n) => ({ html: "<".repeat(n) + " hi >" })],
  ["'<style' repeated, no '>'", (n) => ({ html: rep("<style", n) })],
  ["'<style ' repeated, no '>' or closing tag", (n) => ({ html: rep("<style ", n) })],
  ["'<style>' repeated, no closing tag", (n) => ({ html: rep("<style>", n) })],
  ["'<script' / '<head' / '<title' mixed, no closing tag", (n) => ({ html: rep("<script<head <title>", n) })],
  ["'<!--' repeated, no end", (n) => ({ html: rep("<!--", n) })],
  ["'<!-->' repeated", (n) => ({ html: rep("<!-->", n) })],
  ["'<br' repeated", (n) => ({ html: rep("<br", n) })],
  ["'<br ' repeated", (n) => ({ html: rep("<br ", n) })],
  ["'</' repeated", (n) => ({ html: rep("</", n) })],
  ["'&#x' with hex digits, no ';'", (n) => ({ html: "&#x" + "a".repeat(n) })],
  ["'&a' repeated", (n) => ({ html: rep("&a", n) })],
  ["'a.' repeated", (n) => ({ text: rep("a.", n) })],
  ["'a@' repeated", (n) => ({ text: rep("a@", n) })],
  ["'@' only", (n) => ({ text: "@".repeat(n) })],
  ["'a@b' repeated (domain without a dot)", (n) => ({ text: rep("a@b", n) })],
  ["'a@b.' repeated", (n) => ({ text: rep("a@b.", n) })],
  ["'a@.' repeated", (n) => ({ text: rep("a@.", n) })],
  ["one long domain run after '@'", (n) => ({ text: "a@" + "b".repeat(n) })],
  ["one long domain run with dots", (n) => ({ text: "a@" + "b.".repeat(n / 2) })],
  ["long local part, then a valid address", (n) => ({ text: "a".repeat(n) + " x@y.com" })],
  ["long local part directly followed by a valid address", (n) => ({ text: "a".repeat(n) + "@y.com" })],
  ["long run of dots", (n) => ({ text: ".".repeat(n) })],
  ["CSS-looking line: '{' then 'a:' repeated", (n) => ({ text: "{" + rep("a:", n) })],
  ["CSS-looking line: '{;' then 'x:y ' repeated", (n) => ({ text: "{;" + rep("x:y ", n) })],
  ["':' repeated with a late ';'", (n) => ({ text: "{" + ":".repeat(n) + ";" })],
  ["'a:' with spaces repeated", (n) => ({ text: "{" + rep("a :  ", n) })],
  ["'.' then long whitespace", (n) => ({ text: "a.\u000b" + "\u000b".repeat(n) + "x" })],
  ["many short lines", (n) => ({ text: rep("a b c\n", n) })],
  ["'From: ' lines", (n) => ({ text: rep("From: a\n", n) })],
  ["'-' and spaces", (n) => ({ text: rep("- ", n) })],
];
const timings: string[] = [];
let worst = 0;
for (const [name, mk] of INPUTS) {
  const row: string[] = [];
  for (const n of [80_000, 200_000]) {
    const input = mk(n);
    for (const [label, f] of [["prepare", () => prepareTriageText(input)], ["mask", () => maskAddresses(input.text ?? input.html ?? "")], ["html", () => htmlToText(input.html ?? input.text ?? "")], ["split client", () => splitMessage(input.html ?? input.text ?? "", "client")], ["split staff", () => splitMessage(input.html ?? input.text ?? "", "staff")], ["stripQuoted", () => stripQuotedHeader(input.text ?? "")]] as [string, () => unknown][]) {
      const t0 = performance.now(); f(); const ms = performance.now() - t0; worst = Math.max(worst, ms);
      if (ms >= 100) failures++, console.log(`SLOW ${name} n=${n} ${label}: ${Math.round(ms)} ms`);
      if (label === "prepare") row.push(`${n / 1000}k ${Math.round(ms)}`);
    }
  }
  timings.push(`${name.padEnd(52)} ${row.join(" | ")} ms`);
}
console.log(timings.join("\n"));
console.log(`slowest of all (prepare, mask, html, splitMessage, stripQuotedHeader): ${Math.round(worst)} ms`);
assert.equal(failures, 0, "some input took 100 ms or more");

// 5. the old behaviour on normal mail is untouched (sample from the task-596/629 style messages)
const MAILS = ["Hi,\n\nPlease update the phone number to 020 555 0100.\nThanks,\nSam <sam@example.com>\n\n-- \nSam Client", "<p>Hello</p><style>p{color:red}</style><div>Bye &amp; thanks <b>Sam</b></div><!-- hidden -->", "On Mon, 1 Dec 2026, Support <help@example.com> wrote:\n> old\n", "---------- Forwarded message ---------\nFrom: Billing <billing@example.com>\nDate: Mon\nSubject: x\n\nGood news, refund approved.\n"];
for (const m of MAILS) { assert.equal(prepareTriageText({ text: m }), oldPrepare({ text: m })); assert.equal(prepareTriageText({ html: m }), oldPrepare({ html: m })); }
console.log("634 desk clean-up speed: all checks passed");
