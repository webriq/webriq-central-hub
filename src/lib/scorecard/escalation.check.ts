// Task 524 — checks for escalation.ts.   npx tsx src/lib/scorecard/escalation.check.ts
import { RISK_CLEARED_STATUSES, CLOSED_STATUSES } from "../list-filters/params";
import {
  ALL_HANDS_BUSINESS_HOURS_ONLY, ALL_HANDS_WHEN, allHandsBusinessHoursOnly, businessDaysUntil, gateAllHands, inAllHandsHours, isAllHandsWindow, isBusinessDay, isClearedStatus, isRiskCleared, isAllHandsEscalatable, isEscalatable, lastActivity, rankOf, riskLevel, shouldAlert, RISK_LEVELS,
  type EscalationItem, type RiskLevel,
} from "./escalation";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const M = (local: string) => new Date(`${local}:00+08:00`); // Manila local, e.g. "2027-01-11T09:00"
const none = new Set<string>();
// 2027-01-11 is a Monday.

// ── shouldAlert: only on a raise ──
{
  const L: (RiskLevel | null)[] = [null, ...RISK_LEVELS];
  const raised: string[] = [];
  for (const a of L) for (const b of L) if (shouldAlert(a, b)) raised.push(`${a}>${b}`);
  eq("alerts exactly when the new level outranks the old (15 of 36 pairs)", raised.length, 15);
  eq("same level never alerts", RISK_LEVELS.map((l) => shouldAlert(l, l)), [false, false, false, false, false]);
  eq("lowering never alerts", [shouldAlert("overdue", "critical"), shouldAlert("critical", "high_risk"), shouldAlert("all_hands", "overdue")], [false, false, false]);
  eq("clearing never alerts", shouldAlert("critical", null), false);
  eq("a re-raise after a clear alerts again", [shouldAlert("high_risk", null), shouldAlert(null, "high_risk")], [false, true]);
  eq("all_hands outranks overdue", [rankOf("all_hands") > rankOf("overdue"), shouldAlert("overdue", "all_hands")], [true, true]);
}

// ── business days to the due date ──
eq("Mon → Wed = 2", businessDaysUntil("2027-01-11", "2027-01-13", none), 2);
eq("Fri → Mon = 1 (the weekend does not count)", businessDaysUntil("2027-01-08", "2027-01-11", none), 1);
eq("Fri → Tue = 2", businessDaysUntil("2027-01-08", "2027-01-12", none), 2);
eq("a holiday on Monday: Fri → Tue = 1", businessDaysUntil("2027-01-08", "2027-01-12", new Set(["2027-01-11"])), 1);
eq("same day = 0, past = 0", [businessDaysUntil("2027-01-13", "2027-01-13", none), businessDaysUntil("2027-01-13", "2027-01-11", none)], [0, 0]);
eq("a due date on a Saturday adds nothing after Friday", businessDaysUntil("2027-01-14", "2027-01-16", none), 1);

// ── due-date levels (task, committed Friday 2027-01-15) ──
const task = (o: Partial<Extract<EscalationItem, { kind: "task" }>>): EscalationItem => ({ kind: "task", status: "open", committed: "2027-01-15", lastActivityAt: null, ...o });
const at = (local: string, item: EscalationItem, holidays: ReadonlySet<string> = none) => riskLevel(item, M(local), holidays);
eq("Mon (4 business days left) → none", at("2027-01-11T07:00", task({})), null);
eq("Tue (3 left) → none", at("2027-01-12T07:00", task({})), null);
eq("Wed (2 left) → high_risk", at("2027-01-13T07:00", task({})), "high_risk");
eq("Thu (1 left) → critical", at("2027-01-14T07:00", task({})), "critical");
eq("Fri, due today → critical", at("2027-01-15T07:00", task({})), "critical");
eq("Fri 23:59 Manila, still due today → critical", at("2027-01-15T23:59", task({})), "critical");
eq("Sat 00:00 Manila (the midnight edge) → overdue", at("2027-01-16T00:00", task({})), "overdue");
eq("weekend before a Monday due date: Fri (1 left) → critical", at("2027-01-08T07:00", task({ committed: "2027-01-11" })), "critical");
eq("weekend before a Tuesday due date: Fri (2 left) → high_risk", at("2027-01-08T07:00", task({ committed: "2027-01-12" })), "high_risk");
eq("holiday Thu: Wed to a Fri due date has 1 day left → critical", at("2027-01-13T07:00", task({}), new Set(["2027-01-14"])), "critical");
eq("holidays Mon+Tue: Thu the 7th to Wed the 13th is 2 business days (Fri, Wed) → high_risk", at("2027-01-07T07:00", task({ committed: "2027-01-13" }), new Set(["2027-01-11", "2027-01-12"])), "high_risk");
eq("no committed date → no due-date level", at("2027-01-20T07:00", task({ committed: null })), null);
eq("UTC-date trap: 2027-01-15T17:00Z is already Sat Manila → overdue", riskLevel(task({}), new Date("2027-01-15T17:00:00Z"), none), "overdue");

// ── cleared statuses ──
for (const status of ["ready_for_qa", "testing_completed", "for_client_approval", "ready_to_merge", "post_live_qa", "closed", "Closed", "done", "cancelled"]) {
  eq(`overdue but ${status} → cleared`, at("2027-01-20T07:00", task({ status })), null);
}
eq("in_progress and overdue → overdue", at("2027-01-20T07:00", task({ status: "in_progress" })), "overdue");
eq("open and overdue → overdue", at("2027-01-20T07:00", task({ status: "open" })), "overdue");
eq("the cleared list holds every CLOSED status", CLOSED_STATUSES.every((s) => isClearedStatus(s)), true);
eq("the cleared list is the named constant", RISK_CLEARED_STATUSES.length, 8);

// ── isRiskCleared: the run's clear rule, one definition (task 587) ──
for (const status of RISK_CLEARED_STATUSES) eq(`task ${status} → isRiskCleared`, isRiskCleared("task", status), true);
eq("task Ready_For_QA (mixed case) → cleared", isRiskCleared("task", "Ready_For_QA"), true);
for (const status of ["open", "in_progress", "on_hold", "", null, undefined]) eq(`task ${String(status)} → not cleared`, isRiskCleared("task", status), false);
eq("ticket closed → cleared", isRiskCleared("ticket", "closed"), true);
eq("ticket Closed → cleared", isRiskCleared("ticket", "Closed"), true);
for (const status of ["open", "on_hold", "done", "ready_for_qa", "cancelled", null]) eq(`ticket ${String(status)} → not cleared (the run only clears closed)`, isRiskCleared("ticket", status), false);
for (const status of ["ready_for_qa", "closed", "open", "in_progress"]) {
  eq(`riskLevel agrees with isRiskCleared for task ${status}`, at("2027-01-20T07:00", task({ status })) === null, isRiskCleared("task", status));
}

// ── stale: exactly 2 business days of no activity ──
const stale = (lastActivityAt: string, committed: string | null = null): EscalationItem => task({ status: "in_progress", committed, lastActivityAt: M(lastActivityAt).toISOString() });
eq("Mon 10:00 activity: Wed 09:59 → none", at("2027-01-13T09:59", stale("2027-01-11T10:00")), null);
eq("Mon 10:00 activity: Wed 10:00 → stale", at("2027-01-13T10:00", stale("2027-01-11T10:00")), "stale");
eq("Mon 10:00 activity: Tue 23:59 → none", at("2027-01-12T23:59", stale("2027-01-11T10:00")), null);
eq("Fri 10:00 activity: Tue 09:59 → none (Fri→Mon is 1 day, the weekend adds nothing)", at("2027-01-12T09:59", stale("2027-01-08T10:00")), null);
eq("Fri 10:00 activity: Tue 10:00 → stale", at("2027-01-12T10:00", stale("2027-01-08T10:00")), "stale");
eq("Fri 10:00 activity, Monday a holiday: Tue 10:00 → none", at("2027-01-12T10:00", stale("2027-01-08T10:00"), new Set(["2027-01-11"])), null);
eq("Fri 10:00 activity, Monday a holiday: Wed 10:00 → stale", at("2027-01-13T10:00", stale("2027-01-08T10:00"), new Set(["2027-01-11"])), "stale");
eq("midnight edge: Fri 00:00 activity: Mon 23:59 → none", at("2027-01-11T23:59", stale("2027-01-08T00:00")), null);
eq("midnight edge: Fri 00:00 activity: Tue 00:00 → stale", at("2027-01-12T00:00", stale("2027-01-08T00:00")), "stale");
eq("only in_progress goes stale (open with old activity → none)", at("2027-02-01T10:00", task({ status: "open", committed: null, lastActivityAt: M("2027-01-11T10:00").toISOString() })), null);
eq("in_progress without any activity time → not stale", at("2027-02-01T10:00", task({ status: "in_progress", committed: null, lastActivityAt: null })), null);
eq("stale and high_risk together → high_risk wins", at("2027-01-13T10:00", stale("2027-01-11T10:00", "2027-01-15")), "high_risk");
eq("stale and overdue together → overdue wins", at("2027-01-18T10:00", stale("2027-01-11T10:00", "2027-01-15")), "overdue");
eq("stale and critical together → critical wins", at("2027-01-14T10:00", stale("2027-01-11T10:00", "2027-01-15")), "critical");

// ── last activity: a date-only time log counts as the END of that day (Manila) ──
{
  const a = lastActivity({ logDates: ["2027-01-11"], commentAts: [], statusAts: [], createdAt: "2027-01-04T01:00:00Z" });
  eq("time log date → 23:59:59 Manila", a, "2027-01-11T15:59:59.000Z");
  eq("stale from Wed 23:59:59 after a Monday time log: 23:59:58 → none", riskLevel({ kind: "task", status: "in_progress", committed: null, lastActivityAt: a }, new Date("2027-01-13T15:59:58Z"), none), null);
  eq("stale from Wed 23:59:59 after a Monday time log: 23:59:59 → stale", riskLevel({ kind: "task", status: "in_progress", committed: null, lastActivityAt: a }, new Date("2027-01-13T15:59:59Z"), none), "stale");
  eq("the latest of log, comment, status change and creation wins", lastActivityAt3(), "2027-01-12T03:00:00.000Z");
  eq("only creation: created_at", lastActivity({ logDates: [], commentAts: [], statusAts: [], createdAt: "2027-01-04T01:00:00Z" }), "2027-01-04T01:00:00.000Z");
}
function lastActivityAt3() {
  return lastActivity({ logDates: ["2027-01-10"], commentAts: ["2027-01-12T03:00:00Z"], statusAts: ["2027-01-11T03:00:00Z"], createdAt: "2027-01-04T01:00:00Z" });
}

// ── tickets ──
const ticket = (o: Partial<Extract<EscalationItem, { kind: "ticket" }>>): EscalationItem => ({ kind: "ticket", status: "open", priority: "critical", createdAt: M("2027-01-09T22:00").toISOString(), resolutionDeadline: null, ...o });
eq("critical ticket created Sat 22:00: Sun 23:59:59 → none", riskLevel(ticket({}), M("2027-01-09T23:59"), none), null);
eq("... exactly 2 wall-clock hours later (Sun 00:00) → all_hands", riskLevel(ticket({}), M("2027-01-10T00:00"), none), "all_hands");
eq("... riskLevel says all_hands at any hour (Sat 21:00 + 2h); the raise itself is gated separately (task 582)", riskLevel(ticket({ createdAt: M("2027-01-09T21:00").toISOString() }), M("2027-01-09T23:00"), none), "all_hands");
eq("one second before 2 hours → none", riskLevel(ticket({}), new Date(M("2027-01-10T00:00").getTime() - 1000), none), null);
eq("a non-critical ticket never goes all_hands", riskLevel(ticket({ priority: "high" }), M("2027-01-12T12:00"), none), null);
eq("a closed ticket → none", riskLevel(ticket({ status: "closed" }), M("2027-01-12T12:00"), none), null);
eq("an on-hold critical ticket still counts (unresolved)", riskLevel(ticket({ status: "on_hold" }), M("2027-01-10T00:00"), none), "all_hands");
const due = (iso: string, o: Partial<Extract<EscalationItem, { kind: "ticket" }>> = {}) => ticket({ priority: "normal", createdAt: M("2027-01-11T09:00").toISOString(), resolutionDeadline: M(iso).toISOString(), ...o });
eq("ticket resolution deadline Thu 09:00: Thu 09:00:00 exactly → critical (not yet overdue)", riskLevel(due("2027-01-14T09:00"), M("2027-01-14T09:00"), none), "critical");
eq("... one minute later → overdue", riskLevel(due("2027-01-14T09:00"), M("2027-01-14T09:01"), none), "overdue");
eq("ticket 2 business days out → high_risk", riskLevel(due("2027-01-14T09:00"), M("2027-01-12T10:00"), none), "high_risk");
eq("critical ticket both all_hands and overdue → all_hands outranks", riskLevel(ticket({ resolutionDeadline: M("2027-01-10T08:00").toISOString() }), M("2027-01-12T10:00"), none), "all_hands");

// ── go-live guard (F1) ──
eq("priority compared case-insensitively: 'Critical' → all_hands", riskLevel(ticket({ priority: "Critical" }), M("2027-01-10T00:00"), none), "all_hands");
eq("critical ticket on hold waiting_on_client → no all_hands", riskLevel(ticket({ status: "on_hold", holdReason: "waiting_on_client" }), M("2027-01-12T10:00"), none), null);
eq("critical ticket on hold third_party → still all_hands", riskLevel(ticket({ status: "on_hold", holdReason: "third_party" }), M("2027-01-12T10:00"), none), "all_hands");
eq("critical ticket on hold internal_blocker → still all_hands", riskLevel(ticket({ status: "on_hold", holdReason: "internal_blocker" }), M("2027-01-12T10:00"), none), "all_hands");
eq("stale hold_reason on an open ticket is ignored", riskLevel(ticket({ status: "open", holdReason: "waiting_on_client" }), M("2027-01-12T10:00"), none), "all_hands");
eq("all_hands go-live: created on go-live date (Manila) → escalates", isAllHandsEscalatable("2027-01-01T20:00:00Z", "2027-01-02"), true);
eq("all_hands go-live: created the day before → skipped", isAllHandsEscalatable("2027-01-01T15:59:00Z", "2027-01-02"), false);
eq("all_hands go-live: null → off", isAllHandsEscalatable("2027-01-05T00:00:00Z", null), false);
eq("stale falls back to createdAt when lastActivityAt is null", at("2027-02-01T10:00", task({ status: "in_progress", committed: null, lastActivityAt: null, createdAt: M("2027-01-11T10:00").toISOString() })), "stale");
eq("null go-live: nothing escalates", isEscalatable("2027-01-15", null), false);
eq("committed before go-live: skipped", isEscalatable("2026-12-31", "2027-01-01"), false);
eq("committed on the go-live date: escalates", isEscalatable("2027-01-01", "2027-01-01"), true);
eq("committed after go-live: escalates", isEscalatable("2027-02-01", "2027-01-01"), true);
eq("no committed date: skipped", isEscalatable(null, "2027-01-01"), false);

// ── the daily run only works on business days ──
eq("Saturday → no", isBusinessDay(M("2027-01-09T07:00"), none), false);
eq("Monday → yes", isBusinessDay(M("2027-01-11T07:00"), none), true);
eq("Monday holiday → no", isBusinessDay(M("2027-01-11T07:00"), new Set(["2027-01-11"])), false);
eq("07:00 Manila Monday is Sunday 23:00Z: still Monday in Manila → yes", isBusinessDay(new Date("2027-01-10T23:00:00Z"), none), true);
eq("Friday 23:30Z is Saturday Manila → no", isBusinessDay(new Date("2027-01-08T23:30:00Z"), none), false);

// ── task 582: All hands raises only in business hours (Mon–Fri 07:00–19:00 Manila, not on HR holidays) ──
// task 583: the switch comes from NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY, default on.
const envNow = process.env.NEXT_PUBLIC_ALL_HANDS_BUSINESS_HOURS_ONLY;
eq(`the switch matches the env as parsed (env ${JSON.stringify(envNow ?? null)})`, ALL_HANDS_BUSINESS_HOURS_ONLY, allHandsBusinessHoursOnly(envNow));
eq("the rule text follows the switch", ALL_HANDS_WHEN.includes(ALL_HANDS_BUSINESS_HOURS_ONLY ? "Mon–Fri 07:00–19:00 Manila" : "at any time of day"), true);
for (const [raw, want] of [[undefined, true], [null, true], ["", true], ["true", true], ["TRUE", true], ["1", true], ["0", true], ["no", true], ["fasle", true],
  ["false", false], ["FALSE", false], ["False", false], [" false ", false], ["false\n", false]] as const) {
  eq(`env parse ${JSON.stringify(raw)} → ${want ? "on" : "off"}`, allHandsBusinessHoursOnly(raw), want);
}
// The window and carry-over cases pass the switch ON explicitly, so they hold whatever the env says.
const win = (local: string, h: ReadonlySet<string> = none) => isAllHandsWindow(M(local), h, true);
eq("Tue 06:59:59 → out", isAllHandsWindow(new Date(M("2027-01-12T07:00").getTime() - 1000), none, true), false);
eq("Tue 07:00:00 → in", win("2027-01-12T07:00"), true);
eq("Tue 18:59:59 → in", isAllHandsWindow(new Date(M("2027-01-12T19:00").getTime() - 1000), none, true), true);
eq("Tue 19:00:00 → out", win("2027-01-12T19:00"), false);
eq("Tue 12:00 → in", win("2027-01-12T12:00"), true);
eq("Tue 00:00 → out", win("2027-01-12T00:00"), false);
eq("Sat 10:00 → out", win("2027-01-09T10:00"), false);
eq("Sun 10:00 → out", win("2027-01-10T10:00"), false);
eq("holiday Wed 10:00 → out", win("2027-01-13T10:00", new Set(["2027-01-13"])), false);
eq("the day after the holiday, Thu 10:00 → in", win("2027-01-14T10:00", new Set(["2027-01-13"])), true);
eq("Manila hours, not UTC: Tue 07:00 Manila = Mon 23:00Z → in", isAllHandsWindow(new Date("2027-01-11T23:00:00Z"), none, true), true);
eq("hours test alone ignores the calendar: Sat 10:00 → in hours", inAllHandsHours(M("2027-01-09T10:00")), true);
eq("switch off: Sat 03:00 → in", isAllHandsWindow(M("2027-01-09T03:00"), none, false), true);
eq("switch off: holiday 23:00 → in", isAllHandsWindow(M("2027-01-13T23:00"), new Set(["2027-01-13"]), false), true);

eq("gate: all_hands from none, out of window → hold", gateAllHands("all_hands", null, false), "hold");
eq("gate: all_hands from overdue, out of window → hold", gateAllHands("all_hands", "overdue", false), "hold");
eq("gate: already all_hands, out of window → pass (never lowered by the clock)", gateAllHands("all_hands", "all_hands", false), "pass");
eq("gate: all_hands in window → pass", gateAllHands("all_hands", null, true), "pass");
for (const l of ["overdue", "critical", "high_risk", "stale"] as const) eq(`gate: ${l} out of window → pass (A3)`, gateAllHands(l, null, false), "pass");
eq("gate: a clear (null) out of window → pass", gateAllHands(null, "all_hands", false), "pass");

// Overnight carry-over: riskLevel + window, the way the run combines them.
const raise = (createdLocal: string, nowLocal: string, h: ReadonlySet<string> = none) => {
  const now = M(nowLocal);
  const next = riskLevel(ticket({ createdAt: M(createdLocal).toISOString() }), now, h);
  return next === "all_hands" ? gateAllHands(next, null, isAllHandsWindow(now, h, true)) : next;
};
eq("created Mon 23:00: Tue 01:00 → hold", raise("2027-01-11T23:00", "2027-01-12T01:00"), "hold");
eq("created Mon 23:00: Tue 06:59 → hold", raise("2027-01-11T23:00", "2027-01-12T06:59"), "hold");
eq("created Mon 23:00: Tue 07:00 → raises", raise("2027-01-11T23:00", "2027-01-12T07:00"), "pass");
eq("created Mon 23:00: Tue 07:10 (first allhands run) → raises", raise("2027-01-11T23:00", "2027-01-12T07:10"), "pass");
eq("created Tue 16:55: 18:55 → raises (inside)", raise("2027-01-12T16:55", "2027-01-12T18:55"), "pass");
eq("created Tue 18:30: 20:30 → hold", raise("2027-01-12T18:30", "2027-01-12T20:30"), "hold");
eq("created Tue 18:30: Wed 07:00 → raises", raise("2027-01-12T18:30", "2027-01-13T07:00"), "pass");
eq("created Fri 18:00: Sat 12:00 → hold", raise("2027-01-15T18:00", "2027-01-16T12:00"), "hold");
eq("created Fri 18:00: Sun 23:00 → hold", raise("2027-01-15T18:00", "2027-01-17T23:00"), "hold");
eq("created Fri 18:00: Mon 07:00 → raises", raise("2027-01-15T18:00", "2027-01-18T07:00"), "pass");
eq("created Fri 18:00, Monday a holiday: Mon 07:00 → hold", raise("2027-01-15T18:00", "2027-01-18T07:00", new Set(["2027-01-18"])), "hold");
eq("created Fri 18:00, Monday a holiday: Tue 07:00 → raises", raise("2027-01-15T18:00", "2027-01-19T07:00", new Set(["2027-01-18"])), "pass");
eq("created Tue 05:30: 07:00 → nothing yet (1.5 wall-clock hours)", raise("2027-01-12T05:30", "2027-01-12T07:00"), null);
eq("created Tue 05:30: 07:30 → raises (2 wall-clock hours)", raise("2027-01-12T05:30", "2027-01-12T07:30"), "pass");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("escalation: all checks passed");
