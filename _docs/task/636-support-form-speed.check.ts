// Task 636 — the support-form email reader and keywords() stay fast on odd emails, with identical results.
// Run: node_modules/.bin/tsx _docs/task/636-support-form-speed.check.ts      (SEED=123 N=200000 to repeat a run; a failure prints its seed and the input)
// Proves: (1) the old regex versions (copied below from 79fa872) and the new code give the same result on seeded random made-up form emails (html and
// text), on hand-made edge cases, and for the shared stripTags against /<[^>]+>/ and /<[^>]*>/ ("<>" included); (2) the slow inputs and their variants take
// under 100 ms at 80,000 and 200,000 characters, and normal form emails still read right. Made-up names and addresses only.
import assert from "node:assert/strict";
import { buildSupportFormBody, parseSupportFormEmail } from "../../src/lib/email/support-form";
import { keywords } from "../../src/lib/desk/suggest-reply-context";
import { stripTags } from "../../src/lib/text/strip-tags";

const N = Number(process.env.N ?? 200_000);
const SEED = Number(process.env.SEED ?? 636);

// ---- the old (regex) versions, copied unchanged from 79fa872 ----
const NAME_LABEL = /^\s*full\s*name\s*:\s*(.*)$/i, EMAIL_LABEL = /^\s*e-?mail\s*:\s*(.*)$/i, COMPANY_LABEL = /^\s*company\s*:\s*(.*)$/i;
const CATEGORY_LABEL = /^\s*category\s*:\s*(.*)$/i, SUBJECT_LABEL = /^\s*subject\s*:\s*(.*)$/i, CONCERN_LABEL = /^\s*concern\s*:/i, ATTACHMENT_LABEL = /^\s*attachment\s*:/i;
const FORM_MARKER = /details of form submission/i, EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const oldHtmlToText = (html: string) =>
  html.replace(/<\s*(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\s*\/?\s*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"').replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
function oldFieldValue(lines: string[], label: RegExp): string | null {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label);
    if (!m) continue;
    if (m[1].trim()) return m[1].trim();
    for (let j = i + 1; j < lines.length; j++) if (lines[j].trim()) return lines[j].trim();
    return null;
  }
  return null;
}
function oldConcern(lines: string[]): string {
  const start = lines.findIndex((l) => CONCERN_LABEL.test(l));
  if (start === -1) return "";
  const collected = [lines[start].replace(CONCERN_LABEL, "").trimStart()];
  for (let i = start + 1; i < lines.length; i++) { if (ATTACHMENT_LABEL.test(lines[i])) break; collected.push(lines[i]); }
  return collected.join("\n").trim();
}
function oldAttachmentUrl(text: string, html: string | null): string | null {
  if (html) { const nearLabel = html.match(/attachment[\s\S]{0,300}?href=["'](https?:\/\/[^"']+)["']/i); if (nearLabel) return nearLabel[1]; }
  const inText = text.match(/attachment\s*:\s*(https?:\/\/\S+)/i);
  if (inText) return inText[1].replace(/[)>\].,;'"]+$/, "");
  return null;
}
function oldParse(email: { html?: string | null; text?: string | null }) {
  const raw = email.text && email.text.trim() ? email.text : email.html ? oldHtmlToText(email.html) : "";
  if (!raw || !FORM_MARKER.test(raw)) return null;
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const rawEmail = oldFieldValue(lines, EMAIL_LABEL);
  const requesterEmail = rawEmail && EMAIL_RE.test(rawEmail) ? rawEmail.toLowerCase() : null;
  if (!requesterEmail) return null;
  return { requesterName: oldFieldValue(lines, NAME_LABEL), requesterEmail, company: oldFieldValue(lines, COMPANY_LABEL), category: oldFieldValue(lines, CATEGORY_LABEL),
    subject: oldFieldValue(lines, SUBJECT_LABEL), concern: oldConcern(lines), attachmentUrl: oldAttachmentUrl(raw, email.html ?? null) };
}

// ---- seeded random ----
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = <T,>(r: () => number, a: readonly T[]) => a[Math.floor(r() * a.length)];

const PIECES = ["Below are the details of form submission:", "fullName: Jane Doe", "email: jane@example.com", "Email : Bob.Test@Example.org", "company: Acme Inc.", "category: Technical issue",
  "subject: Login broken", "concern: ", "concern: it does not work", "attachment: https://files.example.test/a/b.png", "attachment: https://files.example.test/a/b.png).", "Attachment:",
  "attachment :  http://x.example/y>", "<br>", "<br/>", "<BR />", "<br  />", "< br >", "<br\n>", "</p>", "</P >", "</div>", "< / div>", "</tr>", "</li>", "</h1>", "</H6>", "</h7>", "</h>",
  "<p>", "<div class=\"a\">", "<span style='x'>", "<a href=\"https://files.example.test/z.pdf\">", "</a>", "<img src=x>", "<>", "<<", ">>", "<", ">", "< >", "<b", "<br ", "</p", "/>",
  "&nbsp;", "&amp;", "&lt;", "&gt;", "&quot;", "&#39;", "&apos;", "&amp;lt;", " ", "  ", "\t", "\n", "\n\n", "\r\n", " ", "x", "hello", "world", "?", ")", "))", ".", ",", ";", "'", "\"", "]", "https://a.example/q?x=1", "href=", "\r", "\u2028", "\u2029", "\r\r", "email:", "email: ", "email: x@y.z", "email: a@.", "email: a@..", "email: a@...", "email: a@.b", "email: a@b.", "email: @b.c", "email: a@@b.c", "email: a@b@c.d", "email: a@b.c.d", "email: a@b c.d", "email: a@b\u00a0.c", "email: a@b.\u2028c", "a@", "@", ".b", "fullName:", "fullName:  \r x", "company:  ", "category:\r", "subject:\u2028x", "subject: a\u2029 b", "company:\r\n x", "concern:\u2028 y", "attachment", "ATTACHMENT ", "mail", " "];
function randomEmail(r: () => number): { html?: string; text?: string } {
  const n = 1 + Math.floor(r() * 30);
  let s = r() < 0.7 ? "Below are the details of form submission:\n" : "";
  if (r() < 0.8) s += "email: ann@example.com\n";
  for (let i = 0; i < n; i++) s += pick(r, PIECES) + (r() < 0.4 ? "\n" : "");
  const mode = r();
  if (mode < 0.5) return { html: s };
  if (mode < 0.8) return { text: s, html: r() < 0.5 ? s : undefined };
  return { text: s };
}
const randomChars = (r: () => number, alphabet: readonly string[]) => { let s = ""; const n = Math.floor(r() * 40); for (let i = 0; i < n; i++) s += pick(r, alphabet); return s; };

let checks = 0;
function same(label: string, a: unknown, b: unknown, input: unknown, seed?: number) {
  try { assert.deepEqual(a, b); } catch (e) { console.log(`FAIL ${label} seed=${SEED} case=${seed ?? "-"}\ninput: ${JSON.stringify(input).slice(0, 400)}\nold:   ${JSON.stringify(a).slice(0, 300)}\nnew:   ${JSON.stringify(b).slice(0, 300)}`); throw e; }
  checks++;
}

// ---- 1. random form emails: whole parse result + the ticket body built from it ----
{
  const r = rng(SEED);
  let parsed = 0;
  for (let k = 0; k < N; k++) {
    const e = randomEmail(r);
    const o = oldParse(e), nw = parseSupportFormEmail({ html: e.html ?? null, text: e.text ?? null });
    same("parse", o, nw, e, k);
    if (nw) { parsed++; same("body", buildSupportFormBody(o!), buildSupportFormBody(nw), e, k); }
  }
  console.log(`ok   ${N} random made-up form emails: same result (${parsed} parsed to a submission, the rest null in both)`);
  assert.ok(parsed > N / 10, "the generator must produce enough parsable emails");
}
// ---- 1b. addresses and labels: random strings built from @ . spaces and line separators, in the email / name / company fields ----
{
  const r = rng(SEED + 3);
  const A = ["a", "b", "@", ".", ".", "@", " ", "\u00a0", "\r", "\u2028", "\u2029", "\t", "x.y", "\n"] as const;
  const LABELS = ["email:", "e-mail:", "E mail:", "fullName:", "full name :", "company:", "category:", "subject:", "concern:", "attachment:"] as const;
  for (let k = 0; k < N; k++) {
    const body = "details of form submission\nemail: " + randomChars(r, A) + "\n" + pick(r, LABELS) + randomChars(r, A) + "\n" + pick(r, LABELS) + randomChars(r, A);
    const o = oldParse({ text: body }), nw = parseSupportFormEmail({ html: null, text: body });
    same("parse addresses/labels", o, nw, body, k);
    const h = oldParse({ html: body }), nh = parseSupportFormEmail({ html: body, text: null });
    same("parse addresses/labels html", h, nh, body, k);
  }
  console.log(`ok   ${N} random address / label lines (spaces, dots, @, CR, U+2028, U+2029): same result as the old regexes, text and html`);
}
// ---- 2. stripTags against the two regexes, random strings heavy in < > ----
{
  const r = rng(SEED + 1);
  const A = ["<", ">", "<>", "a", "b", " ", "\n", "<a>", "</p>", "<<", ">>", "x y", "&"] as const;
  for (let k = 0; k < N; k++) {
    const s = randomChars(r, A);
    same("stripTags space", s.replace(/<[^>]+>/g, " "), stripTags(s), s, k);
    same("stripTags empty", s.replace(/<[^>]+>/g, ""), stripTags(s, ""), s, k);
    same("stripTags <> counts", s.replace(/<[^>]*>/g, " "), stripTags(s, " ", true), s, k);
    same("stripTags <> counts, empty", s.replace(/<[^>]*>/g, ""), stripTags(s, "", true), s, k);
  }
  console.log(`ok   ${N} random strings x 4 modes: stripTags equals the regexes (including "<>" with and without emptyIsTag)`);
}
// ---- 3. keywords(): the old function (copied from 79fa872) against the new one on random text ----
{
  const STOP = new Set(("the and for are but not you your with this that have has had was were will would could should can may our out about from they them their there what when where which while who why how all any "
    + "been being into than then also just more most some such only over very hello thanks thank regards best dear hi please let know get got need want like").split(/\s+/));
  const oldKeywords = (text: string): Set<string> => {
    const out = new Set<string>();
    for (const w of text.toLowerCase().replace(/<[^>]*>/g, " ").split(/[^a-z0-9]+/)) {
      if (w.length < 3 || STOP.has(w)) continue;
      out.add(w.length > 5 ? w.replace(/(ing|ed|es|s)$/, "") : w.replace(/s$/, ""));
    }
    return out;
  };
  const r = rng(SEED + 2);
  const A = ["<", ">", "<>", "<b>", "</b>", "login", "Logins", "reset", "passwords", "FAQ", " ", "\n", "ing", "ed", "the", "and", "a1", "<br/>", "x", "!", "<A HREF=Q>", "Websites"] as const;
  for (let k = 0; k < N; k++) {
    const s = randomChars(r, A);
    same("keywords", [...oldKeywords(s)].sort(), [...keywords(s)].sort(), s, k);
  }
  console.log(`ok   ${N} random texts: keywords() gives the same set as before`);
}
// ---- 4. hand-made edge cases (whole-parse, old vs new) ----
const EDGE: { html?: string | null; text?: string | null }[] = [
  { html: "<p>Below are the details of form submission:</p><br>email: a@example.com<br />fullName: Jane<BR  /> concern: hi &amp; bye</div>attachment: <a href='https://f.example/x.pdf'>x</a>" },
  { text: "details of form submission\nemail: a@example.com\nconcern: help\nattachment: https://f.example/x.png)))." },
  { text: "details of form submission\nemail: a@example.com\nattachment: https://f.example/x.png)>].,;'\"" },
  { text: "details of form submission\nemail: a@example.com\nattachment: https://f.example/)))" },
  { html: "details of form submission<br\n>email: a@example.com</h1\n>fullName: B</ h2>x< /p>y<br/ >z<br / >w" },
  { html: "details of form submission<>email: a@example.com<br" },
  { html: "details of form submission<br>email: a@example.com<<br>q<br<br>>" },
  { html: "details of form submission\nemail: a@example.com\n<a>", text: "  " },
  { html: "details of form submission<br>email: a@example.com</h7></h0></hx></ p>" },
  { html: "<BR>details of form submission</Div> <br / >email: a@example.com" },
  { text: "no marker here" }, { text: "" }, { html: null, text: null },
];
EDGE.forEach((e, i) => same("edge", oldParse(e), parseSupportFormEmail({ html: e.html ?? null, text: e.text ?? null }), e, i));
console.log(`ok   ${EDGE.length} hand-made edge cases`);

// ---- 5. normal form emails still read right ----
{
  const html = '<img src="b.png"><p>Below are the details of form submission:</p><p>fullName: Jane Doe<br>email: Jane@Example.com<br>company: Acme Inc.<br>category: Technical issue<br>subject: Login broken<br>concern: I can\'t log in<br>since Monday &amp; it&#39;s urgent<br>attachment: <a href="https://files.example.test/a/1788.png">https://files.example.test/a/1788…</a></p>';
  const f = parseSupportFormEmail({ html, text: null })!;
  assert.deepEqual(f, { requesterName: "Jane Doe", requesterEmail: "jane@example.com", company: "Acme Inc.", category: "Technical issue", subject: "Login broken",
    concern: "I can't log in\nsince Monday & it's urgent", attachmentUrl: "https://files.example.test/a/1788.png" });
  const t = parseSupportFormEmail({ html: null, text: "Below are the details of form submission:\n\nfullName: Bob\nemail: bob@example.org\nconcern: hi\nattachment: https://files.example.test/q.pdf)." })!;
  assert.equal(t.requesterName, "Bob"); assert.equal(t.attachmentUrl, "https://files.example.test/q.pdf"); assert.equal(t.concern, "hi");
  assert.equal(parseSupportFormEmail({ html: null, text: "nothing" }), null);
  checks += 5;
  console.log("ok   normal form emails (html and text) give name, email, company, category, subject, message and attachment");
}

// ---- 6. speed: odd inputs at 80,000 and 200,000 characters, under 100 ms; the text must arrive whole ----
const HEAD = "Below are the details of form submission:\nemail: a@example.com\nconcern: ";
const SLOW: Record<string, (n: number) => { html?: string; text?: string }> = {
  "html: many <, no >": (n) => ({ html: HEAD + "<".repeat(n) }),
  "html: <a repeated, no >": (n) => ({ html: HEAD + "<a".repeat(n / 2) }),
  "html: <br + spaces": (n) => ({ html: HEAD + "<br" + " ".repeat(n) }),
  "html: <br + spaces + x": (n) => ({ html: HEAD + "<br" + " ".repeat(n) + "x" }),
  "html: < + spaces": (n) => ({ html: HEAD + "<" + " ".repeat(n) }),
  "html: <br + spaces + /": (n) => ({ html: HEAD + "<br" + " ".repeat(n / 2) + "/" + " ".repeat(n / 2) }),
  "html: (<br + 9 spaces) repeated": (n) => ({ html: HEAD + "<br         ".repeat(n / 12) }),
  "html: </ + spaces repeated": (n) => ({ html: HEAD + "</ p ".repeat(n / 5) }),
  "html: < repeated with spaces": (n) => ({ html: HEAD + "< ".repeat(n / 2) }),
  "html: <br + tabs/newlines": (n) => ({ html: HEAD + "<br" + "\n\t ".repeat(n / 3) }),
  "html: </h + many digits": (n) => ({ html: HEAD + "</h" + "1".repeat(n) }),
  "html: attachment repeated": (n) => ({ html: HEAD + "attachment ".repeat(n / 11) }),
  "html: attachment + 300 chars repeated": (n) => ({ html: HEAD + ("attachment " + "x".repeat(290)).repeat(n / 300) }),
  "html: many tags": (n) => ({ html: HEAD + "<b>x</b>".repeat(n / 8) }),
  "text: link ending in many ) then a letter": (n) => ({ text: HEAD + "x\nattachment: https://a.example/" + ")".repeat(n) + "z" }),
  "text: link ending in many ) only": (n) => ({ text: HEAD + "x\nattachment: https://a.example/" + ")".repeat(n) }),
  "text: link ending in mixed marks then a letter": (n) => ({ text: HEAD + "x\nattachment: https://a.example/" + ").,;'\"]>".repeat(n / 8) + "z" }),
  "text: many links": (n) => ({ text: HEAD + "x\n" + "attachment: https://a.example/)) ".repeat(n / 32) }),
  "text: many blank lines": (n) => ({ text: HEAD + "\n".repeat(n) }),
  "text: blank lines then label": (n) => ({ text: "Below are the details of form submission:\nemail: a@example.com\ncompany:" + "\n".repeat(n) }),
  "text: lines of spaces": (n) => ({ text: HEAD + " \n".repeat(n / 2) }),
  "text: label + many spaces": (n) => ({ text: "Below are the details of form submission:\nemail: a@example.com\nfull" + " ".repeat(n) + "nam" }),
  "text: label + many spaces + colon": (n) => ({ text: "Below are the details of form submission:\nemail: a@example.com\nfull name" + " ".repeat(n) }),
  "text: attachment + many spaces": (n) => ({ text: HEAD + "attachment" + " ".repeat(n) + "x" }),
  "text: attachment: + many spaces + http": (n) => ({ text: HEAD + "attachment:" + " ".repeat(n) + "http://" }),
  "text: concern repeated": (n) => ({ text: "Below are the details of form submission:\nemail: a@example.com\n" + "concern:\n".repeat(n / 9) }),
  "text: email label repeated, no valid email": (n) => ({ text: "Below are the details of form submission:\n" + "email: nope\n".repeat(n / 12) }),
  "text: email label + a@ + many dots + @ (EMAIL_RE)": (n) => ({ text: "details of form submission\nemail: a@" + ".".repeat(n) + "@\n" }),
  "text: email a@.b.b.b... then ' x'": (n) => ({ text: "details of form submission\nemail: a@" + ".b".repeat(n / 2) + " x\n" }),
  "text: email a@ many dots then letter space": (n) => ({ text: "details of form submission\nemail: a@" + ".".repeat(n) + " x\n" }),
  "text: email a@x + many dots + \\u2028": (n) => ({ text: "details of form submission\nemail: a@x" + ".".repeat(n) + "\u2028\n" }),
  "html: email a@ many dots @": (n) => ({ html: "details of form submission<br>email: a@" + ".".repeat(n) + "@<br>" }),
  "text: email: many spaces then x\\ry (lone CR)": (n) => ({ text: "details of form submission\nemail: a@b.example\nfullName:" + " ".repeat(n) + "x\ry\n" }),
  "text: label + spaces + U+2028": (n) => ({ text: "details of form submission\nemail: a@b.example\nfullName:" + " ".repeat(n) + "x\u2028y\n" }),
  "text: label + spaces + U+2029": (n) => ({ text: "details of form submission\nemail: a@b.example\ncompany:" + " ".repeat(n) + "x\u2029y\n" }),
  "text: all five labels with spaces + CR": (n) => ({ text: "details of form submission\nemail:" + " ".repeat(n / 5) + "a@b.example\rz\nfullName:" + " ".repeat(n / 5) + "x\ry\ncompany:" + " ".repeat(n / 5) + "x\ry\ncategory:" + " ".repeat(n / 5) + "x\ry\nsubject:" + " ".repeat(n / 5) + "x\ry\n" }),
  "text: email label with lone CR, many lines": (n) => ({ text: "details of form submission\n" + "email:  x\ry\n".repeat(n / 13) }),
  "text: label then spaces + separators mixed": (n) => ({ text: "details of form submission\nemail: a@b.example\nfullName:" + " \r\u2028 \u2029".repeat(n / 5) + "x\r\n" }),
  "text: spaces before the label": (n) => ({ text: "details of form submission\nemail: a@b.example\n" + " ".repeat(n) + "fullName: x\r" }),
  "text: spaces between label and colon": (n) => ({ text: "details of form submission\nemail: a@b.example\nfull" + " ".repeat(n) + "name" + " ".repeat(n) + "x\r" }),
  "text: spaces between e and mail": (n) => ({ text: "details of form submission\ne-" + " ".repeat(n) + "mail: a@b.c" }),
  "text: concern label + spaces + colon missing": (n) => ({ text: "details of form submission\nemail: a@b.example\nconcern" + " ".repeat(n) + "\u2028x" }),
  "text: concern label spaces both sides + separators": (n) => ({ text: "details of form submission\nemail: a@b.example\n" + " ".repeat(n / 2) + "concern" + " ".repeat(n / 2) + ":\rx\u2028\nattachment" + " ".repeat(n) + ":\r" }),
  "text: attachment: + spaces + url + CR": (n) => ({ text: "details of form submission\nemail: a@b.example\nattachment:" + " ".repeat(n) + "https://x.example/a\r)))" }),
  "text: attachment repeated with colon, spaces": (n) => ({ text: "details of form submission\nemail: a@b.example\n" + "attachment :  \u2028".repeat(n / 17) }),
  "html: attachment + href repeated, no closing quote": (n) => ({ html: "details of form submission<br>email: a@b.example<br>" + "attachment href=\"https://x.example/".repeat(n / 34) }),
  "html: attachment ...300 chars then href repeated": (n) => ({ html: "details of form submission<br>email: a@b.example<br>" + ("attachment" + " ".repeat(290) + "href=\"").repeat(n / 300) }),
  "html: label variants in tags": (n) => ({ html: "details of form submission<br>email:<b>" + " ".repeat(n) + "</b>a@b.c<br>fullName:" + " ".repeat(n) + "x&#13;y" }),
  "text: one huge line": (n) => ({ text: HEAD + "word ".repeat(n / 5) }),
};
let worst = 0, worstName = "";
for (const n of [80_000, 200_000]) {
  for (const [name, make] of Object.entries(SLOW)) {
    const e = make(n);
    const t0 = performance.now();
    const res = parseSupportFormEmail({ html: e.html ?? null, text: e.text ?? null });
    const ms = performance.now() - t0;
    if (ms > worst) { worst = ms; worstName = `${name} @${n}`; }
    assert.ok(ms < 100, `${name} @${n}: ${ms.toFixed(1)} ms`);
    if (res && name.includes("one huge line")) assert.ok(res.concern.length >= n - 200, "the message arrives whole (not cut)");
    if (res && name.includes("many blank lines")) assert.equal(res.concern, "");
    checks++;
  }
}
console.log(`ok   ${Object.keys(SLOW).length} odd inputs x 2 sizes (80,000 and 200,000 characters): all under 100 ms; slowest ${worst.toFixed(1)} ms (${worstName})`);
{
  const K: Record<string, (n: number) => string> = {
    "many <, no >": (n) => "<".repeat(n), "<a repeated": (n) => "<a".repeat(n / 2), "< + spaces": (n) => "< ".repeat(n / 2), "many >": (n) => ">".repeat(n),
    "many <>": (n) => "<>".repeat(n / 2), "normal words": (n) => "login problem with the website ".repeat(n / 31), "tags": (n) => "<b>hi</b> ".repeat(n / 10), "long word": (n) => "a".repeat(n),
    "s run": (n) => "x" + "s".repeat(n), "ed repeated": (n) => "ed".repeat(n / 2),
  };
  let w = 0;
  for (const n of [80_000, 200_000]) for (const [name, make] of Object.entries(K)) {
    const s = make(n); const t0 = performance.now(); keywords(s); const ms = performance.now() - t0; w = Math.max(w, ms);
    assert.ok(ms < 100, `keywords ${name} @${n}: ${ms.toFixed(1)} ms`); checks++;
  }
  console.log(`ok   keywords(): ${Object.keys(K).length} odd inputs x 2 sizes all under 100 ms; slowest ${w.toFixed(1)} ms`);
}
console.log(`636 support-form speed: all checks passed (${checks} comparisons and timings)`);
