// Task 596 — AI triage of incoming Desk email: pure checks. Run with `npx tsx _docs/task/596-email-triage.check.ts`.
// Fixtures are SYNTHETIC (modelled on the December first messages; no real client text in the repo). The last block reads the email poll
// source to prove the order: classify → insert → record → (gated) customer email → message insert → mood alert.
import { readFileSync } from "node:fs";
import { TICKET_KINDS } from "../../src/lib/desk/ticket-kind";
import {
  BODY_MAX, EVIDENCE_MAX, REASON_TO_KIND, TRIAGE_REASONS, TRIAGE_SYSTEM_PROMPT, buildTriagePrompt, evidenceFound, htmlToText, isMoodShownOnRow, isStaffDomain,
  isTriageMissing, maskAddresses, neverHiddenBecause, triageWriteFailure, moodNeedsAlert, parseMode, parseMood, parseThreshold, parseTriage, prepareTriageText, routeTriage,
  senderDomainOf, toTriageView, type Triage,
} from "../../src/lib/desk/triage";
import { buildMoodAlertEmail } from "../../src/lib/email/mood-alert-email";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };

// ── Mapping ──────────────────────────────────────────────────────────────────
ok("every reason maps to a kind", TRIAGE_REASONS.every((r) => REASON_TO_KIND[r] !== undefined));
ok("every mapped kind is one of 594's TICKET_KINDS", Object.values(REASON_TO_KIND).every((k) => (TICKET_KINDS as readonly string[]).includes(k)));
ok("newsletter → marketing, notification/auto_reply → automated", REASON_TO_KIND.newsletter === "marketing" && REASON_TO_KIND.notification === "automated" && REASON_TO_KIND.auto_reply === "automated");

// ── parseTriage (fail open) ──────────────────────────────────────────────────
const seen = "Subject: Foutcode 500 betaalpagina\nDe betaalpagina geeft foutcode 500. Klanten kunnen niet afrekenen.";
const raw = (o: Partial<{ ticket: unknown; severity: unknown; mood: unknown; confidence: unknown }> = {}) => ({
  ticket: { value: "TICKET", reason: null, evidence: "foutcode 500" },
  severity: { value: "CRITICAL", evidence: "Klanten kunnen niet afrekenen" },
  mood: { value: "NEUTRAL", evidence: "De betaalpagina geeft foutcode 500." },
  confidence: 95,
  ...o,
});
const t1 = parseTriage(raw(), seen);
ok("a valid ticket parses", !!t1 && t1.ticket === "TICKET" && t1.severity === "CRITICAL" && t1.reason === null && t1.confidence === 95);
ok("evidence found (case/space-insensitive)", !!t1 && t1.evidence.ok.ticket && t1.evidence.ok.severity && t1.evidence.ok.mood);
const t2 = parseTriage(raw({ mood: { value: "IRATE", evidence: "THIS IS UNACCEPTABLE" } }), seen);
ok("an invented quote is kept but flagged", !!t2 && t2.evidence.mood === "THIS IS UNACCEPTABLE" && !t2.evidence.ok.mood);
ok("NON_TICKET without a reason → null (fail open)", parseTriage(raw({ ticket: { value: "NON_TICKET", reason: null, evidence: "x" } }), seen) === null);
const t3 = parseTriage(raw({ ticket: { value: "TICKET", reason: "spam", evidence: "x" } }), seen);
ok("TICKET with a stray reason stays TICKET, reason dropped", !!t3 && t3.ticket === "TICKET" && t3.reason === null);
const t4 = parseTriage(raw({ severity: { value: null, evidence: "" } }), seen);
ok("TICKET without a severity → NORMAL", !!t4 && t4.severity === "NORMAL");
const t5 = parseTriage(raw({ ticket: { value: "NON_TICKET", reason: "newsletter", evidence: "unsubscribe" }, severity: { value: "HIGH", evidence: "x" } }), seen);
ok("NON_TICKET drops any severity", !!t5 && t5.severity === null && t5.reason === "newsletter");
ok("bad enum → null", parseTriage(raw({ mood: { value: "ANGRY", evidence: "x" } }), seen) === null);
ok("confidence out of range → null", parseTriage(raw({ confidence: 140 }), seen) === null);
ok("not an object → null", parseTriage("TICKET", seen) === null && parseTriage(null, seen) === null);
const long = "a".repeat(900);
const t6 = parseTriage(raw({ mood: { value: "NEUTRAL", evidence: long } }), seen);
ok(`a long quote never fails validation; truncated to ${EVIDENCE_MAX}`, !!t6 && t6.evidence.mood.length === EVIDENCE_MAX);
ok("fractional confidence is rounded", parseTriage(raw({ confidence: 79.6 }), seen)?.confidence === 80);

// ── moodNeedsAlert (Allen's rule) ────────────────────────────────────────────
const T = (mood: Triage["mood"], severity: Triage["severity"], ticket: Triage["ticket"] = "TICKET") => ({ ticket, mood, severity });
ok("IRATE alerts at any severity (LOW)", moodNeedsAlert(T("IRATE", "LOW")));
ok("FRUSTRATED + HIGH alerts", moodNeedsAlert(T("FRUSTRATED", "HIGH")));
ok("FRUSTRATED + CRITICAL alerts", moodNeedsAlert(T("FRUSTRATED", "CRITICAL")));
ok("FRUSTRATED + NORMAL does not", !moodNeedsAlert(T("FRUSTRATED", "NORMAL")));
ok("NEUTRAL + CRITICAL does not", !moodNeedsAlert(T("NEUTRAL", "CRITICAL")));
ok("a non-ticket never alerts", !moodNeedsAlert(T("IRATE", null, "NON_TICKET")));
ok("no answer never alerts", !moodNeedsAlert(null));

// ── routeTriage (every row of the plan's table) ──────────────────────────────
const ticket = (sev: Triage["severity"], mood: Triage["mood"] = "NEUTRAL"): Triage => ({
  ticket: "TICKET", reason: null, severity: sev, mood, confidence: 90, evidence: { ticket: "", severity: "", mood: "", ok: { ticket: false, severity: false, mood: false } },
});
const nonTicket = (reason: Triage["reason"], confidence: number): Triage => ({ ...ticket(null), ticket: "NON_TICKET", reason, severity: null, confidence });
const asToday = (r: ReturnType<typeof routeTriage>) => r.priority === "normal" && r.kind === null && r.notifyCustomer && !r.alert && !r.applied;
ok("off → as today", asToday(routeTriage(ticket("CRITICAL", "IRATE"), "off")));
ok("dry_run → as today, even for a confident spam", asToday(routeTriage(nonTicket("spam", 99), "dry_run")) && asToday(routeTriage(ticket("CRITICAL", "IRATE"), "dry_run")));
ok("live + no answer (error/timeout/budget/empty) → as today", asToday(routeTriage(null, "live")));
const rc = routeTriage(ticket("CRITICAL"), "live");
ok("live TICKET CRITICAL → priority critical, confirmation sent, applied", rc.priority === "critical" && rc.notifyCustomer && rc.kind === null && rc.applied && !rc.alert);
ok("live TICKET LOW → priority low", routeTriage(ticket("LOW"), "live").priority === "low");
ok("live IRATE ticket → alert", routeTriage(ticket("LOW", "IRATE"), "live").alert);
ok("live FRUSTRATED NORMAL → no alert", !routeTriage(ticket("NORMAL", "FRUSTRATED"), "live").alert);
const rs = routeTriage(nonTicket("spam", 80), "live");
ok("live NON_TICKET at the threshold (80) → tagged spam, no confirmation", rs.kind === "spam" && !rs.notifyCustomer && rs.applied && rs.priority === "normal");
ok("live NON_TICKET at 79 → a normal ticket", asToday(routeTriage(nonTicket("spam", 79), "live")));
ok("live newsletter → marketing tag", routeTriage(nonTicket("newsletter", 95), "live").kind === "marketing");
// Task 609 — never hidden in live mode: "misdirected", and any NON_TICKET from a staff sender (stored as is; the digest lists it as kept).
ok("609 live misdirected ≥ threshold → not hidden (as today: no tag, confirmation sent)", asToday(routeTriage(nonTicket("misdirected", 92), "live")));
ok("609 live staff sender NON_TICKET ≥ threshold → not hidden, whatever the reason", (["newsletter", "appreciation", "auto_reply", "notification", "spam", "misdirected"] as const).every((r) => asToday(routeTriage(nonTicket(r, 99), "live", 80, { senderIsStaff: true }))));
ok("609 live newsletter / spam / auto_reply / notification / appreciation ≥ threshold → still hidden", (["newsletter", "appreciation", "auto_reply", "notification", "spam"] as const).every((r) => { const x = routeTriage(nonTicket(r, 90), "live", 80, { senderIsStaff: false }); return x.kind === REASON_TO_KIND[r] && !x.notifyCustomer && x.applied; }));
ok("609 a staff sender's TICKET still gets the AI priority", routeTriage(ticket("HIGH"), "live", 80, { senderIsStaff: true }).priority === "high");
ok("609 dry run records as now (nothing applied)", asToday(routeTriage(nonTicket("misdirected", 92), "dry_run")) && asToday(routeTriage(nonTicket("spam", 99), "dry_run", 80, { senderIsStaff: true })));
ok("609 reason helper", neverHiddenBecause(nonTicket("misdirected", 92), false) === "misdirected" && neverHiddenBecause(nonTicket("spam", 92), true) === "staff" && neverHiddenBecause(nonTicket("spam", 92), false) === null && neverHiddenBecause(ticket("LOW"), true) === null);
ok("609 the model call passes the sender's staff flag to the router (email and StackShift share triageNewThread)", readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("routeTriage(triage, settings.mode, settings.threshold, { senderIsStaff: isStaffDomain(domain), aiPriority: settings.aiPriority, moodAlerts: settings.moodAlerts })"));
ok("a custom threshold applies", asToday(routeTriage(nonTicket("spam", 85), "live", 90)) && routeTriage(nonTicket("spam", 90), "live", 90).kind === "spam");

// ── Settings parsers ─────────────────────────────────────────────────────────
ok("parseMode", parseMode("live") === "live" && parseMode("dry_run") === "dry_run" && parseMode("LIVE") === "off" && parseMode(undefined) === "off");
ok("parseThreshold", parseThreshold(85) === 85 && parseThreshold(49) === 80 && parseThreshold(101) === 80 && parseThreshold("x") === 80 && parseThreshold(80.5) === 80);
ok("parseMood", parseMood("IRATE") === "IRATE" && parseMood("irate") === undefined);
ok("isTriageMissing: 42P01 / PGRST205 / message", isTriageMissing({ code: "42P01" }) && isTriageMissing({ code: "PGRST205" }) && isTriageMissing({ message: 'relation "public.inbox_triage" does not exist' }));
ok("isTriageMissing ignores others", !isTriageMissing({ code: "23505", message: "duplicate key" }) && !isTriageMissing(null));

// ── Before 235: writes answer 409 not_migrated (QA) ──────────────────────────
const missingErrors = [
  { code: "42P01", message: 'relation "public.desk_triage_settings" does not exist' },
  { code: "42703", message: 'column "nonticket_threshold" does not exist' },
  { code: "PGRST205", message: "Could not find the table 'public.desk_triage_settings' in the schema cache" },
  { code: "PGRST204", message: "Could not find the 'mood_current' column of 'inbox_triage' in the schema cache" },
  { message: "Could not find the table 'public.desk_triage_settings' in the schema cache" },
];
ok("missing table/column/schema cache → 409 not_migrated", missingErrors.every((e) => { const f = triageWriteFailure(e, "x"); return f.status === 409 && f.body.error === "not_migrated"; }));
const other = triageWriteFailure({ code: "42501", message: "permission denied" }, "Failed to save");
ok("any other error → 500 with the route's message (no DB text leaked)", other.status === 500 && other.body.error === "Failed to save");
const settingsRoute = readFileSync("src/app/api/v2/settings/desk-triage/route.ts", "utf8");
const moodRoute = readFileSync("src/app/api/desk/tickets/[ticketId]/mood/route.ts", "utf8");
ok("settings PATCH answers through triageWriteFailure (no 503, no raw message)", settingsRoute.includes("triageWriteFailure(error,") && !settingsRoute.includes("503") && !settingsRoute.includes("error: error.message"));
ok("mood PATCH answers through triageWriteFailure", moodRoute.includes("triageWriteFailure(error,"));
const triageUi = readFileSync("src/app/(hub)/settings/_desk-triage.tsx", "utf8");
ok("Settings section: controls disabled before 235, note kept", triageUi.includes("const locked = !migrated ||") && triageUi.includes("<fieldset disabled={locked}") && (triageUi.match(/disabled=\{locked\}/g) ?? []).length >= 2 && triageUi.includes("disabled={!migrated}") && triageUi.includes("{missingText}") && triageUi.includes("if (!migrated || inFlight.current) return;"));

// ── Text preparation ─────────────────────────────────────────────────────────
const css = `<html><head><style>div.zm_123{font-family:Verdana;font-size:10pt;} p{margin:0;}</style></head><body><div class="zm_123">Hi team,<br>please update the opening hours on the contact page.<br>Thanks!</div></body></html>`;
const p1 = prepareTriageText({ html: css });
ok("style block stripped (no CSS reaches the model)", !p1.includes("font-family") && !p1.includes("{") && p1.includes("opening hours"));
ok("CSS-only body → empty (fail open as 'empty body')", prepareTriageText({ html: "<style>div{color:red;}</style>" }) === "");
ok("empty body → empty", prepareTriageText({ html: null, text: null }) === "" && prepareTriageText({ text: "   " }) === "");
ok("entities decoded", htmlToText("Caf&eacute; &amp; Bar &#8211; &lt;b&gt;").includes("& Bar") && htmlToText("&#8211;").includes("–"));
ok("text wins over html when present", prepareTriageText({ text: "plain body", html: "<p>html body</p>" }) === "plain body");
const reply = "Yes please go ahead with the new banner.\n\nOn Mon, 7 Dec 2026 at 10:02, Support <support@x.com> wrote:\n> Shall we change the banner?\n> old text";
ok("quoted history cut (On … wrote:)", prepareTriageText({ text: reply }) === "Yes please go ahead with the new banner.");
ok("Dutch quote header cut (Op … schreef …:)", prepareTriageText({ text: "Graag aanpassen.\nOp ma 7 dec. 2026 om 10:02 schreef Jan <j@x.nl>:\noud" }) === "Graag aanpassen.");
ok("Outlook 'Original Message' cut", prepareTriageText({ text: "New request.\n-----Original Message-----\nFrom: a\nold" }) === "New request.");
ok("'>' quoted lines dropped", !prepareTriageText({ text: "Top line\n> quoted line\nmore" }).includes("quoted line"));
ok("mobile signature dropped", prepareTriageText({ text: "Site is down!\nSent from my iPhone" }) === "Site is down!");

// A staff forward like TKT-21250: a long signature and two forward headers before the request (synthetic text).
const filler = Array.from({ length: 40 }, (_, i) => `Kantoor ${i} — Straatweg ${i}, 1234 AB Plaats · tel 010-${String(i).padStart(7, "0")}`).join("\n");
const forward = [
  "Zie hieronder, graag oppakken.",
  "--",
  "Met vriendelijke groet,",
  "Staff Member",
  filler,
  "---------- Forwarded message ---------",
  "From: Shop Owner <owner@shop-example.nl>",
  "Date: Tue, 8 Dec 2026 09:14",
  "Subject: Fwd: Foutcode 500 betaalpagina",
  "To: Staff <staff@webriq.com>",
  "",
  "---------- Forwarded message ---------",
  "From: Payment Provider <noreply@psp-example.com>",
  "Date: Tue, 8 Dec 2026 08:50",
  "Subject: Foutcode 500 betaalpagina",
  "",
  "Sinds vanochtend geeft de betaalpagina foutcode 500. Klanten kunnen niet afrekenen. Neem contact op met jan.jansen@shop-example.nl.",
].join("\n");
ok("fixture: the request sits past the first 2,000 characters", forward.indexOf("foutcode 500. Klanten") > BODY_MAX);
const pf = prepareTriageText({ text: forward });
ok("forward: the request survives ('500' and 'betaalpagina')", pf.includes("500") && pf.includes("betaalpagina"));
ok("forward: the staff note survives", pf.startsWith("Zie hieronder, graag oppakken."));
ok("forward: signature and forward header lines removed", !pf.includes("Straatweg") && !pf.includes("From:") && !pf.includes("Subject:"));
ok("forward: address masked to its domain", pf.includes("…@shop-example.nl") && !pf.includes("jan.jansen@"));
ok(`capped at ${BODY_MAX} characters`, prepareTriageText({ text: "word ".repeat(2000) }).length <= BODY_MAX);
ok("maskAddresses", maskAddresses("mail a.b+c@sub.example.co.uk now") === "mail …@sub.example.co.uk now");

// ── Prompt, sender, evidence ─────────────────────────────────────────────────
ok("senderDomainOf", senderDomainOf("Jane <jane@Acme.COM>") === "acme.com" && senderDomainOf("nobody") === "");
ok("staff domains", isStaffDomain("webriq.com") && isStaffDomain("webriq.services") && isStaffDomain("mail.webriq.com") && !isStaffDomain("notwebriq.com"));
ok("609: webriq.us is staff, subdomains too, look-alikes not", isStaffDomain("webriq.us") && isStaffDomain("mail.webriq.us") && !isStaffDomain("notwebriq.us") && !isStaffDomain("webriq.us.example.com"));
// Task 609 — TKT-21191 (an agency's schema for a client site) was hidden as "misdirected": agency/vendor work is a ticket, misdirected is narrow.
ok("609 prompt: a client's agency / developer / marketing partner / vendor about a client's site is in the ticket question", TRIAGE_SYSTEM_PROMPT.includes("or work sent by a client's agency, developer,\n   marketing partner or other vendor about a client's site"));
ok("609 prompt: content, code, schema/structured data, SEO changes to implement are TICKET", TRIAGE_SYSTEM_PROMPT.includes("content, code, schema/structured data or SEO changes for a client's site to"));
ok("609 prompt: misdirected narrowed, never for client-site work", TRIAGE_SYSTEM_PROMPT.includes("misdirected  = a third party contacting a client's business (e.g. a consumer asking for its services or prices), or mail plainly") && TRIAGE_SYSTEM_PROMPT.includes("Never for work about a client's site.") && !TRIAGE_SYSTEM_PROMPT.includes("meant for someone else"));
ok("609 prompt: the unsure rule is unchanged", TRIAGE_SYSTEM_PROMPT.includes("If unsure, or no reason fits exactly, answer TICKET. A real request must never be marked NON_TICKET."));
const prompt = buildTriagePrompt({ subject: "Website Renewal", senderDomain: "acme.com", senderIsStaff: false, body: "text" });
ok("prompt carries subject, domain, staff flag, body — and no full address", prompt.includes("Subject: Website Renewal") && prompt.includes("Sender domain: acme.com") && prompt.includes("staff: no") && !prompt.includes("@"));
ok("evidenceFound ignores surrounding quotes and case", evidenceFound("“FOUTCODE 500”", seen) && !evidenceFound("", seen) && !evidenceFound("refund", seen));

// ── View ─────────────────────────────────────────────────────────────────────
const row = { ticket: "TICKET", reason: null, severity: "HIGH", mood: "FRUSTRATED", mood_current: "NEUTRAL", confidence: 88, mode: "live", applied: true, evidence: { ticket: "a", severity: "b", mood: "c", ok: {} }, mood_override_at: "2026-12-09T10:00:00Z" };
const v = toTriageView(row);
ok("toTriageView: staff correction wins, AI mood kept", !!v && v.mood === "NEUTRAL" && v.aiMood === "FRUSTRATED" && v.corrected && v.evidence.mood === "c");
ok("toTriageView: bad row → null", toTriageView({ ...row, mood: "ANGRY" }) === null && toTriageView(null) === null);
ok("row pill hidden for NEUTRAL only", !isMoodShownOnRow({ mood: "NEUTRAL" }) && isMoodShownOnRow({ mood: "SATISFIED" }) && isMoodShownOnRow({ mood: "IRATE" }));

// ── Mood alert email ─────────────────────────────────────────────────────────
const mail = buildMoodAlertEmail({ label: "TKT-1", subject: "<b>Site</b> down", mood: "Irate", severity: "CRITICAL", quote: "\"fix it\" & now", href: "/desk/inbox/abc" }, "https://hub.example");
ok("alert email: escaped HTML, absolute link, quote", mail.html.includes("&lt;b&gt;Site&lt;/b&gt;") && mail.html.includes("https://hub.example/desk/inbox/abc") && mail.html.includes("&quot;fix it&quot; &amp; now") && mail.text.includes("Critical"));

// ── The email poll really does it in this order ──────────────────────────────
const poll = readFileSync("src/app/api/cron/email-poll/route.ts", "utf8");
const at = (s: string) => poll.indexOf(s);
ok("poll: maxDuration set", /export const maxDuration = 120;/.test(poll));
ok("poll: settings read once per run", poll.split("loadTriageSettings(").length === 2);
ok("poll: classify before the inbox insert", at("await triageNewThread(") > 0 && at("await triageNewThread(") < at('.from("inbox")\n        .insert('));
ok("poll: priority comes from the route", poll.includes("priority: triage.route.priority"));
ok("poll: LLM log in a finally", /finally \{\s*\/\/[^\n]*\n\s*await logTriageCall\(triage, insertedId\);/.test(poll));
ok("poll: record right after the insert, before the customer email", at("await recordTriage(") > at('.from("inbox")\n        .insert(') && at("await recordTriage(") < at("await notifyCustomerTicketCreated("));
ok("poll: customer email gated", /if \(triage\.route\.notifyCustomer\) \{\s*await notifyCustomerTicketCreated\(/.test(poll));
ok("poll: mood alert after the message insert", at("await alertMood(") > at('.from("inbox_messages")\n    .insert('));
ok("poll: replies are never triaged (triage only inside the new-ticket branch)", poll.split("triageNewThread(").length === 2 && at("await triageNewThread(") > at("if (!ticketId) {\n    // Requester"));

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
