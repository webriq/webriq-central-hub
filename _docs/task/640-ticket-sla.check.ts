// Task 640 — Desk ticket SLA card: pure checks. Run: node_modules/.bin/tsx _docs/task/640-ticket-sla.check.ts
// Made-up data only; no database, no AI. Proves the shared per-ticket helper (ticket-sla.ts) and the card model (ticket-sla-card.ts).
import assert from "node:assert/strict";
import { slaDeadlineFor, slaDeadlineByDay, pausesFromEvents, pauseMovesDeadline, finalClose } from "../../src/lib/scorecard/sla-deadline";
import { pickVersion, type SlaVersion } from "../../src/lib/scorecard/sla-versions";
import { ticketFacts, slaLegs, runningHold, type TicketSlaRow, type SlaRulesFor } from "../../src/lib/scorecard/ticket-sla";
import { buildCard, legOf, notCountedView, quarterDateOf, viewFor, seesSlaDetail, TRIAL_NOTE, type SlaCard, type NotCounted, type SlaView } from "../../src/lib/scorecard/ticket-sla-card";
import { resolutionTimeForTrial } from "../../src/lib/scorecard/trial-resolution";
import type { SlaSeverity } from "../../src/lib/scorecard/severity";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

let id = 1;
const ver = (severity: SlaSeverity, reply: number, close: number, from: string): SlaVersion => ({ id: id++, severity, reply_days: reply, close_days: close, effective_from: from, set_by: null, set_at: from, based_on: null });
const VERSIONS: SlaVersion[] = [
  ver("normal", 1, 3, "2026-01-01T00:00:00Z"), ver("high", 0, 1, "2026-01-01T00:00:00Z"), ver("critical", 0, 0, "2026-01-01T00:00:00Z"), ver("low", 1, 5, "2026-01-01T00:00:00Z"),
];
const rulesFor = (versions: SlaVersion[]): SlaRulesFor => (sev, at) => {
  const v = pickVersion(versions, sev, at)!;
  return { response: { value: v.reply_days, unit: "business_days" }, resolution: { value: v.close_days, unit: "business_days" }, window: { startMinute: 420, endMinute: 1140 } };
};
const row = (o: Partial<TicketSlaRow> = {}): TicketSlaRow => ({
  id: "t1", ticket_id: "TKT-1", subject: "Made-up subject", priority: "normal", status: "open",
  created_at: "2026-12-07T02:00:00Z", updated_at: "2026-12-07T02:00:00Z", first_response_at: null, resolved_at: null, ...o,
});
const run = (r: TicketSlaRow, events: { at: string; to_status: string | null; reason: string | null }[] = [], o: { versions?: SlaVersion[]; now?: string; lastReply?: string | null; override?: { reason: string; by: string | null } | null } = {}) =>
  ticketFacts({ row: r, events, forTicket: rulesFor(o.versions ?? VERSIONS), holidays: new Set(), nowIso: o.now ?? "2026-12-08T02:00:00Z", lastReply: o.lastReply ?? null, override: o.override ?? null });
const card = (r: TicketSlaRow, events: Parameters<typeof run>[1] = [], o: Parameters<typeof run>[2] = {}): SlaCard => {
  const f = run(r, events, o);
  const rule = rulesFor(o.versions ?? VERSIONS)(f.severity, r.created_at);
  const hold = runningHold({ status: r.status, events, createdAt: r.created_at, rule: rule.resolution, window: rule.window, holidays: new Set(), nowIso: o.now ?? "2026-12-08T02:00:00Z" });
  const c = buildCard({ facts: f, nowIso: o.now ?? "2026-12-08T02:00:00Z", replyValue: rule.response.value, replyUnit: rule.response.unit, closeValue: rule.resolution.value, closeUnit: rule.resolution.unit, hold }, "2026-12-trial");
  return c;
};

ok("normal ticket: reply due next Manila day, close in 3 days", () => {
  const c = card(row()); // created Mon 2026-12-07 10:00 Manila
  assert.equal(c.reply.dueDate, "2026-12-08"); assert.equal(c.close.dueDate, "2026-12-10");
  assert.equal(c.replyDays, "1 day"); assert.equal(c.closeDays, "3 days");
});
ok("open legs: due today / due in N / overdue by N, on Manila dates", () => {
  assert.equal(legOf("2026-12-08T15:59:59.999Z", false, false, "2026-12-08T01:00:00Z").text, "Due today");
  assert.equal(legOf("2026-12-10T15:59:59.999Z", false, false, "2026-12-08T01:00:00Z").text, "Due in 2 days");
  assert.equal(legOf("2026-12-09T15:59:59.999Z", false, false, "2026-12-08T01:00:00Z").text, "Due in 1 day");
  assert.equal(legOf("2026-12-06T15:59:59.999Z", false, false, "2026-12-08T01:00:00Z").text, "Overdue by 2 days");
  assert.equal(legOf("2026-12-07T15:59:59.999Z", false, false, "2026-12-08T01:00:00Z").text, "Overdue by 1 day");
});
ok("Manila midnight: 15:59 UTC is still today, 16:00 UTC is tomorrow", () => {
  const due = "2026-12-08T15:59:59.999Z"; // end of Manila 12-08
  assert.equal(legOf(due, false, false, "2026-12-08T15:59:00Z").text, "Due today");
  assert.equal(legOf(due, false, false, "2026-12-08T16:00:00Z").text, "Overdue by 1 day");
});
ok("a reply on the deadline day at 23:59 Manila is Met; one second later is Missed", () => {
  const f1 = run(row({ first_response_at: "2026-12-08T15:59:59Z" }));
  const f2 = run(row({ first_response_at: "2026-12-08T16:00:00Z" }));
  assert.equal(slaLegs(f1).responseMet, true); assert.equal(slaLegs(f2).responseMet, false);
});
ok("done legs say Met / Missed", () => {
  const c = card(row({ first_response_at: "2026-12-07T05:00:00Z" }));
  assert.equal(c.reply.text, "Met");
  const late = card(row({ first_response_at: "2026-12-12T05:00:00Z" }), [], { now: "2026-12-13T00:00:00Z" });
  assert.equal(late.reply.text, "Missed");
});
ok("hold waiting_on_client extends the close deadline by the days it spans and shows paused", () => {
  const ev = [{ at: "2026-12-08T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" }];
  const c = card(row({ status: "on_hold" }), ev, { now: "2026-12-10T02:00:00Z" });
  assert.deepEqual(c.hold, { sinceDate: "2026-12-08", moves: true });
  assert.equal(c.close.dueDate, "2026-12-12"); // 12-10 + 2 days (the hold runs to now, Dec 8 → Dec 10)
});
ok("a hold that is not waiting_on_client does not pause or extend", () => {
  const ev = [{ at: "2026-12-08T02:00:00Z", to_status: "on_hold", reason: "internal_blocker" }];
  const c = card(row({ status: "on_hold" }), ev, { now: "2026-12-10T02:00:00Z" });
  assert.equal(c.hold, null); assert.equal(c.close.dueDate, "2026-12-10");
});
ok("a finished hold is not 'paused' any more but its days stay", () => {
  const ev = [
    { at: "2026-12-08T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" },
    { at: "2026-12-09T02:00:00Z", to_status: "open", reason: null },
  ];
  const c = card(row(), ev, { now: "2026-12-09T03:00:00Z" });
  assert.equal(c.hold, null); assert.equal(c.close.dueDate, "2026-12-11");
});
ok("close then reopen: the gap pauses the clock; the close is not final", () => {
  const ev = [
    { at: "2026-12-08T02:00:00Z", to_status: "closed", reason: null },
    { at: "2026-12-10T02:00:00Z", to_status: "open", reason: null },
  ];
  const f = run(row({ status: "open" }), ev, { now: "2026-12-11T00:00:00Z" });
  assert.equal(f.finalClose, null);
  assert.equal(f.resolutionDeadline, slaDeadlineFor({ createdAt: "2026-12-07T02:00:00Z", value: 3, unit: "business_days", pauses: pausesFromEvents(ev.map((e) => ({ at: e.at, to: e.to_status, reason: e.reason })), "2026-12-11T00:00:00Z") }));
  assert.equal(card(row({ status: "open" }), ev, { now: "2026-12-11T00:00:00Z" }).close.dueDate, "2026-12-12");
});
ok("closed ticket: Met when the final close is within the deadline", () => {
  const ev = [{ at: "2026-12-09T02:00:00Z", to_status: "closed", reason: null }];
  const c = card(row({ status: "closed", first_response_at: "2026-12-07T05:00:00Z" }), ev);
  assert.equal(c.close.text, "Met"); assert.equal(finalClose(ev.map((e) => ({ at: e.at, to: e.to_status }))), "2026-12-09T02:00:00Z");
});
ok("no event history on a closed ticket falls back to resolved_at ?? updated_at (as the score does)", () => {
  const f = run(row({ status: "closed", resolved_at: "2026-12-09T02:00:00Z" }));
  assert.equal(f.finalClose, "2026-12-09T02:00:00Z"); assert.equal(f.noHistory, true);
  const g = run(row({ status: "closed", resolved_at: null, updated_at: "2026-12-30T02:00:00Z" }));
  assert.equal(g.finalClose, "2026-12-30T02:00:00Z");
});
ok("severity change: the ticket is judged on its CURRENT severity, at the days in force at creation", () => {
  const hi = card(row({ priority: "high" }));
  assert.equal(hi.severityLabel, "High"); assert.equal(hi.close.dueDate, "2026-12-08"); assert.equal(hi.reply.dueDate, "2026-12-07");
  const lo = card(row({ priority: "low" }));
  assert.equal(lo.close.dueDate, "2026-12-12");
});
ok("a later SLA deadlines change does not move an older ticket; a newer ticket gets the new days", () => {
  const changed = [...VERSIONS, ver("normal", 2, 7, "2026-12-08T00:00:00Z")];
  assert.equal(card(row(), [], { versions: changed }).close.dueDate, "2026-12-10");
  const newer = card(row({ created_at: "2026-12-09T02:00:00Z" }), [], { versions: changed });
  assert.equal(newer.close.dueDate, "2026-12-16"); assert.equal(newer.closeDays, "7 days");
});
ok("a change effective at the exact creation instant applies to that ticket", () => {
  const changed = [...VERSIONS, ver("normal", 2, 7, "2026-12-07T02:00:00Z")];
  assert.equal(card(row(), [], { versions: changed }).closeDays, "7 days");
});
ok("0 days = same day", () => {
  const c = card(row({ priority: "critical" }));
  assert.equal(c.replyDays, "same day"); assert.equal(c.reply.dueDate, "2026-12-07");
});
ok("December trial rule: the resolution time moves back to the last staff reply, and the card says so", () => {
  const ev = [{ at: "2026-12-12T02:00:00Z", to_status: "closed", reason: null }];
  const r = row({ status: "closed", first_response_at: "2026-12-07T05:00:00Z" });
  const without = run(r, ev); const withRule = run(r, ev, { lastReply: "2026-12-09T02:00:00Z" });
  assert.equal(slaLegs(without).resolutionMet, false); assert.equal(slaLegs(withRule).resolutionMet, true);
  assert.equal(withRule.realFinalClose, "2026-12-12T02:00:00Z");
  assert.equal(card(r, ev, { lastReply: "2026-12-09T02:00:00Z" }).trialNote, TRIAL_NOTE);
  assert.equal(TRIAL_NOTE, "Closed counted at the last staff reply (December trial rule).");
  assert.equal(card(r, ev).trialNote, null);
  assert.equal(resolutionTimeForTrial("2026-12-12T02:00:00Z", "2026-12-09T02:00:00Z", null), "2026-12-09T02:00:00Z");
});
ok("override: 'Counted as Met' text is shown and the legs are still honest", () => {
  const c = card(row({ first_response_at: "2026-12-20T00:00:00Z" }), [], { override: { reason: "Made-up reason text", by: "Ana Test" }, now: "2026-12-21T00:00:00Z" });
  assert.equal(c.reply.text, "Missed");
  assert.match(c.overrideText ?? "", /Counted as Met \(trial override by Ana Test\): Made-up reason text/);
});
ok("not counted: managers get the reason, everyone else just 'Not counted for SLA'", () => {
  for (const k of ["not_a_ticket", "deleted", "test", "outside_projects"] as NotCounted[]) {
    for (const role of ["admin", "super_admin", "pm"]) {
      const v = notCountedView(k, role, "2027-Q1") as { text: string };
      assert.match(v.text, /^Not counted for SLA: /);
    }
    for (const role of ["developer", "hr", "marketing"]) assert.deepEqual(notCountedView(k, role, "2027-Q1"), { kind: "not_counted", text: "Not counted for SLA" });
  }
  assert.equal((notCountedView("outside_projects", "pm", "2027-Q1") as { text: string }).text, "Not counted for SLA: project not in Projects that count for Q1 2027");
});
ok("role filter: a developer's props never hold the override, who set it, its note, or the Team Performance link", () => {
  const c = card(row({ first_response_at: "2026-12-20T00:00:00Z" }), [], { override: { reason: "Secret made-up reason", by: "Ana Test" }, now: "2026-12-21T00:00:00Z" });
  for (const role of ["developer", "hr", "marketing"]) {
    const v = viewFor(c, role);
    assert.deepEqual(v, { kind: "met_only" });
    const text = JSON.stringify(v);
    assert.doesNotMatch(text, /Secret made-up reason|Ana Test|override|performance/i);
  }
  for (const role of ["admin", "super_admin", "pm"]) {
    const v = viewFor(c, role) as Extract<SlaView, { kind: "deadlines" }>;
    assert.match(v.overrideText ?? "", /Secret made-up reason/); assert.equal(v.slaHref, "/performance/sla");
  }
});
ok("role filter: no override -> a developer sees the dates and states but no link and no override fields", () => {
  const v = viewFor(card(row()), "developer") as Extract<SlaView, { kind: "deadlines" }>;
  assert.equal(v.kind, "deadlines"); assert.equal(v.overrideText, null); assert.equal(v.slaHref, null);
  assert.ok(!("hasOverride" in v)); assert.equal(v.reply.dueDate, "2026-12-08");
  assert.ok(!seesSlaDetail("developer") && !seesSlaDetail(null) && !seesSlaDetail("client") && seesSlaDetail("pm"));
});
ok("quarter rule: final close date when closed, else the closing deadline's date", () => {
  const closed = run(row({ status: "closed" }), [{ at: "2026-12-31T15:00:00Z", to_status: "closed", reason: null }], { now: "2027-01-05T00:00:00Z" });
  assert.equal(quarterDateOf(closed), "2026-12-31"); // 23:00 Manila on Dec 31... 15:00Z = 23:00 Manila
  const closedLate = run(row({ status: "closed" }), [{ at: "2026-12-31T16:30:00Z", to_status: "closed", reason: null }], { now: "2027-01-05T00:00:00Z" });
  assert.equal(quarterDateOf(closedLate), "2027-01-01"); // 00:30 Manila Jan 1
  assert.equal(quarterDateOf(run(row())), "2026-12-10");
});

ok("F1: a hold that started after the closing deadline is shown as not moving it, and the score agrees", () => {
  // created Mon 12-07, 3 days -> due end of 12-10. Hold starts 12-11 (after), runs to now 12-14.
  const late = [{ at: "2026-12-11T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" }];
  const c = card(row({ status: "on_hold" }), late, { now: "2026-12-14T02:00:00Z" });
  assert.deepEqual(c.hold, { sinceDate: "2026-12-11", moves: false });
  assert.equal(c.close.dueDate, "2026-12-10"); // the deadline did not move: the card and the score say the same
  const onDay = [{ at: "2026-12-10T10:00:00Z", to_status: "on_hold", reason: "waiting_on_client" }]; // 18:00 Manila on the due day
  assert.equal(card(row({ status: "on_hold" }), onDay, { now: "2026-12-12T02:00:00Z" }).hold?.moves, true);
  // an earlier finished hold moved the deadline; a new hold after THAT deadline does not
  const two = [
    { at: "2026-12-08T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" }, { at: "2026-12-09T02:00:00Z", to_status: "open", reason: null },
    { at: "2026-12-12T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" },
  ];
  const t = card(row({ status: "on_hold" }), two, { now: "2026-12-13T02:00:00Z" });
  assert.equal(t.close.dueDate, "2026-12-11"); assert.equal(t.hold?.moves, false);
  assert.equal(runningHold({ status: "open", events: late, createdAt: "2026-12-07T02:00:00Z", rule: { value: 3, unit: "business_days" }, window: { startMinute: 0, endMinute: 1 }, holidays: new Set(), nowIso: "2026-12-14T00:00:00Z" }), null);
});
ok("F1: pauseMovesDeadline is the rule slaDeadlineByDay applies (every start hour around the due day)", () => {
  const created = "2026-12-07T02:00:00Z";
  const due = slaDeadlineByDay({ createdAt: created, value: 3, unit: "business_days" });
  for (let h = -60; h <= 60; h++) {
    const start = new Date(Date.parse("2026-12-10T12:00:00Z") + h * 3_600_000).toISOString();
    const end = new Date(Date.parse(start) + 2 * 86_400_000).toISOString(); // spans at least one more Manila day
    const moved = slaDeadlineByDay({ createdAt: created, value: 3, unit: "business_days", pauses: [[start, end]] }) !== due;
    assert.equal(pauseMovesDeadline(start, due), moved, `start ${start}`);
  }
});
ok("F2/N4/N3: wording and the manager-only quarter line", () => {
  const c = card(row());
  assert.equal(c.quarterNote, "Counted in the December 2026 trial.");
  assert.equal((viewFor(c, "pm") as { quarterNote: string }).quarterNote, "Counted in the December 2026 trial.");
  assert.equal((viewFor(c, "developer") as { quarterNote: string | null }).quarterNote, null);
  assert.equal((viewFor(card(row()), "developer") as { overrideText: unknown }).overrideText, null);
});

// ── S1–S3: the narrow read, against a stand-in for adminClient (set the env before the module that builds the client loads) ──
type R = Record<string, unknown>;
function fakeDb(tables: Record<string, R[]>, errors: Record<string, { code?: string; message: string }> = {}) {
  const calls: string[] = [];
  const from = (t: string) => {
    const f: ((r: R) => boolean)[] = []; let head = false, lim = 1000, one = false;
    const b: any = {
      select: (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; return b; },
      eq: (c: string, v: unknown) => { f.push((r) => r[c] === v); return b; },
      in: (c: string, vs: unknown[]) => { f.push((r) => vs.includes(r[c])); return b; },
      order: () => b, limit: (n: number) => { lim = Math.min(n, 1000); return b; }, // PostgREST's cap
      maybeSingle: () => { one = true; return b; },
      then: (res: (v: unknown) => unknown) => {
        calls.push(t);
        if (errors[t]) return res({ data: null, error: errors[t], count: null });
        const rows = (tables[t] ?? []).filter((r) => f.every((x) => x(r)));
        return res(head ? { data: null, error: null, count: rows.length } : { data: one ? rows[0] ?? null : rows.slice(0, lim), error: null });
      },
    };
    return b;
  };
  return { db: { from } as never, calls };
}
async function serverChecks() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9"; process.env.SUPABASE_SECRET_KEY = "x";
  const { loadTicketSlaInputs, loadTicketEvents } = await import("../../src/lib/scorecard/ticket-sla-server");
  const scope: R[] = Array.from({ length: 1200 }, (_, i) => ({ quarter: "2027-Q1", project_id: `p-${i}`, counts: i % 2 === 0 }));
  const projects: R[] = [{ id: "p-1199", customer_id: "c-1", is_test: false }, { id: "p-1199x", customer_id: "c-2", is_test: false }, { id: "p-1198", customer_id: "c-3", is_test: false }, { id: "p-9", customer_id: "c-4", is_test: true }];
  scope.push({ quarter: "2027-Q1", project_id: "p-1199x", counts: true });
  const t = { performance_project_scope: scope, projects };
  const run = async (cust: string) => (await loadTicketSlaInputs("t1", cust, "2027-Q1", false, fakeDb(t).db)).customerCounts;
  assert.equal(await run("c-1"), false, "project 1199 is in the list (row 1,199 of 1,201, past the 1,000-row cap) with counts=false");
  assert.equal(await run("c-2"), true, "its counted row is the 1,201st: a capped list would have missed it");
  assert.equal(await run("c-3"), true, "p-1198 is a counted row at position 1,198, past the cap");
  assert.equal(await run("c-9"), false, "a customer with no projects, in a quarter that has a list, does not count");
  assert.equal(await run("c-4"), false, "test projects never count");
  const none = await loadTicketSlaInputs("t1", "c-9", "2027-Q2", false, fakeDb(t).db);
  assert.equal(none.customerCounts, true, "a quarter with no rows has no list: everything counts");
  const missingTable = await loadTicketSlaInputs("t1", "c-9", "2027-Q1", false, fakeDb(t, { performance_project_scope: { code: "42P01", message: "x" } }).db);
  assert.equal(missingTable.customerCounts, true);
  // S3: every "not there yet" code means no override; anything else throws
  for (const code of ["42P01", "PGRST205", "42703", "PGRST204"]) assert.equal((await loadTicketSlaInputs("t1", null, null, true, fakeDb({}, { performance_ticket_override: { code, message: "m" } }).db)).override, null, code);
  await assert.rejects(loadTicketSlaInputs("t1", null, null, true, fakeDb({}, { performance_ticket_override: { code: "XX000", message: "boom" } }).db), /boom/);
  const withOv = await loadTicketSlaInputs("t1", null, "2026-12-trial", true, fakeDb({ performance_ticket_override: [{ quarter: "2026-12-trial", inbox_id: "t1", reason: "r", set_by: "u" }] }).db);
  assert.deepEqual(withOv.override, { reason: "r", setBy: "u" });
  // S1: the ticket's events are read once by their own function; the second pass never touches status_events
  const g = fakeDb({ status_events: [{ entity_type: "inbox", entity_id: "t1", to_status: "closed", reason: null, at: "2026-12-09T02:00:00Z" }] });
  assert.equal((await loadTicketEvents("t1", g.db)).length, 1);
  const g2 = fakeDb(t); await loadTicketSlaInputs("t1", "c-1", "2027-Q1", true, g2.db);
  assert.ok(!g2.calls.includes("status_events"), "pass 2 does not read status_events");
  n += 4; console.log("PASS S1: events read once; S2: 1,201 scope rows, customer filter + head count; S3: missing-table codes");
}

serverChecks().then(() => console.log(`${n} ok`), (e) => { console.error(e); process.exit(1); });
