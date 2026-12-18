// Task 600 — December trial: a closed ticket's resolution time is its last public staff reply when that is earlier. Run with `npx tsx _docs/task/600-trial-resolution.check.ts`.
import { readFileSync } from "node:fs";
import { appliesTrialResolution, isAutoReply, resolutionTimeForTrial, TRIAL_RESOLUTION_NOTE } from "../../src/lib/scorecard/trial-resolution";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const src = (p: string) => readFileSync(p, "utf8");

// TKT-21247-like: arrived Nov 26 10:00, answered 1 h later, last reply Nov 27, closed Dec 3; the resolution deadline was Dec 2.
const created = "2026-11-26T02:00:00Z", firstResponse = "2026-11-26T03:00:00Z", lastReply = "2026-11-27T06:00:00Z", close = "2026-12-03T01:00:00Z", deadline = "2026-12-02T09:00:00Z";
const used = resolutionTimeForTrial(close, lastReply, firstResponse);
ok("21247-like: the resolution moves back to the last staff reply", used === lastReply);
ok("21247-like: Missed on the real close, on time after the rule", Date.parse(close) > Date.parse(deadline) && Date.parse(used!) <= Date.parse(deadline));
ok("21247-like: still counted in December by its real close (SLA period test)", close.slice(0, 7) === "2026-12" && used!.slice(0, 7) === "2026-11");

// closed minutes after the last reply: unchanged verdict (the answer itself was late)
const lateReply = "2026-12-03T00:50:00Z";
ok("closed 10 minutes after its last reply: the time is the reply (still past the deadline)", resolutionTimeForTrial(close, lateReply, firstResponse) === lateReply && Date.parse(lateReply) > Date.parse(deadline));

// unchanged cases
ok("open ticket: unchanged (null)", resolutionTimeForTrial(null, lastReply, firstResponse) === null);
ok("no staff reply: the real close", resolutionTimeForTrial(close, null, firstResponse) === close);
ok("last reply after the close: the close", resolutionTimeForTrial(close, "2026-12-04T00:00:00Z", firstResponse) === close);
ok("never earlier than the first response", resolutionTimeForTrial(close, "2026-11-26T02:30:00Z", firstResponse) === firstResponse);
ok("a first response after the close does not push the time past the close", resolutionTimeForTrial("2026-11-26T02:30:00Z", "2026-11-26T02:10:00Z", firstResponse) === "2026-11-26T02:30:00Z");
ok("no first response recorded: the last reply", resolutionTimeForTrial(close, lastReply, null) === lastReply);
void created;

// the period gate
ok("only the trial period applies the rule", appliesTrialResolution({ kind: "trial" }) && !appliesTrialResolution({ kind: "quarter" }) && !appliesTrialResolution({ kind: "none" }) && !appliesTrialResolution({}));
ok("auto-reply markers are skipped, plain meta is not", isAutoReply({ autoReply: true }) && isAutoReply({ auto_submitted: "auto-replied" }) && !isAutoReply({ contentType: "text/html" }) && !isAutoReply(null));

// wiring
const facts = src("src/lib/scorecard/measures/inbox-facts.ts");
ok("facts: the lookup runs only for the trial and only for closed tickets", /appliesTrialResolution\(period\) \? await loadLastStaffReplies\(inScope\.filter\(\(r\) => r\.status === "closed"\)/.test(facts));
ok("facts: public, staff, not deleted, paged by ids", /\.eq\("author_type", "staff"\)\.eq\("visibility", "public"\)\.is\("deleted_at", null\)/.test(facts) && facts.includes("fetchByIds<"));
ok("facts: a failure falls back to the real close", /catch \(e\)[\s\S]*return new Map\(\)/.test(facts));
// Task 640: the per-ticket part moved from inbox-facts.ts into ticket-sla.ts (shared with the Desk ticket page); the loader hands it the looked-up last reply.
const perTicket = src("src/lib/scorecard/ticket-sla.ts");
ok("facts: both finalClose and firstClose go through the rule", perTicket.includes("resolutionTimeForTrial(realFinal,") && perTicket.includes("resolutionTimeForTrial(realFirst,"));
ok("facts: the loader passes the looked-up last reply into the shared per-ticket code", /ticketFacts\(\{[\s\S]*lastReply: lastReplies\.get\(r\.id\) \?\? null/.test(facts));
ok("SLA counts the ticket in the month of its real close and notes the rule", src("src/lib/scorecard/measures/sla.ts").includes("t.realFinalClose ?? t.finalClose") && src("src/lib/scorecard/measures/sla.ts").includes("TRIAL_RESOLUTION_NOTE"));
ok("On-time notes the rule", src("src/lib/scorecard/measures/ontime.ts").includes("t.trialResolution ? TRIAL_RESOLUTION_NOTE"));
ok("note text", TRIAL_RESOLUTION_NOTE === "resolution counted at the last staff reply (trial rule)");
ok("escalation passes no period kind, so it keeps the real close", /loadTicketFacts\(\{ start: today, end: today \}, now, \{ projectScope: false \}\)/.test(src("src/lib/escalation/run.ts")));

console.log(fails === 0 ? "all ok" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
