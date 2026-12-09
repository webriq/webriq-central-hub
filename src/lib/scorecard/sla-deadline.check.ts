// Task 519 — checks for sla-deadline.ts against QA's fixtures (_docs/testing/516-score-fixtures.ts).   npx tsx src/lib/scorecard/sla-deadline.check.ts
import { SLA_DEADLINE_FIXTURES, SLA_TICKET_FIXTURES } from "../../../_docs/testing/516-score-fixtures";
import { finalClose, pausesFromEvents, SLA_DEADLINE_MODE, slaDeadline, slaDeadlineByDay, slaDeadlineFor } from "./sla-deadline";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
/** Fixture times are Manila local, e.g. "2027-01-11T09:00". */
const inst = (local: string) => `${local}:00+08:00`;
const local = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 16);

for (const f of SLA_DEADLINE_FIXTURES) {
  const due = slaDeadline({
    createdAt: inst(f.createdAt), value: f.value, unit: f.unit, holidays: new Set(f.holidays ?? []),
    pauses: (f.pauses ?? []).map(([s, e]) => [inst(s), inst(e)] as const),
  });
  eq(`deadline ${f.id}`, local(due), f.due);
}

// Monotonic: a later creation never gets an earlier deadline (hourly sweep over two weeks, both units).
{
  const prev = { business_days: 0, window_minutes: 0 };
  let bad = 0;
  for (let h = 0; h < 14 * 24; h++) {
    const created = new Date(Date.parse("2027-01-04T00:00:00+08:00") + h * 3600_000).toISOString();
    for (const unit of ["business_days", "window_minutes"] as const) {
      const d = Date.parse(slaDeadline({ createdAt: created, value: unit === "business_days" ? 1 : 60, unit }));
      if (d < prev[unit]) bad++;
      prev[unit] = d;
    }
  }
  eq("monotonic over a two-week hourly sweep", bad, 0);
}

// Tickets: critical resolution = 240 window_minutes; created = the first event; met = final close ≤ deadline (with pauses).
for (const f of SLA_TICKET_FIXTURES) {
  const events = f.events.map((e) => ({ at: inst(e.at), to: e.to, reason: e.reason ?? null }));
  const due = slaDeadline({ createdAt: events[0].at, value: 240, unit: "window_minutes", pauses: pausesFromEvents(events) });
  const close = finalClose(events);
  if (f.due) eq(`ticket ${f.id}: deadline`, local(due), f.due);
  if (close) eq(`ticket ${f.id}: met`, Date.parse(close) <= Date.parse(due), f.met);
  else eq(`ticket ${f.id}: not closed, SLA state`, f.met, true); // open and under the deadline at the check time
}

// A pause that starts after the deadline in force never moves it (a hold after a breach cannot turn missed into met).
{
  const due = (pauses: [string, string][], createdAt = "2027-01-11T09:00", value = 240, unit: "window_minutes" | "business_days" = "window_minutes") =>
    local(slaDeadline({ createdAt: inst(createdAt), value, unit, pauses: pauses.map(([a, b]) => [inst(a), inst(b)] as const) }));
  eq("pause before the deadline extends it", due([["2027-01-11T10:00", "2027-01-11T12:00"]]), "2027-01-11T15:00");
  eq("pause starting after the deadline is ignored", due([["2027-01-11T14:00", "2027-01-12T10:00"]]), "2027-01-11T13:00");
  eq("pause starting exactly at the deadline is ignored", due([["2027-01-11T13:00", "2027-01-11T17:00"]]), "2027-01-11T13:00");
  eq("pause one minute before the deadline counts in full", due([["2027-01-11T12:59", "2027-01-11T17:59"]]), "2027-01-11T18:00" /* 13:00 deadline + the whole 5 h pause (all inside the window) */);
  eq("business days: late hold ignored", due([["2027-01-12T10:00", "2027-01-13T10:00"]], "2027-01-11T09:00", 1, "business_days"), "2027-01-12T09:00");
  eq("two pauses applied in time order; the second starts after the first has moved the deadline", due([["2027-01-11T10:00", "2027-01-11T12:00"], ["2027-01-11T14:00", "2027-01-11T15:00"]]), "2027-01-11T16:00");
  eq("second pause starting after the moved deadline is ignored", due([["2027-01-11T10:00", "2027-01-11T12:00"], ["2027-01-11T15:30", "2027-01-11T16:30"]]), "2027-01-11T15:00");
  eq("pauses given out of order give the same answer", due([["2027-01-11T14:00", "2027-01-11T15:00"], ["2027-01-11T10:00", "2027-01-11T12:00"]]), "2027-01-11T16:00");
}

// Midnight edges (business_days): the same clock time on the next business day, never the Saturday midnight.
{
  const bd = (createdAt: string, value: number, pauses: [string, string][] = [], holidays: string[] = []) =>
    local(slaDeadline({ createdAt: inst(createdAt), value, unit: "business_days", holidays: new Set(holidays), pauses: pauses.map(([a, b]) => [inst(a), inst(b)] as const) }));
  eq("Friday 00:00 + 1 business day = Monday 00:00", bd("2027-01-08T00:00", 1), "2027-01-11T00:00");
  eq("Thursday 00:00 + 1 = Friday 00:00", bd("2027-01-07T00:00", 1), "2027-01-08T00:00");
  eq("Monday 00:00 + 1 = Tuesday 00:00", bd("2027-01-11T00:00", 1), "2027-01-12T00:00");
  eq("Friday 00:00 + 5 = next Friday 00:00", bd("2027-01-08T00:00", 5), "2027-01-15T00:00");
  eq("Thursday 00:00 + 1 with Friday a holiday = Monday 00:00", bd("2027-01-14T00:00", 1, [], ["2027-01-15"]), "2027-01-18T00:00");
  eq("a pause ending on Friday midnight (Fri 00:00 hold from Thu 12:00)", bd("2027-01-07T09:00", 1, [["2027-01-07T12:00", "2027-01-08T00:00"]]), "2027-01-08T21:00");
  eq("a pause ending exactly Monday 00:00 over a weekend adds only the Friday time", bd("2027-01-08T12:00", 1, [["2027-01-08T12:00", "2027-01-11T00:00"]]), "2027-01-12T00:00");
  eq("a hold from Friday 00:00 to Monday 00:00 covers the whole Friday: +24h", bd("2027-01-07T12:00", 1, [["2027-01-08T00:00", "2027-01-11T00:00"]]), "2027-01-11T12:00");
  eq("a hold over the weekend only (Sat 00:00 → Mon 00:00) adds nothing", bd("2027-01-08T12:00", 1, [["2027-01-09T00:00", "2027-01-11T00:00"]]), "2027-01-11T12:00");
}

// pausesFromEvents / finalClose behaviour
{
  const ev = (at: string, to: string, reason?: string) => ({ at: inst(at), to, reason: reason ?? null });
  eq("pause: third_party never pauses", pausesFromEvents([ev("2027-01-11T09:00", "open"), ev("2027-01-11T10:00", "on_hold", "third_party"), ev("2027-01-12T09:00", "open")]), []);
  eq("pause: still on hold ends at asOf", pausesFromEvents([ev("2027-01-11T10:00", "on_hold", "waiting_on_client")], inst("2027-01-11T12:00")), [[inst("2027-01-11T10:00"), inst("2027-01-11T12:00")]]);
  eq("pause: still on hold, no asOf adds none", pausesFromEvents([ev("2027-01-11T10:00", "on_hold", "waiting_on_client")]), []);
  eq("pause: unsorted input", pausesFromEvents([ev("2027-01-12T09:00", "open"), ev("2027-01-11T10:00", "closed")]), [[inst("2027-01-11T10:00"), inst("2027-01-12T09:00")]]);
  eq("pause: a final close adds none even with asOf", pausesFromEvents([ev("2027-01-11T10:00", "closed")], inst("2027-02-01T00:00")), []);
  eq("finalClose: reopened ticket has none", finalClose([ev("2027-01-11T10:00", "closed"), ev("2027-01-12T09:00", "open")]), null);
  eq("finalClose: last close wins", finalClose([ev("2027-01-11T10:00", "closed"), ev("2027-01-12T09:00", "open"), ev("2027-01-12T11:00", "closed")]), inst("2027-01-12T11:00"));
  // A custom window from sla_policies (08:00–17:00) is honoured.
  eq("custom window 08:00-17:00", local(slaDeadline({ createdAt: inst("2027-01-11T16:30"), value: 60, unit: "window_minutes", window: { startMinute: 480, endMinute: 1020 } })), "2027-01-12T08:30");
}

// Task 605 — the calendar-day rule (the business-time checks above still hold for slaDeadline itself: the stale rule and the switch-back use it).
{
  const day = (createdAt: string, value: number, unit: "window_minutes" | "business_days", pauses: [string, string][] = []) =>
    local(slaDeadlineByDay({ createdAt: inst(createdAt), value, unit, pauses: pauses.map(([a, b]) => [inst(a), inst(b)] as const) }));
  eq("605: SLA callers use the calendar-day rule", SLA_DEADLINE_MODE, "calendar_days");
  eq("605: Normal resolution (3 business days) = 3 calendar days, end of day", day("2027-01-08T10:00", 3, "business_days"), "2027-01-11T23:59");
  eq("605: weekend counts (Fri + 1 = Sat)", day("2027-01-08T10:00", 1, "business_days"), "2027-01-09T23:59");
  eq("605: Critical response 60 window_minutes = same day", day("2027-01-11T23:30", 60, "window_minutes"), "2027-01-11T23:59");
  eq("605: holidays ignored", local(slaDeadlineFor({ createdAt: inst("2027-01-11T10:00"), value: 1, unit: "business_days", holidays: new Set(["2027-01-12"]) })), "2027-01-12T23:59");
  eq("605: switch back gives the business-time deadline", local(slaDeadlineFor({ createdAt: inst("2027-01-08T10:00"), value: 1, unit: "business_days" }, "business_time")), "2027-01-11T10:00");
  // Monotonic in creation time, for the calendar rule too.
  let prevDay = 0;
  let badDay = 0;
  for (let h = 0; h < 14 * 24; h++) {
    const d = Date.parse(slaDeadlineByDay({ createdAt: new Date(Date.parse("2027-01-04T00:00:00+08:00") + h * 3600_000).toISOString(), value: 1, unit: "business_days" }));
    if (d < prevDay) badDay++;
    prevDay = d;
  }
  eq("605: calendar deadlines are monotonic", badDay, 0);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("sla-deadline: all checks passed");
