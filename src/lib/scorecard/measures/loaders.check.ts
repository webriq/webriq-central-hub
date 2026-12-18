// Task 519 — loader checks against an in-memory stand-in for adminClient (no database): inclusion rules, test-data exclusion,
// R17/R5/R6, checklist and deliverable items, unconfirmed kickoff, SLA legs and pauses, the 1000-row loop and "unavailable".
//   npx tsx src/lib/scorecard/measures/loaders.check.ts
import Module from "node:module";
import path from "node:path";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const PRE_257 = "sla_policy_versions"; // task 638: the loaders check runs before migration 257 unless a test seeds the table
let missing = new Set<string>([PRE_257]);
let broken = new Set<string>();

function builder(table: string) {
  type Err = { code: string; message: string } | null;
  const filters: ((r: Row) => boolean)[] = [];
  let lo = 0, hi = Infinity, limit0 = false;
  const b: Record<string, unknown> = {};
  const self = () => b;
  const cmp = (a: unknown, op: string, v: string) => {
    const s = a == null ? null : String(a);
    if (op === "gte") return s != null && s >= v;
    if (op === "lte") return s != null && s <= v;
    if (op === "neq") return s !== v;
    if (op === "is") return v === "null" && s === null;
    return false;
  };
  Object.assign(b, {
    select: (cols?: string) => { void cols; return self(); },
    eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return self(); },
    neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return self(); },
    is: (c: string, v: null) => { filters.push((r) => (r[c] ?? null) === v); return self(); },
    in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return self(); },
    not: (c: string, op: string, list: string) => {
      const vals = list.slice(1, -1).split(",").map((x) => x.replace(/"/g, ""));
      filters.push((r) => !vals.includes(String(r[c])));
      void op; return self();
    },
    lte: (c: string, v: string) => { filters.push((r) => cmp(r[c], "lte", v)); return self(); },
    gte: (c: string, v: string) => { filters.push((r) => cmp(r[c], "gte", v)); return self(); },
    or: (expr: string) => {
      const parts = expr.split(",").map((p) => { const [c, op, ...v] = p.split("."); return { c, op, v: v.join(".") }; });
      filters.push((r) => parts.some((p) => cmp(r[p.c], p.op, p.v)));
      return self();
    },
    order: () => self(),
    limit: (n: number) => { if (n === 0) limit0 = true; return self(); },
    range: (a: number, z: number) => { lo = a; hi = z; return self(); },
    then: (res: (v: { data: Row[] | null; error: Err }) => unknown) => {
      if (broken.has(table)) return res({ data: null, error: { code: "XX000", message: `boom ${table}` } });
      if (missing.has(table)) return res({ data: null, error: { code: "42P01", message: `relation ${table} does not exist` } });
      const rows = limit0 ? [] : (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(lo, hi + 1);
      return res({ data: rows, error: null });
    },
  });
  return b;
}
const fake = { from: (t: string) => builder(t) };

// Replace "@/lib/supabase/admin" (and the session client used by sla-policies' default) before the loaders load.
const root = path.resolve(__dirname, "../../..");
for (const rel of ["lib/supabase/admin.ts"]) {
  const file = path.join(root, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = { adminClient: fake };
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const M = (local: string) => `${local}:00+08:00`;

async function main() {
  const { loadOnTime } = await import("./ontime");
  const { loadSla } = await import("./sla");
  const period = { start: "2027-01-01", end: "2027-01-31" };
  const now = new Date(M("2027-02-01T00:00"));

  tables.projects = [
    { id: "P1", name: "Real site", project_id: "WRQ-P1", customer_id: "C1", kickoff_confirmed_at: "2026-12-20T00:00:00Z", external_project_id: null, is_test: false },
    { id: "P2", name: "Test site", project_id: "WRQ-P2", customer_id: "CT", kickoff_confirmed_at: "2026-12-20T00:00:00Z", external_project_id: null, is_test: true },
    { id: "P3", name: "Unconfirmed", project_id: "WRQ-P3", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false },
  ];
  tables.customers = [{ customer_id: "C1", is_test: false }, { customer_id: "CT", is_test: true }];
  const task = (o: Row): Row => ({ kind: "task", created_at: M("2027-01-05T09:00"), status: "open", parent_task_id: null, due_date: null, baseline_due_date: null, project_id: "P1", display_id: null, completed_on: null, updated_at: M("2027-01-01T00:00"), ...o });
  tables.tasks = [
    task({ id: "T1", title: "on time", baseline_due_date: "2027-01-15", due_date: "2027-01-15", display_id: "T-1" }),
    task({ id: "T2", title: "late", baseline_due_date: "2027-01-10", due_date: "2027-01-10" }),
    task({ id: "T3", title: "excused", baseline_due_date: "2027-01-10", due_date: "2027-01-20" }),
    task({ id: "TP", title: "parent", baseline_due_date: "2027-01-29", due_date: "2027-01-29" }),
    task({ id: "C1", title: "dated child", parent_task_id: "TP", baseline_due_date: "2027-01-20", due_date: "2027-01-20" }),
    task({ id: "C2", title: "undated child", parent_task_id: "TP" }),
    task({ id: "T5", title: "cancelled", status: "cancelled", baseline_due_date: "2027-01-05", due_date: "2027-01-05" }),
    task({ id: "T6", title: "open past due", baseline_due_date: "2027-01-31", due_date: "2027-01-31" }),
    task({ id: "T7", title: "next month", baseline_due_date: "2027-02-10", due_date: "2027-02-10" }),
    task({ id: "T8", title: "no date anywhere" }),
    // task 590: undated, but not flagged: created before the period, past QA (cleared status), or no created_at
    task({ id: "T8a", title: "undated, created last month", created_at: M("2026-12-20T09:00") }),
    task({ id: "T8b", title: "undated, ready for QA", status: "ready_for_qa" }),
    task({ id: "T8c", title: "undated, no created_at", created_at: null }),
    task({ id: "T9", title: "test project late", project_id: "P2", baseline_due_date: "2027-01-05", due_date: "2027-01-05" }),
    task({ id: "L1", title: "checklist item", kind: "checklist", display_id: "CL-1" }),
    // delivered before status_events existed (217 has no back-fill): no events, delivery time from completed_on, then updated_at
    task({ id: "N1", title: "done, completed_on, on time", status: "done", baseline_due_date: "2027-01-20", due_date: "2027-01-20", completed_on: M("2027-01-18T10:00") }),
    task({ id: "N2", title: "done, updated_at only, late", status: "done", baseline_due_date: "2027-01-20", due_date: "2027-01-20", updated_at: M("2027-01-25T10:00") }),
    task({ id: "N3", title: "open past due never falls back", status: "open", baseline_due_date: "2027-01-20", due_date: "2027-01-20", completed_on: M("2027-01-18T10:00") }),
    task({ id: "L2", title: "checklist done before events", kind: "checklist", status: "done", display_id: "CL-2", completed_on: M("2027-01-28T10:00") }),
    ...Array.from({ length: 2300 }, (_, i) => task({ id: `F${i}`, title: "filler", baseline_due_date: "2027-03-01", due_date: "2027-03-01" })), // > 2 pages
  ];
  tables.status_events = [
    { id: 1, entity_type: "task", entity_id: "T1", to_status: "for_client_approval", reason: null, at: M("2027-01-14T10:00") },
    { id: 2, entity_type: "task", entity_id: "T2", to_status: "done", reason: null, at: M("2027-01-12T10:00") },
    { id: 3, entity_type: "task", entity_id: "T3", to_status: "closed", reason: null, at: M("2027-01-18T10:00") },
    { id: 4, entity_type: "task", entity_id: "C1", to_status: "done", reason: null, at: M("2027-01-19T10:00") },
    { id: 5, entity_type: "task", entity_id: "L1", to_status: "done", reason: null, at: M("2027-01-30T10:00") },
    { id: 6, entity_type: "project_deliverable", entity_id: "D1", to_status: "done", reason: null, at: M("2027-01-24T10:00") },
    // inbox timelines (created Mon 2027-01-11 09:00; normal severity: response 1 day, resolution 3 days). Task 605: calendar days, so the
    // response is due by the end of Tue 2027-01-12 and the resolution by the end of Thu 2027-01-14 (Manila).
    { id: 10, entity_type: "inbox", entity_id: "K1", to_status: "closed", reason: null, at: M("2027-01-12T10:00") },
    { id: 11, entity_type: "inbox", entity_id: "K2", to_status: "closed", reason: null, at: M("2027-01-15T10:00") },
    { id: 12, entity_type: "inbox", entity_id: "K5", to_status: "closed", reason: null, at: M("2027-01-12T10:00") },
    { id: 13, entity_type: "inbox", entity_id: "K6", to_status: "on_hold", reason: "waiting_on_client", at: M("2027-01-11T10:00") },
    { id: 14, entity_type: "inbox", entity_id: "K6", to_status: "open", reason: null, at: M("2027-01-13T10:00") },
    { id: 15, entity_type: "inbox", entity_id: "K6", to_status: "closed", reason: null, at: M("2027-01-15T10:00") },
  ];
  tables.deadline_changes = [
    { id: 77, entity_type: "task", entity_id: "T3", reason: "client_delay", decision: "approve", reason_set_at: M("2027-01-05T10:00"), recorded_at: M("2027-01-05T10:00"), new_date: "2027-01-20" },
  ];
  tables.project_deliverables = [
    { id: "D1", project_id: "P1", source: "programme", name: "Deliverable one", baseline_due_date: "2027-01-25", due_date: "2027-01-25", status: "done", completed_at: null, updated_at: M("2027-01-01T00:00") },
    { id: "D4", project_id: "P1", source: "programme", name: "done before events", baseline_due_date: "2027-01-25", due_date: "2027-01-25", status: "done", completed_at: M("2027-01-20T10:00"), updated_at: M("2027-01-30T00:00") },
    { id: "D2", project_id: "P1", source: "manual", name: "manual group", baseline_due_date: "2027-01-25", due_date: "2027-01-25", status: "pending", completed_at: null, updated_at: M("2027-01-01T00:00") },
    { id: "D3", project_id: "P3", source: "programme", name: "unconfirmed programme", baseline_due_date: "2027-01-25", due_date: "2027-01-25", status: "pending", completed_at: null, updated_at: M("2027-01-01T00:00") },
  ];
  tables.project_phases = [{ id: "PH1", project_id: "P1", phase_number: 1, baseline_due_date: "2027-01-29" }];
  const inbox = (o: Row): Row => ({ subject: "t", priority: "normal", status: "closed", created_at: M("2027-01-11T09:00"), updated_at: M("2027-01-20T00:00"), first_response_at: null, resolved_at: null, deleted_at: null, customer_id: "C1", ...o });
  tables.inbox = [
    inbox({ id: "K1", ticket_id: "TKT-1", subject: "met", first_response_at: M("2027-01-11T10:00") }),
    inbox({ id: "K2", ticket_id: "TKT-2", subject: "resolution late", first_response_at: M("2027-01-11T10:00") }),
    inbox({ id: "K3", ticket_id: "TKT-3", subject: "open, no reply", status: "open" }),
    inbox({ id: "K4", ticket_id: "TKT-4", subject: "test customer", customer_id: "CT", status: "open" }),
    inbox({ id: "K5", ticket_id: "TKT-5", subject: "response late", first_response_at: M("2027-01-13T10:00") }), // 605: Wed, past Tue's end of day
    inbox({ id: "K6", ticket_id: "TKT-6", subject: "paused by client hold", first_response_at: M("2027-01-11T10:00") }),
    inbox({ id: "K7", ticket_id: "TKT-7", subject: "closed before status events", resolved_at: M("2027-01-12T10:00"), first_response_at: M("2027-01-11T10:00") }),
    inbox({ id: "K9", ticket_id: "TKT-9", subject: "hold begins after the breach", first_response_at: M("2027-01-11T10:00") }),
    inbox({ id: "K8", ticket_id: "TKT-8", subject: "hold with no reason", status: "on_hold" }),
  ];
  tables.status_events.push(
    { id: 20, entity_type: "inbox", entity_id: "K9", to_status: "on_hold", reason: "waiting_on_client", at: M("2027-01-15T08:00") }, // 605: Fri, after Thu's deadline date
    { id: 21, entity_type: "inbox", entity_id: "K9", to_status: "open", reason: null, at: M("2027-01-15T10:00") },
    { id: 22, entity_type: "inbox", entity_id: "K9", to_status: "closed", reason: null, at: M("2027-01-15T11:00") },
  );
  tables.status_events.push({ id: 16, entity_type: "inbox", entity_id: "K8", to_status: "on_hold", reason: null, at: M("2027-01-11T11:00") });
  tables.sla_policies = [
    { severity: "critical", response_value: 60, response_unit: "window_minutes", resolution_value: 240, resolution_unit: "window_minutes", window_start: "07:00:00", window_end: "19:00:00" },
    { severity: "high", response_value: 240, response_unit: "window_minutes", resolution_value: 1, resolution_unit: "business_days", window_start: "07:00:00", window_end: "19:00:00" },
    { severity: "normal", response_value: 1, response_unit: "business_days", resolution_value: 3, resolution_unit: "business_days", window_start: "07:00:00", window_end: "19:00:00" },
    { severity: "low", response_value: 1, response_unit: "business_days", resolution_value: 5, resolution_unit: "business_days", window_start: "07:00:00", window_end: "19:00:00" },
  ];
  tables.hr_holidays = [];

  // ── on-time ──
  const ot = await loadOnTime(period, now);
  if (ot.unavailable) throw new Error(`on-time unexpectedly unavailable: ${ot.reason}`);
  const byId = Object.fromEntries(ot.items.map((i) => [i.id, i]));
  eq("on-time: tasks T1 good, T2 late, T3 good (excused), C1 good, T6 late", ["T1", "T2", "T3", "C1", "T6"].map((id) => byId[id]?.outcome), ["good", "late", "good", "good", "late"]);
  eq("on-time: the excused task carries the deadline change id", byId.T3?.exception_id, 77);
  eq("on-time: R17 parent TP not an item (dated child counts)", byId.TP, undefined);
  eq("on-time: cancelled, next-month, undated, filler (1000-row loop, 2300 rows) and test-project rows are not items", ["T5", "T7", "T8", "T9", "F0", "F2299"].filter((id) => byId[id]), []);
  // Task 593: programme deliverables are off in On-time (ONTIME_COUNTS_PROGRAMME_DELIVERABLES = false): none is listed.
  eq("on-time: no programme deliverable is listed while the switch is off", [byId.D1, byId.D2, byId.D3], [undefined, undefined, undefined]);
  eq("on-time: Phase 1 checklist task judged on Phase 1's date", byId.L1?.outcome, "late");
  eq("no history: a done task uses completed_on (good) and is noted", [byId.N1?.outcome, byId.N1?.done, byId.N1?.outcome_note], ["good", "2027-01-18", "no event history"]);
  eq("no history: a done task with no completed_on falls back to updated_at (late)", [byId.N2?.outcome, byId.N2?.done, byId.N2?.outcome_note], ["late", "2027-01-25", "no event history"]);
  eq("no history: an OPEN task never uses completed_on (late, no note)", [byId.N3?.outcome, byId.N3?.done, byId.N3?.outcome_note], ["late", null, null]);
  eq("no history: a done programme deliverable is not listed (switch off)", byId.D4, undefined);
  eq("no history: a done Phase 1 checklist row uses completed_on", [byId.L2?.outcome, byId.L2?.outcome_note], ["good", "Phase 1 checklist; no event history"]);
  eq("on-time: no Desk ticket is listed (602: tickets are scored in SLA)", ["K1", "K2", "K3", "K5", "K6", "K7", "K8", "K9"].map((id) => byId[id]), [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined]);

  eq("on-time: test-customer ticket excluded", byId.K4, undefined);
  eq("on-time: good / total", [ot.good, ot.total], [5, 10]); // 8 tasks (T1 T2 T3 C1 T6 N1 N2 N3) + 0 deliverables (593: switch off) + 2 checklist; 0 tickets (602: ONTIME_COUNTS_TICKETS is off, was 9 / 18 with 8 tickets)
  const kinds = (k: string) => ot.attention.filter((a) => a.kind === k).map((a) => a.id).sort();
  eq("attention: R8 flag only for the undated open leaf (C2 has a dated parent)", kinds("r8_flag"), ["T8"]);
  eq("attention: unconfirmed programme kickoff", kinds("kickoff_unconfirmed"), ["P3"]);

  // ── SLA ──
  const sla = await loadSla(period, now);
  if (sla.unavailable) throw new Error(`sla unexpectedly unavailable: ${sla.reason}`);
  const s = Object.fromEntries(sla.items.map((i) => [i.id, i]));
  eq("SLA: K1 met", s.K1?.outcome, "met");
  eq("SLA: K2 missed (resolution late)", [s.K2?.outcome, s.K2?.outcome_note], ["missed", "resolution late"]);
  eq("SLA: K3 missed (open past deadline, no reply), counted in its deadline's month", [s.K3?.outcome, s.K3?.done], ["missed", null]);
  eq("SLA: K5 missed (first response late)", [s.K5?.outcome, s.K5?.outcome_note], ["missed", "first response late"]);
  eq("SLA: K6 met because the waiting_on_client hold paused the clock", s.K6?.outcome, "met");
  eq("SLA: K7 met with no event history, noted", [s.K7?.outcome, s.K7?.outcome_note], ["met", "no event history"]);
  eq("SLA: test customer ticket excluded", s.K4, undefined);
  eq("SLA: good / total", [sla.good, sla.total], [3, 8]);
  eq("SLA: K9 missed — a client hold that starts after the deadline cannot rescue the breach", [s.K9?.outcome, s.K9?.outcome_note], ["missed", "resolution late"]);

  eq("attention: on_hold ticket with no reason", sla.attention.map((a) => a.id), ["K8"]);

  // ── decisions: only changes that CAN be decided count as pending; reasonless ones are listed apart ──
  {
    const { loadDecisions } = await import("../decisions");
    const dc = (id: number, entity_id: string, reason: string | null, decision: string | null = null): Row =>
      ({ id, entity_type: "task", entity_id, reason, decision, reason_set_at: null, recorded_at: M("2027-01-05T10:00"), new_date: "2027-01-20" });
    const saved = tables.deadline_changes;
    tables.deadline_changes = [
      dc(101, "T1", "client_delay"), dc(102, "T2", "scope_change"), // pending: decision null + reason
      dc(103, "T6", null), dc(104, "T8", null), // awaiting a reason
      dc(105, "T9", "client_delay"), dc(106, "T9", null), // test project: counted nowhere
      dc(107, "T1", "baseline_correction"), // audit only
      dc(108, "T2", "client_delay", "approve"), // decided
    ];
    const d = await loadDecisions();
    eq("decisions: pending = decision null AND reason set (test project, audit and decided rows excluded)", d.exceptions_pending, 2);
    eq("decisions: awaiting_reason = decision null AND reason null (test project excluded)", d.exceptions_awaiting_reason, 2);
    tables.deadline_changes = [];
    const none = await loadDecisions();
    eq("decisions: none pending", [none.exceptions_pending, none.exceptions_awaiting_reason], [0, 0]);
    missing = new Set(["deadline_changes", PRE_257]);
    const gone = await loadDecisions();
    eq("decisions: missing table is null (not measured), never zero", [gone.exceptions_pending, gone.exceptions_awaiting_reason], [null, null]);
    missing = new Set([PRE_257]);

    // 579: "logged after the deadline" = the reason was set after the deadline in force (T2's baseline is 2027-01-10).
    tables.deadline_changes = [dc(120, "T2", "client_delay")];
    tables.deadline_changes[0].reason_set_at = M("2027-01-12T10:00");
    const lateOne = await loadDecisions(period, now);
    eq("decisions: a reason logged after the deadline counts as late", [lateOne.exceptions_pending, lateOne.exceptions_late], [1, 1]);
    tables.deadline_changes[0].reason_set_at = M("2027-01-09T10:00");
    const inTime = await loadDecisions(period, now);
    eq("decisions: a reason logged in time is not late", [inTime.exceptions_pending, inTime.exceptions_late], [1, 0]);
    tables.deadline_changes = saved;

    // 579: client outcomes to record, and those that left approval in the last 7 days
    const savedEvents = tables.status_events;
    tables.status_events = [
      ...savedEvents,
      { id: 900, entity_type: "task", entity_id: "T1", from_status: "for_client_approval", to_status: "closed", actor_id: null, at: M("2027-01-30T10:00") },
      { id: 901, entity_type: "task", entity_id: "T1", from_status: "for_client_approval", to_status: "open", actor_id: null, at: M("2027-01-05T10:00") },
    ];
    const out = await loadDecisions(period, now);
    eq("decisions: outcomes not recorded, and this week's", [out.outcomes_missing, out.outcomes_missing_week], [2, 1]);
    tables.status_events = savedEvents;

    // 579: the latest spot-check draw not after today, and improvements verified in the period
    tables.spot_checks = [{ month: "2027-01", due_on: "2027-01-12", drawn_at: M("2027-01-01T00:30") }];
    tables.spot_check_items = [
      { id: "i1", month: "2027-01", reviewed_at: M("2027-01-05T10:00") }, { id: "i2", month: "2027-01", reviewed_at: M("2027-01-06T10:00") }, { id: "i3", month: "2027-01", reviewed_at: null },
      { id: "i4", month: "2026-12", reviewed_at: M("2027-01-06T10:00") },
    ];
    tables.improvements = [
      { id: "m1", status: "verified", verified_at: M("2027-01-15T10:00"), is_test: false }, { id: "m2", status: "verified", verified_at: M("2026-12-15T10:00"), is_test: false },
      { id: "m3", status: "live", verified_at: null, is_test: false }, { id: "m4", status: "live", verified_at: null, is_test: true },
    ];
    const more = await loadDecisions(period, now);
    eq("decisions: spot-check reviewed of drawn, due date", more.spot_check, { month: "2027-01", reviewed: 2, total: 3, due_on: "2027-01-12" });
    eq("decisions: improvements verified in the period, live not yet verified (test rows excluded)", more.improvements, { verified: 1, live: 1 });
    const before = await loadDecisions(period, new Date(M("2026-12-20T00:00")));
    eq("decisions: no spot-check drawn yet is \"none\" (not unavailable)", before.spot_check, "none");
    missing = new Set(["spot_checks", "improvements", "status_events", PRE_257]);
    const gone2 = await loadDecisions(period, now);
    eq("decisions: missing tables are null, never zero", [gone2.spot_check, gone2.improvements, gone2.outcomes_missing, gone2.outcomes_missing_week], [null, null, null, null]);
    missing = new Set([PRE_257]);
    delete tables.spot_checks; delete tables.spot_check_items; delete tables.improvements;
    tables.deadline_changes = saved;
  }

  // ── unavailable, never "nothing due" ──
  missing = new Set(["project_deliverables", PRE_257]);
  const un = await loadOnTime(period, now);
  eq("on-time: a missing table gives unavailable, not zero", [un.unavailable, "reason" in un && un.reason.includes("project_deliverables")], [true, true]);
  missing = new Set([PRE_257]);
  const policies = tables.sla_policies; tables.sla_policies = [];
  const un2 = await loadSla(period, now);
  eq("SLA: no sla_policies rows gives unavailable", un2.unavailable, true);
  tables.sla_policies = policies;

  // ── Task 638: migration 257 applied ──
  const before = JSON.stringify(sla.items.map((i) => [i.id, i.outcome, i.outcome_note, i.done]));
  const seed = (sev: string, r: number, c: number, id: number) => ({ id, severity: sev, reply_days: r, close_days: c, effective_from: "1970-01-01T00:00:00+00:00", set_by: null, set_at: "2026-12-18T00:00:00+00:00", based_on: null });
  missing = new Set(); // the table exists now
  tables.sla_policy_versions = [seed("critical", 0, 0, 1), seed("high", 0, 1, 2), seed("normal", 1, 3, 3), seed("low", 1, 5, 4)];
  const withSeed = await loadSla(period, now);
  if (withSeed.unavailable) throw new Error(`sla unavailable with the 257 seed: ${withSeed.reason}`);
  eq("638: with the 257 seed every SLA result is the same as before 257", JSON.stringify(withSeed.items.map((i) => [i.id, i.outcome, i.outcome_note, i.done])), before);
  const out = (r: Awaited<ReturnType<typeof loadSla>>) => (r.unavailable ? "" : JSON.stringify(r.items.map((i) => [i.id, i.outcome, i.outcome_note, i.done])));
  // a change that takes effect after every ticket was created must not move any result; one that took effect before them must (new tickets use the new days)
  tables.sla_policy_versions = [...tables.sla_policy_versions, ...(["critical", "high", "normal", "low"] as const).map((sv, i) => seed(sv, 30, 40, 10 + i))];
  for (const v of tables.sla_policy_versions.slice(4)) v.effective_from = "2099-01-01T00:00:00+00:00";
  eq("638: a LATER change leaves every existing ticket's result as it was", out(await loadSla(period, now)), before);
  for (const v of tables.sla_policy_versions.slice(4)) v.effective_from = "2020-01-01T00:00:00+00:00";
  const early = out(await loadSla(period, now));
  eq("638: a change in force at creation is used (results move)", early !== before && early !== "", true);
  tables.sla_policy_versions = [];
  const throws = async () => { try { await loadSla(period, now); return false; } catch { return true; } };
  eq("638: table applied but empty throws, never the old policies and never a quiet skip", await throws(), true);
  tables.sla_policy_versions = [seed("critical", 0, 0, 1), seed("high", 0, 1, 2), seed("normal", 1, 3, 3)];
  eq("638: a severity with no version throws", await throws(), true);
  tables.sla_policy_versions = [seed("critical", 0, 0, 1), seed("high", 0, 1, 2), seed("normal", 1, 3, 3), seed("low", 1, 5, 4)];
  broken = new Set(["sla_policy_versions"]);
  eq("638: a read error on the versions throws (the measure, escalation run and spot-check draw fail visibly)", await throws(), true);
  broken = new Set();
  tables.sla_policy_versions = [];
  missing = new Set([PRE_257]);

  // ── Task 640: tickets closed inside the 21-day horizon whose updated_at is old ──
  const savedInbox = tables.inbox, savedEvents2 = tables.status_events;
  const old = (o: Row): Row => inbox({ created_at: M("2026-10-01T09:00"), updated_at: M("2026-10-02T09:00"), first_response_at: M("2026-10-01T10:00"), ...o });
  tables.inbox = [
    old({ id: "H1", ticket_id: "TKT-H1", subject: "closed in the period, only resolved_at is recent (no event row, so only the resolved_at filter can find it)", resolved_at: M("2027-01-05T10:00") }),
    old({ id: "H2", ticket_id: "TKT-H2", subject: "closed in the period, only status_events says so", resolved_at: null }),
    old({ id: "H3", ticket_id: "TKT-H3", subject: "closed long before the horizon", resolved_at: M("2026-11-20T10:00") }),
    old({ id: "H4", ticket_id: "TKT-H4", subject: "deleted ticket closed in the period", resolved_at: M("2027-01-05T10:00"), deleted_at: M("2027-01-06T00:00") }),
  ];
  tables.status_events = [
    { id: 91, entity_type: "inbox", entity_id: "H2", to_status: "closed", reason: null, at: M("2027-01-06T10:00") },
    { id: 92, entity_type: "inbox", entity_id: "H3", to_status: "closed", reason: null, at: M("2026-11-20T10:00") },
    { id: 93, entity_type: "inbox", entity_id: "H4", to_status: "closed", reason: null, at: M("2027-01-05T10:00") },
  ];
  const hs = await loadSla(period, now);
  if (hs.unavailable) throw new Error("sla unavailable");
  eq("640: a ticket closed in the period is counted although its updated_at is old (resolved_at in the horizon)", hs.items.some((i) => i.id === "H1"), true);
  eq("640: a close recorded only in status_events is found by its own read", hs.items.some((i) => i.id === "H2"), true);
  eq("640: a ticket closed before the horizon, or deleted, stays out", [hs.items.some((i) => i.id === "H3"), hs.items.some((i) => i.id === "H4")], [false, false]);
  tables.inbox = savedInbox; tables.status_events = savedEvents2;

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("loaders: all checks passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
