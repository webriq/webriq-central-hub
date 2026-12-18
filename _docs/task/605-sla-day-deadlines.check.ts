// Task 605 — SLA deadlines in calendar days (Manila), no time of day. Run with `npx tsx _docs/task/605-sla-day-deadlines.check.ts`.
// Pure: slaDeadlineByDay / slaDeadlineFor and the SLA measure's own comparison (`at <= deadline`), riskLevel() for the escalation timing, and
// source checks that every SLA caller goes through the switch.
import { readFileSync } from "node:fs";
import { SLA_CLOCK_TEXT, SLA_DEADLINE_MODE, pausesFromEvents, slaCalendarDays, slaDeadlineByDay, slaDeadlineFor, slaPolicyText } from "../../src/lib/scorecard/sla-deadline";
import { riskLevel } from "../../src/lib/scorecard/escalation";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const m = (local: string) => `${local}:00+08:00`; // Manila local → instant
const local = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const met = (at: string, deadline: string) => Date.parse(m(at)) <= Date.parse(deadline); // sla.ts: Date.parse(at) <= Date.parse(deadline)
const P = { criticalResp: [60, "window_minutes"], criticalRes: [240, "window_minutes"], highResp: [240, "window_minutes"], highRes: [1, "business_days"], normalResp: [1, "business_days"], normalRes: [3, "business_days"], lowResp: [1, "business_days"], lowRes: [5, "business_days"] } as const;
const dl = (createdLocal: string, p: readonly [number, "window_minutes" | "business_days"], pauses: [string, string][] = []) =>
  slaDeadlineByDay({ createdAt: m(createdLocal), value: p[0], unit: p[1], pauses: pauses.map(([a, b]) => [m(a), m(b)] as const) });

ok("the switch is on calendar days", SLA_DEADLINE_MODE === "calendar_days");

// ── The policies as days ─────────────────────────────────────────────────────
ok("business days keep their number", slaCalendarDays(1, "business_days") === 1 && slaCalendarDays(3, "business_days") === 3 && slaCalendarDays(5, "business_days") === 5);
ok("minute limits are same day", slaCalendarDays(60, "window_minutes") === 0 && slaCalendarDays(240, "window_minutes") === 0);
ok("wording", slaPolicyText(60, "window_minutes") === "same day" && slaPolicyText(1, "business_days") === "1 day (calendar, Manila)" && slaPolicyText(3, "business_days") === "3 days (calendar, Manila)");
ok("old wording behind the switch", slaPolicyText(1, "business_days", "business_time") === "1 business day");

// ── TKT-21265 (created Fri Dec 4 06:15 Manila, Normal, last reply Wed Dec 9 08:42) ──
const t21265 = dl("2026-12-04T06:15", P.normalRes);
ok("TKT-21265: deadline = Dec 4 + 3 = Mon Dec 7, end of day", local(t21265) === "2026-12-07 23:59:59");
ok("TKT-21265: reply Dec 9 08:42 is still Missed (weekend days count now)", !met("2026-12-09T08:42", t21265));
ok("TKT-21265 response (Normal 1 day): due Sat Dec 5 end of day", local(dl("2026-12-04T06:15", P.normalResp)) === "2026-12-05 23:59:59");

// ── Same day, weekends, end-of-day boundary ──────────────────────────────────
const crit = dl("2027-01-11T23:30", P.criticalRes);
ok("Critical created 23:30 is due the same day (23:59:59.999)", local(crit) === "2027-01-11 23:59:59" && crit.endsWith("15:59:59.999Z"));
ok("…a close at 23:59 is Met", met("2027-01-11T23:59", crit));
ok("…a close at 00:01 the next day is Missed", !met("2027-01-12T00:01", crit));
ok("Critical response created 07:05 → same day, not 08:05", local(dl("2027-01-11T07:05", P.criticalResp)) === "2027-01-11 23:59:59");
ok("High response 4 h → same day; High resolution 1 day → next day", local(dl("2027-01-11T18:00", P.highResp)) === "2027-01-11 23:59:59" && local(dl("2027-01-11T18:00", P.highRes)) === "2027-01-12 23:59:59");
ok("weekend days count: Normal created Fri → due Mon (was Wed)", local(dl("2027-01-08T10:00", P.normalRes)) === "2027-01-11 23:59:59");
ok("created on Saturday counts from Saturday", local(dl("2027-01-09T10:00", P.lowResp)) === "2027-01-10 23:59:59");
ok("Low resolution 5 days", local(dl("2027-01-11T10:00", P.lowRes)) === "2027-01-16 23:59:59");
ok("Manila date decides: 23:59 Manila vs 00:01 Manila are different creation days", local(dl("2027-01-11T23:59", P.normalResp)) === "2027-01-12 23:59:59" && local(dl("2027-01-12T00:01", P.normalResp)) === "2027-01-13 23:59:59");
ok("UTC date doesn't matter (created 2027-01-11 07:30 Manila = 2027-01-10 23:30 UTC)", local(slaDeadlineByDay({ createdAt: "2027-01-10T23:30:00Z", value: 1, unit: "business_days" })) === "2027-01-12 23:59:59");
ok("holidays and the window are ignored", local(slaDeadlineFor({ createdAt: m("2027-01-11T10:00"), value: 1, unit: "business_days", holidays: new Set(["2027-01-12"]), window: { startMinute: 480, endMinute: 1020 } })) === "2027-01-12 23:59:59");

// ── Pauses: whole calendar days ──────────────────────────────────────────────
ok("a pause that starts and ends the same day adds 0", local(dl("2027-01-11T09:00", P.normalRes, [["2027-01-12T09:00", "2027-01-12T17:00"]])) === "2027-01-14 23:59:59");
ok("Mon 10:00 → Wed 09:00 adds 2 days", local(dl("2027-01-11T09:00", P.normalRes, [["2027-01-11T10:00", "2027-01-13T09:00"]])) === "2027-01-16 23:59:59");
ok("a pause across a weekend adds its calendar days (Fri → Mon = 3)", local(dl("2027-01-08T09:00", P.normalRes, [["2027-01-08T15:00", "2027-01-11T09:00"]])) === "2027-01-14 23:59:59");
ok("a pause starting on the deadline date still counts", local(dl("2027-01-11T09:00", P.normalResp, [["2027-01-12T22:00", "2027-01-13T08:00"]])) === "2027-01-13 23:59:59");
ok("a pause starting after the deadline date never rescues a breach", local(dl("2027-01-11T09:00", P.normalResp, [["2027-01-13T09:00", "2027-01-15T09:00"]])) === "2027-01-12 23:59:59");
ok("a pause that extends the deadline lets a later pause count", local(dl("2027-01-11T09:00", P.normalResp, [["2027-01-12T10:00", "2027-01-13T10:00"], ["2027-01-13T12:00", "2027-01-14T12:00"]])) === "2027-01-14 23:59:59");
const evs = [{ at: m("2027-01-11T10:00"), to: "on_hold", reason: "waiting_on_client" }, { at: m("2027-01-12T10:00"), to: "closed" }, { at: m("2027-01-13T10:00"), to: "open" }];
ok("a hold then a closed→reopen gap add up (1 + 1)", local(slaDeadlineByDay({ createdAt: m("2027-01-11T09:00"), value: 1, unit: "business_days", pauses: pausesFromEvents(evs) })) === "2027-01-14 23:59:59");
ok("a hold with no reason never pauses (pausesFromEvents unchanged)", pausesFromEvents([{ at: m("2027-01-11T10:00"), to: "on_hold", reason: null }, { at: m("2027-01-13T10:00"), to: "open" }]).length === 0);

// ── Escalation timing (riskLevel) ────────────────────────────────────────────
const ticket = (created: string, deadline: string, priority = "normal") => ({ kind: "ticket" as const, status: "open", priority, createdAt: m(created), holdReason: null, resolutionDeadline: deadline });
const none = new Set<string>();
const due = dl("2027-01-11T09:00", P.normalRes); // Thu 2027-01-14 23:59:59.999
ok("not overdue at 23:00 on the deadline date", riskLevel(ticket("2027-01-11T09:00", due), new Date(m("2027-01-14T23:00")), none) !== "overdue");
ok("overdue from 00:00 the next day (the daily run at 07:00 raises it)", riskLevel(ticket("2027-01-11T09:00", due), new Date(m("2027-01-15T07:00")), none) === "overdue");
ok("the deadline date drives the critical level (due today)", riskLevel(ticket("2027-01-11T09:00", due), new Date(m("2027-01-14T07:00")), none) === "critical");
const crit2 = dl("2027-01-11T09:00", P.criticalRes);
ok("a Critical ticket is no longer overdue mid-day (4 h is now same day)", riskLevel(ticket("2027-01-11T09:00", crit2, "critical"), new Date(m("2027-01-11T15:00")), none) !== "overdue");
ok("…All hands still fires 2 h after creation (unchanged)", riskLevel(ticket("2027-01-11T09:00", crit2, "critical"), new Date(m("2027-01-11T11:05")), none) === "all_hands");
ok("…once past midnight it is overdue, under All hands", riskLevel(ticket("2027-01-11T09:00", crit2, "normal"), new Date(m("2027-01-12T00:10")), none) === "overdue");

// ── Callers go through the switch ────────────────────────────────────────────
// Task 640: the per-ticket part moved from measures/inbox-facts.ts into ticket-sla.ts (shared with the Desk ticket page); the loader calls it.
const facts = readFileSync("src/lib/scorecard/ticket-sla.ts", "utf8");
ok("ticket-sla (the loader's per-ticket facts): both SLA deadlines via slaDeadlineFor, no direct slaDeadline(", (facts.match(/slaDeadlineFor\(/g) ?? []).length === 3 && /* response, resolution (dl), and runningHold (task 640: the deadline in force when a hold began) */  !/[^r]slaDeadline\(/.test(facts.replace(/slaDeadlineFor\(/g, "")));
const loaderSrc = readFileSync("src/lib/scorecard/measures/inbox-facts.ts", "utf8");
ok("inbox-facts.ts has no direct slaDeadline( call (and none to slaDeadlineFor( either: it goes through ticketFacts)", !/[^r]slaDeadline\(/.test(loaderSrc.replace(/slaDeadlineFor\(/g, "")) && !/slaDeadlineFor\(/.test(loaderSrc));
const esc = readFileSync("src/lib/scorecard/escalation.ts", "utf8");
ok("escalation's stale rule stays on business days (not an SLA deadline)", esc.includes('slaDeadline({ createdAt: since, value: STALE_AFTER_BUSINESS_DAYS, unit: "business_days", holidays })'));
const copy = readFileSync("src/app/(hub)/performance/_lib/measure-copy.ts", "utf8");
ok("measure copy uses SLA_CLOCK_TEXT, old 07:00–19:00 sentence gone", copy.includes("${SLA_CLOCK_TEXT}") && !copy.includes("07:00–19:00 Mon–Fri Manila time by default"));
ok("clock text says calendar days, weekends included, same day", SLA_CLOCK_TEXT.includes("calendar days") && SLA_CLOCK_TEXT.includes("weekends") && SLA_CLOCK_TEXT.includes("same day"));
const sla = readFileSync("src/lib/scorecard/measures/sla.ts", "utf8");
ok("the SLA measure still compares instants (end-of-day works unchanged), through the shared slaLegs", facts.includes("Date.parse(t.first_response_at) <= Date.parse(t.responseDeadline)") && facts.includes("Date.parse(t.finalClose) <= Date.parse(t.resolutionDeadline)") && sla.includes("slaLegs(t)") && readFileSync("src/lib/scorecard/measures/inbox-facts.ts", "utf8").includes("ticketFacts("));

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
