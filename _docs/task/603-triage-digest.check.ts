// Task 603 — AI triage daily review digest: pure checks. Run with `npx tsx _docs/task/603-triage-digest.check.ts`.
// Synthetic fixtures only. The last block reads the route/run source for the rules that live outside the pure builder.
import { readFileSync } from "node:fs";
import {
  AI_VERDICTS_PATH, LIST_CAP, MAX_PERIOD_DAYS, buildDigest, correctionOf, digestDue, digestHasContent, digestNotification, digestPeriodStart,
  manilaDayStart, renderDigestEmail, type DigestItem,
} from "../../src/lib/desk/triage-digest";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const D = (s: string) => new Date(s);

// ── Period and once-a-day ────────────────────────────────────────────────────
ok("Manila day start: 00:30 UTC Tue = 08:30 Manila Tue → Tue 00:00 Manila = Mon 16:00 UTC", manilaDayStart(D("2026-12-08T00:30:00Z")).toISOString() === "2026-12-07T16:00:00.000Z");
ok("Manila day start: 17:00 UTC Mon = Tue 01:00 Manila → Mon 16:00 UTC", manilaDayStart(D("2026-12-07T17:00:00Z")).toISOString() === "2026-12-07T16:00:00.000Z");
const now = D("2026-12-08T00:00:05Z"); // Tue 08:00 Manila
ok("due when never sent", digestDue(null, now));
ok("due when the last digest was yesterday (Manila)", digestDue(D("2026-12-07T00:00:04Z"), now));
ok("not due twice the same Manila day (retry, second call)", !digestDue(D("2026-12-08T00:00:01Z"), D("2026-12-08T03:00:00Z")));
ok("a run at 23:59 Manila and one at 00:01 Manila the next day are different days", digestDue(D("2026-12-08T15:59:00Z"), D("2026-12-08T16:01:00Z")));
ok("period = since the last digest", digestPeriodStart(D("2026-12-07T00:00:04Z"), now).toISOString() === "2026-12-07T00:00:04.000Z");
const mon = D("2026-12-07T00:00:05Z");
ok(`Monday covers the weekend, capped at ${MAX_PERIOD_DAYS} days`, digestPeriodStart(D("2026-12-04T00:00:05Z"), mon).toISOString() === "2026-12-04T00:00:05.000Z");
ok("a long gap is capped at 3 days (+1 h slack)", digestPeriodStart(D("2026-11-20T00:00:00Z"), now).toISOString() === "2026-12-04T23:00:05.000Z");
ok("Monday firing 40 s later than Friday still starts at Friday's digest", digestPeriodStart(D("2026-12-04T00:00:05Z"), D("2026-12-07T00:00:45Z")).toISOString() === "2026-12-04T00:00:05.000Z");
ok("first digest ever covers 3 days (+1 h slack)", digestPeriodStart(null, now).toISOString() === "2026-12-04T23:00:05.000Z");

// ── Builder ──────────────────────────────────────────────────────────────────
const start = D("2026-12-07T00:00:04Z");
const inP = "2026-12-07T09:00:00Z";
const before = "2026-12-01T09:00:00Z";
let n = 100;
const item = (o: Partial<DigestItem> = {}): DigestItem => ({
  inboxId: `id-${n}`, ticketNumber: n++, subject: "Subject", senderDomain: "acme.com", isTest: false, ticket: "TICKET", reason: null, severity: "NORMAL",
  mood: "NEUTRAL", moodCurrent: "NEUTRAL", confidence: 95, mode: "dry_run", applied: false, classifiedAt: inP, alertedAt: null, moodOverrideAt: null,
  kind: null, kindSource: null, kindAt: null, ...o,
});
const spam = item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 97, subject: "Domain for sale" });
const news = item({ ticket: "NON_TICKET", reason: "newsletter", severity: null, confidence: 85, senderDomain: "", subject: "Winter sale" });
const unsureNon = item({ ticket: "NON_TICKET", reason: "notification", severity: null, confidence: 60 });
const unsureTicket = item({ confidence: 55, severity: "LOW" });
const critical = item({ severity: "CRITICAL", mood: "FRUSTRATED", moodCurrent: "FRUSTRATED" });
const irate = item({ severity: "HIGH", mood: "IRATE", moodCurrent: "IRATE", alertedAt: inP, mode: "live", applied: true });
const oldMoodFix = item({ classifiedAt: before, mood: "IRATE", moodCurrent: "NEUTRAL", moodOverrideAt: inP });
const oldTagFix = item({ classifiedAt: before, kind: "spam", kindSource: "manual", kindAt: inP });
const sameTag = item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 90, kind: "spam", kindSource: "manual", kindAt: inP });
const changedTag = item({ ticket: "NON_TICKET", reason: "newsletter", severity: null, confidence: 90, kind: "spam", kindSource: "manual", kindAt: inP });
const cleared = item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 92, mode: "live", applied: true, kind: null });
const oldUntouched = item({ classifiedAt: before });
const all = [spam, news, unsureNon, unsureTicket, critical, irate, oldMoodFix, oldTagFix, sameTag, changedTag, cleared, oldUntouched, spam /* duplicate */];
const d = buildDigest(all, { start, end: now, threshold: 80 });

ok("counts rows classified in the period only, each once", d.triaged === 9);
ok("ticket / non-ticket split", d.tickets === 3 && d.nonTickets === 6);
ok("by mode", d.byMode.dry_run === 7 && d.byMode.live === 2);
ok("by reason", d.byReason.spam === 3 && d.byReason.newsletter === 2 && d.byReason.notification === 1);
ok("by severity (tickets only)", d.bySeverity.CRITICAL === 1 && d.bySeverity.HIGH === 1 && d.bySeverity.LOW === 1 && d.bySeverity.NORMAL === undefined);
ok("mood counts leave NEUTRAL out", d.byMood.IRATE === 1 && d.byMood.FRUSTRATED === 1 && d.byMood.NEUTRAL === undefined);
ok("hidden: confident non-tickets, least sure first", d.counts.hidden === 5 && d.hidden[0].confidence === 85 && d.hidden.map((l) => l.confidence).join() === "85,90,90,92,97");
ok("hidden note: dry run says 'would have hidden', live says 'hidden'", d.hidden.find((l) => l.inboxId === spam.inboxId)!.note.startsWith("would have hidden as Spam") && d.hidden.find((l) => l.inboxId === cleared.inboxId)!.note.startsWith("hidden as Spam"));
ok("unsure: under the threshold, either verdict", d.counts.unsure === 2 && d.unsure[0].confidence === 55 && d.unsure[1].note.includes("Notification"));
ok("a confident ticket is not in the review lists", ![...d.hidden, ...d.unsure].some((l) => l.inboxId === critical.inboxId));
const fixIds = d.corrected.map((l) => l.inboxId);
ok("corrected: older ticket's mood override in the period", fixIds.includes(oldMoodFix.inboxId) && d.corrected.find((l) => l.inboxId === oldMoodFix.inboxId)!.note === "mood Irate → Neutral");
ok("corrected: AI said ticket, staff tagged it", d.corrected.find((l) => l.inboxId === oldTagFix.inboxId)?.note.startsWith("AI said ticket; staff tagged") === true);
ok("corrected: staff changed the AI's kind", d.corrected.find((l) => l.inboxId === changedTag.inboxId)?.note.startsWith("tag changed to Spam") === true);
ok("corrected: live AI tag cleared", d.corrected.find((l) => l.inboxId === cleared.inboxId)?.note === "AI tag cleared: staff said it is a ticket");
ok("not a correction: staff tagged the same kind the AI said", !fixIds.includes(sameTag.inboxId));
ok("not a correction: untouched older row", !fixIds.includes(oldUntouched.inboxId) && d.corrected.length === 4);
ok("mood alerts fired in the period", d.counts.moodAlerts === 1 && d.moodAlerts[0].note === "Irate · High");
ok("an override outside the period is not a correction", correctionOf(item({ moodCurrent: "IRATE", moodOverrideAt: before }), start.getTime(), now.getTime()) === null);
ok("a cleared tag in dry run is not a correction (nothing was tagged)", correctionOf(item({ ticket: "NON_TICKET", reason: "spam", severity: null, mode: "dry_run", applied: false }), start.getTime(), now.getTime()) === null);
const many = buildDigest(Array.from({ length: 40 }, () => item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 99 })), { start, end: now, threshold: 80 });
ok(`lists capped at ${LIST_CAP}, total kept`, many.hidden.length === LIST_CAP && many.counts.hidden === 40);
ok("threshold applies", buildDigest([news], { start, end: now, threshold: 90 }).counts.unsure === 1);

// ── Nothing to send ──────────────────────────────────────────────────────────
ok("nothing triaged → nothing sent", !digestHasContent(buildDigest([], { start, end: now, threshold: 80 })));
ok("only older corrections → nothing sent (brief: send when something was triaged)", !digestHasContent(buildDigest([oldMoodFix], { start, end: now, threshold: 80 })));
ok("something triaged → sent", digestHasContent(d));

// ── Rendering ────────────────────────────────────────────────────────────────
const note = digestNotification(d);
ok("in-app: title counts, link to the AI verdicts view", note.title === "AI triage digest: 9 new threads, 11 to review" && note.url === AI_VERDICTS_PATH && note.body.includes("1 mood alert"));
ok("test digest label", digestNotification(d, "AI triage digest (test data)").title.startsWith("AI triage digest (test data):"));
const xss = buildDigest([item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 99, subject: "<script>x</script> & \"y\"" })], { start, end: now, threshold: 80 });
const mail = renderDigestEmail(xss, "https://hub.example");
ok("email: subject escaped in HTML", mail.html.includes("&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;") && !mail.html.includes("<script>"));
ok("email: absolute ticket link and the view link", mail.html.includes("https://hub.example/desk/inbox/") && mail.text.includes(`https://hub.example${AI_VERDICTS_PATH}`));
ok("email: unknown sender domain shown as unknown", renderDigestEmail(d, "https://h").text.includes("[unknown]"));
ok("email: empty sections omitted", !mail.text.includes("Corrected by staff") && mail.text.includes("Would have been hidden"));
ok("email: period in Manila time", renderDigestEmail(d, "https://h").text.includes("Period: 2026-12-07 08:00 to 2026-12-08 08:00 (Manila)"));
ok("email: '…and N more' past the cap", renderDigestEmail(many, "https://h").text.includes("…and 15 more"));
ok("email: sender is the domain only, never a full address", !renderDigestEmail(d, "https://h").text.includes("@"));

// ── Task 609: never-hidden verdicts are listed as kept, not hidden ───────────
const misdirected = item({ ticket: "NON_TICKET", reason: "misdirected", severity: null, confidence: 92, mode: "live", subject: "Where is my domain hosted?" });
const staffNews = item({ ticket: "NON_TICKET", reason: "notification", severity: null, confidence: 85, senderDomain: "webriq.us", subject: "Re: aanvraag" });
const staffDry = item({ ticket: "NON_TICKET", reason: "spam", severity: null, confidence: 95, senderDomain: "mail.webriq.com" });
const unsureMis = item({ ticket: "NON_TICKET", reason: "misdirected", severity: null, confidence: 60 });
const k = buildDigest([misdirected, staffNews, staffDry, unsureMis, spam], { start, end: now, threshold: 80 });
ok("609 kept: misdirected and staff senders ≥ threshold, least sure first", k.counts.kept === 3 && k.kept.map((l) => l.confidence).join() === "85,92,95");
ok("609 kept items are not in the hidden list; ordinary spam still is", !k.hidden.some((l) => [misdirected, staffNews, staffDry].some((x) => x.inboxId === l.inboxId)) && k.hidden.some((l) => l.inboxId === spam.inboxId));
ok("609 notes give the reason and, live vs dry run, the right verb", k.kept.find((l) => l.inboxId === misdirected.inboxId)!.note === "kept as a ticket: AI said Misdirected"
  && k.kept.find((l) => l.inboxId === staffDry.inboxId)!.note.startsWith("would be kept as a ticket: AI said") && k.kept.find((l) => l.inboxId === staffNews.inboxId)!.note.endsWith(", staff sender"));
ok("609 an unsure misdirected stays under AI unsure", k.unsure.some((l) => l.inboxId === unsureMis.inboxId) && !k.kept.some((l) => l.inboxId === unsureMis.inboxId));
ok("609 kept counts toward 'to review'", digestNotification(k).title.endsWith(`${k.counts.hidden + k.counts.kept + k.counts.unsure + k.counts.corrected} to review`));
ok("609 email: a 'Kept as tickets' section", renderDigestEmail(k, "https://h").text.includes("Kept as tickets (AI said not a ticket) (3):"));

// ── The route and run follow the rules ───────────────────────────────────────
const run = readFileSync("src/app/api/cron/desk-triage-digest/run.ts", "utf8");
const route = readFileSync("src/app/api/cron/desk-triage-digest/route.ts", "utf8");
const at = (s: string) => run.indexOf(s);
ok("route: cron secret or staff session, maxDuration", route.includes("authorizeCronOrStaff(req)") && /export const maxDuration = \d+;/.test(route));
ok("run: no AI calls and no tagging", !/generateObject|getModelConfig|logLLMInvocation|setTicketKind|\.insert\(/.test(run));
ok("run: triage off → nothing", run.includes('=== "off") return { ok: true, sent: false, reason: "triage off" }'));
ok("run: marker read on its own (never in the poll's settings select)", run.includes('.select("last_digest_at")') && !readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("last_digest_at"));
ok("run: compare-and-set claim before loading or sending", at('.eq("last_digest_at", lastIso)') > 0 && at('.eq("last_digest_at", lastIso)') < at("await loadItems(") && at("await loadItems(") < at("createNotification("));
ok("run: a load failure restores the marker and sends nothing", /catch \(err\) \{\s*await restore\(\);\s*return fail\("load", err\);/.test(run));
ok("run: test scope fails closed (loadTestScope inside the restoring try)", at("await loadTestScope()") > at("try {\n      const scope") - 1 && at("await loadTestScope()") < at('return fail("load", err)'));
ok("run: null customer is never test data", run.includes("isTest: !!i.customer_id && testCustomers.has(i.customer_id)"));
ok("run: test rows go to Test Users among the recipients, in-app only", run.includes("testUsersAmong([...lists.keys()])") && run.includes('"AI triage digest (test data)"') && !/sendEmails\(testRecipients/.test(run));
// Task 615: the mode (and the "Send emails to" redirect) now come from the shared loader in src/lib/escalation/email-delivery.ts.
ok("run: email follows escalation_settings.email_mode", run.includes('await loadEmailDelivery("cron/desk-triage-digest")') && run.includes('mode === "off"') && run.includes('mode === "dry_run"'));
// Task 646 / 649: the audience is the one chosen in Settings (default admins + all PMs) through filterDeskRecipients; the cases are in 646-digest-recipients.check.ts and 649-alerts-digest.check.ts.
ok("run: admins and all PMs by default, through loadRecipients → loadAudience → filterDeskRecipients", run.includes("filterDeskRecipients(") && run.includes("digestLists(") && run.includes("loadDigestRecipients()") && !run.includes("pickRecipients") && readFileSync("src/lib/desk/digest-recipients.ts", "utf8").includes('DEFAULT_DIGEST_ROLES: readonly DeskRecipientRole[] = ["admins", "all_pm"]'));
ok("run: every select that can exceed 1000 rows pages with .range", (run.match(/\.range\(from, from \+ PAGE - 1\)/g) ?? []).length === 2);
ok("run: in-app type desk_triage_digest, one try per recipient", (run.match(/type: "desk_triage_digest"/g) ?? []).length === 1 && /const notify = async[\s\S]*?try \{[\s\S]*?createNotification\(/.test(run));
ok("run: deactivated staff are dropped (a failed lookup throws, so nobody deactivated is reached)", run.includes("readInactive()") && run.includes('.eq("status", "inactive")') && run.includes("throw new Error(`inactive lookup failed"));

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
