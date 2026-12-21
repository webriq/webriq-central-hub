// Task 649 PR2 — Desk reminder: the same recipient roles as Escalation, per-person lists. Run: node_modules/.bin/tsx _docs/task/649-due-today.check.ts
// No database, no email, made-up data only (the in-memory stand-in of 641-fake-db.ts and stubs for the bell, the email and the email mode).
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fake, tables, errors, reset, type Row } from "./641-fake-db";
import { filterDeskRecipients, groupDue, parseSettingsRow, recipientLists, validatePatch, type DueItem, type StaffRow } from "../../src/lib/desk/due-today";
import { DESK_RECIPIENT_ROLES, type DeskDirectory } from "../../src/lib/desk/recipients";
import { pickVersion, type SlaVersion } from "../../src/lib/scorecard/sla-versions";
import { ticketFacts, type SlaRulesFor, type TicketSlaRow } from "../../src/lib/scorecard/ticket-sla";
import type { SlaSeverity } from "../../src/lib/scorecard/severity";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };
const W = path.resolve(__dirname, "../..");
const notes: { id: string; payload: { type: string; title: string; body: string; url?: string } }[] = [];
const emails: { to: string; total: number }[] = [];
const inactive = new Set<string>();
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
stub("src/lib/supabase/admin.ts", { adminClient: fake });
stub("src/lib/notifications/index.ts", { createNotification: async (id: string, payload: (typeof notes)[number]["payload"]) => { notes.push({ id, payload }); } });
stub("src/lib/email/desk-due-today-email.ts", { sendDueTodayEmail: async (to: string, g: { total: number }) => { emails.push({ to, total: g.total }); } });
stub("src/lib/supabase/server.ts", { createClient: async () => { throw new Error("no cookie session on the cron path"); } });
stub("src/lib/escalation/email-delivery.ts", { loadEmailDelivery: async () => ({ mode: "live", redirect: null }), loadFullNames: async () => new Map<string, string | null>() });

let vid = 1;
const ver = (severity: SlaSeverity, reply: number, close: number): SlaVersion => ({ id: vid++, severity, reply_days: reply, close_days: close, effective_from: "2026-01-01T00:00:00Z", set_by: null, set_at: "2026-01-01T00:00:00Z", based_on: null });
const VERSIONS = [ver("critical", 0, 0), ver("high", 0, 1), ver("normal", 1, 3), ver("low", 1, 5)];
const forTicket: SlaRulesFor = (sev, at) => { const v = pickVersion(VERSIONS, sev, at)!; return { response: { value: v.reply_days, unit: "business_days" }, resolution: { value: v.close_days, unit: "business_days" }, window: { startMinute: 420, endMinute: 1140 } }; };
const FRI = "2026-12-18T00:05:00Z";
const row = (id: string, o: Partial<TicketSlaRow> = {}): TicketSlaRow => ({ id, ticket_id: `TKT-${id}`, subject: `Made-up subject ${id}`, priority: "normal", status: "open", created_at: "2026-12-17T02:00:00Z", updated_at: "2026-12-17T02:00:00Z", first_response_at: null, resolved_at: null, ...o });
const item = (id: string, customerId: string | null, assignees?: string[]): DueItem => ({
  facts: ticketFacts({ row: row(id), events: [], forTicket, holidays: new Set(), nowIso: FRI, lastReply: null, override: null }), customerName: customerId ? `Co ${customerId}` : null, customerId, assignees,
});
/** A frozen copy of the pre-649 pickRecipients (admins / all_pm by role, plus named people), kept here as the reference the new path must match. */
function oldPickRecipients(s: { recipientRoles: readonly string[]; recipientProfileIds: readonly string[] }, staff: readonly StaffRow[], inactive: ReadonlySet<string>, canView: (role: string) => boolean) {
  const named = new Set(s.recipientProfileIds);
  const chosen = staff.filter((p) => {
    if (!p.role || p.role === "client") return false;
    if (named.has(p.id)) return true;
    if (s.recipientRoles.includes("admins") && (p.role === "admin" || p.role === "super_admin")) return true;
    return s.recipientRoles.includes("all_pm") && p.role === "pm";
  });
  const active = chosen.filter((p) => !inactive.has(p.id));
  const ok = active.filter((p) => canView(p.role!));
  return { ids: [...new Set(ok.map((p) => p.id))], skippedNoAccess: active.length - ok.length };
}
const idsOf = (l: DueItem[] | undefined) => (l ?? []).map((i) => i.facts.id).join("");

const dir: DeskDirectory = {
  pmIds: ["pmA", "pmB", "pmC"], adminIds: ["adm1"], developerIds: ["dev1", "dev2"],
  projectPmIds: new Map(), projectOwnerIds: new Map(),
  customerPmIds: new Map([["C1", ["pmA"]], ["C2", ["pmB"]]]),
  customerOwnerIds: new Map([["C1", ["own1"]], ["C3", ["own3"]]]),
};
const FB = { mode: "all_pm", profileIds: [] } as const;
const set = (roles: string[], named: string[] = []) => ({ recipientRoles: roles as never, recipientProfileIds: named });

async function main() {
  // ── pure: who gets which tickets ──
  const items = [item("a", "C1", ["dev1"]), item("b", "C2", ["dev2"]), item("c", "C3", []), item("d", null, ["dev1"])];
  await ok("assignees: each person gets only the tickets whose thread they wrote on", () => {
    const m = recipientLists(items, set(["assignees"]), dir, FB);
    assert.equal(idsOf(m.get("dev1")), "ad"); assert.equal(idsOf(m.get("dev2")), "b"); assert.equal(m.size, 2);
  });
  await ok("assigned PMs: the customer's PMs get their customers' tickets; a customer with no PM follows the fallback; no customer never does", () => {
    const m = recipientLists(items, set(["assigned_pm"]), dir, FB);
    assert.equal(idsOf(m.get("pmA")), "ac", "pmA: C1 (a) plus C3's fallback (c)");
    assert.equal(idsOf(m.get("pmB")), "bc"); assert.equal(idsOf(m.get("pmC")), "c");
    assert.equal([...m.values()].some((l) => l.some((i) => i.facts.id === "d")), false, "the ticket with no customer reaches nobody");
    const none = recipientLists(items, set(["assigned_pm"]), dir, { mode: "none", profileIds: [] });
    assert.equal(idsOf(none.get("pmA")), "a"); assert.equal(idsOf(none.get("pmB")), "b"); assert.equal(none.has("pmC"), false);
    const named = recipientLists(items, set(["assigned_pm"]), dir, { mode: "named", profileIds: ["fb1"] });
    assert.equal(idsOf(named.get("fb1")), "c");
  });
  await ok("project owner PM: owners of the customer's projects get that customer's tickets", () => {
    const m = recipientLists(items, set(["project_owner_pm"]), dir, FB);
    assert.equal(idsOf(m.get("own1")), "a"); assert.equal(idsOf(m.get("own3")), "c"); assert.equal(m.size, 2);
  });
  await ok("group roles and named people get the full list, in the input order", () => {
    const m = recipientLists(items, set(["all_pm", "all_developers", "admins"], ["nm1"]), dir, FB);
    for (const id of ["pmA", "pmB", "pmC", "dev1", "dev2", "adm1", "nm1"]) assert.equal(idsOf(m.get(id)), "abcd", id);
    assert.equal(m.size, 7);
  });
  await ok("a person reached both ways gets the full list, not a partial one", () => {
    const m = recipientLists(items, set(["assignees", "all_developers"]), dir, FB);
    assert.equal(idsOf(m.get("dev1")), "abcd"); assert.equal(idsOf(m.get("dev2")), "abcd");
    const named = recipientLists(items, set(["assignees"], ["dev2"]), dir, FB);
    assert.equal(idsOf(named.get("dev2")), "abcd"); assert.equal(idsOf(named.get("dev1")), "ad");
  });
  await ok("per-person lists: the counts and the groups are rebuilt from the person's own tickets", () => {
    const m = recipientLists(items, set(["assignees"]), dir, FB);
    assert.equal(groupDue(m.get("dev1")!, FRI).total, 2); assert.equal(groupDue(m.get("dev2")!, FRI).total, 1);
  });
  await ok("nobody picked → nobody; a legacy-free role list of unknown values → nobody", () => {
    assert.equal(recipientLists(items, set([]), dir, FB).size, 0);
    assert.equal(recipientLists(items, set(["everyone"]), dir, FB).size, 0);
  });

  // ── {all_pm} (and admins / named) is exactly what it sent before 649 ──
  await ok("default {all_pm}: the same recipients, the same full list, the same skipped count as the pre-649 rule (a frozen copy of pickRecipients) on the same items", () => {
    const staff = [{ id: "pmA", role: "pm" }, { id: "pmB", role: "pm" }, { id: "pmC", role: "pm" }, { id: "gone", role: "pm" }, { id: "hr", role: "pm" }, { id: "adm1", role: "admin" }, { id: "dev1", role: "developer" }, { id: "cli", role: "client" }];
    const d: DeskDirectory = { ...dir, pmIds: ["pmA", "pmB", "pmC", "gone", "hr"] };
    const can = (r: string) => r !== "developer";
    const gone = new Set(["gone"]);
    for (const s of [set(["all_pm"]), set(["admins", "all_pm"], ["dev1", "cli"]), set(["admins"]), set([], ["pmA"])]) {
      const old = oldPickRecipients(s, staff, gone, can);
      const lists = recipientLists(items, s, d, FB);
      const now = filterDeskRecipients(lists.keys(), staff, gone, can);
      assert.deepEqual(now.ids.sort(), old.ids.sort(), JSON.stringify(s));
      assert.equal(now.skippedNoAccess, old.skippedNoAccess, JSON.stringify(s));
      for (const id of now.ids) assert.equal(idsOf(lists.get(id)), "abcd", `${id} gets the full list`);
    }
  });
  await ok("filterDeskRecipients: never clients or people with no role, drops inactive and no-access, counts only the no-access ones", () => {
    const staff = [{ id: "a", role: "pm" }, { id: "b", role: "client" }, { id: "c", role: null }, { id: "d", role: "pm" }, { id: "e", role: "hr" }];
    const r = filterDeskRecipients(["a", "b", "c", "d", "e", "zz"], staff, new Set(["d"]), (role) => role === "pm");
    assert.deepEqual(r, { ids: ["a"], skippedNoAccess: 1 });
  });

  // ── settings parse and PATCH ──
  await ok("settings: the six roles parse; unknown dropped; a saved {all_pm} stays {all_pm}", () => {
    assert.deepEqual(parseSettingsRow({ enabled: true, recipient_roles: ["all_pm"] }).recipientRoles, ["all_pm"]);
    assert.deepEqual(parseSettingsRow({ recipient_roles: ["assignees", "bogus", "admins", "assignees"] }).recipientRoles, ["assignees", "admins"]);
    const v = validatePatch({ recipient_roles: [...DESK_RECIPIENT_ROLES] });
    assert.ok(v.ok && (v.set.recipient_roles as string[]).length === 6);
    assert.equal(validatePatch({ recipient_roles: ["everyone"] }).ok, false);
  });

  // ── the run, end to end against the stand-in ──
  const dataMod = await import("../../src/lib/desk/due-today-data");
  let override: (() => Promise<DueItem[]>) | null = null;
  stub("src/lib/desk/due-today-data.ts", { loadOpenDueItems: () => (override ? override() : dataMod.loadOpenDueItems(new Date(FRI))) });
  const { runDueToday } = await import("../../src/app/api/cron/desk-due-today/run");
  const P = (c: string) => `00000000-0000-4000-8000-0000000000${c}`;
  const PMA = P("a1"), PMB = P("a2"), DEV1 = P("b1"), DEV2 = P("b2"), ADM = P("c1"), CLI = P("d1"), OFF = P("e1"), HR = P("f1");
  const setup = (roles: string[], named: string[] = []) => {
    reset(); notes.length = 0; emails.length = 0; inactive.clear();
    tables.desk_due_today_settings = [{ id: true, enabled: true, recipient_roles: roles, recipient_profile_ids: named, last_run_at: null }];
    tables.profiles = [{ id: PMA, role: "pm" }, { id: PMB, role: "pm" }, { id: DEV1, role: "developer" }, { id: DEV2, role: "developer" }, { id: ADM, role: "admin" }, { id: CLI, role: "client" }, { id: OFF, role: "pm" }, { id: HR, role: "hr" }];
    tables.hub_users = (tables.profiles as Row[]).map((p) => ({ id: p.id, email: `${String(p.id).slice(-2)}@example.test`, status: p.id === OFF ? "inactive" : "active" }));
    tables.role_permissions = [{ role: "developer", action: "desk.view_inbox", scope: "all", params: null }];
    tables.escalation_settings = [{ id: true, ticket_pm_fallback: "all_pm", ticket_pm_fallback_profile_ids: [] }];
    tables.projects = [{ id: "P1", project_id: "WRQ-1", name: "p1", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false }, { id: "P2", project_id: "WRQ-2", name: "p2", customer_id: "C2", kickoff_confirmed_at: null, external_project_id: null, is_test: false }];
    tables.project_members = [{ id: 1, project_id: "P1", user_id: PMA, is_owner: false }, { id: 2, project_id: "P2", user_id: PMB, is_owner: false }, { id: 3, project_id: "P1", user_id: DEV1, is_owner: true }];
    tables.inbox_messages = [{ id: 1, inbox_id: "a", author_type: "staff", author_id: DEV1, deleted_at: null }, { id: 2, inbox_id: "b", author_type: "staff", author_id: DEV2, deleted_at: null }, { id: 3, inbox_id: "b", author_type: "customer", author_id: CLI, deleted_at: null }];
    override = async () => [item("a", "C1"), item("b", "C2"), item("d", null)];
  };
  const NOW = new Date(FRI);
  const bodies = () => new Map(notes.map((x) => [x.id, x.payload.url]));

  await ok("run {all_pm}: every active PM with access gets the one full list (same as before 649); inactive, clients and non-PMs get nothing", async () => {
    setup(["all_pm"]);
    const r = await runDueToday(NOW);
    assert.equal(r.sent, true); assert.equal(r.tickets, 3);
    assert.deepEqual(notes.map((x) => x.id).sort(), [PMA, PMB].sort());
    assert.equal(new Set(notes.map((x) => x.payload.body)).size, 1);
    assert.ok(emails.length === 2 && emails.every((e) => e.total === 3));
  });
  await ok("run assignees: each staff author gets only their own tickets, nobody else", async () => {
    setup(["assignees"]);
    const r = await runDueToday(NOW);
    assert.equal(r.sent, true); assert.deepEqual(notes.map((x) => x.id).sort(), [DEV1, DEV2].sort());
    assert.equal(bodies().get(DEV1), "/desk/inbox/a"); assert.equal(bodies().get(DEV2), "/desk/inbox/b");
    assert.ok(emails.length === 2 && emails.every((e) => e.total === 1));
  });
  await ok("run assigned PMs: the customer's PMs get their customers' tickets; the fallback is not used for the ticket with no customer", async () => {
    setup(["assigned_pm"]);
    await runDueToday(NOW);
    assert.equal(bodies().get(PMA), "/desk/inbox/a"); assert.equal(bodies().get(PMB), "/desk/inbox/b");
    assert.equal(notes.length, 2, "ticket d has no customer: nobody, and no all-PM fallback");
    setup(["assigned_pm"]); tables.project_members = [{ id: 1, project_id: "P1", user_id: PMA, is_owner: false }]; // C2 now has no PM → all PMs (the setting's default)
    await runDueToday(NOW);
    assert.equal(notes.length, 2, "PMA gets a and b (b by the fallback), PMB gets b; the inactive PM is skipped");
    assert.equal(emails.find((e) => e.to.startsWith("a1"))?.total, 2);
  });
  await ok("run project owner PM: owners of the customer's projects", async () => {
    setup(["project_owner_pm"]);
    await runDueToday(NOW);
    assert.deepEqual(notes.map((x) => x.id), [DEV1]); assert.equal(bodies().get(DEV1), "/desk/inbox/a");
  });
  await ok("run: group roles and named people get the full list; a named client, inactive or no-access person gets nothing and the no-access one is counted", async () => {
    setup(["all_developers", "admins"], [HR, CLI, OFF, PMA]);
    const r = await runDueToday(NOW);
    assert.deepEqual(notes.map((x) => x.id).sort(), [ADM, DEV1, DEV2, PMA].sort());
    assert.ok(emails.every((e) => e.total === 3)); assert.equal(r.skippedNoAccess, 1, "hr has no Desk Inbox access");
  });
  await ok("run: someone whose own list is empty gets nothing; if nobody's list has content the day is used and 'no recipients' is reported", async () => {
    setup(["assignees"]); tables.inbox_messages = [];
    const r = await runDueToday(NOW);
    assert.equal(r.sent, false); assert.equal(r.reason, "no recipients"); assert.equal(notes.length, 0);
    assert.equal(typeof (tables.desk_due_today_settings[0] as Row).last_run_at, "string");
  });
  await ok("run: a failed directory / thread read fails closed: nothing sent, the claim is put back", async () => {
    setup(["assignees"]); errors.inbox_messages = { code: "XX000", message: "down" };
    const r = await runDueToday(NOW);
    assert.deepEqual([r.ok, r.sent, r.reason], [false, false, "load failed"]);
    assert.equal(notes.length + emails.length, 0); assert.equal((tables.desk_due_today_settings[0] as Row).last_run_at, null);
    setup(["assigned_pm"]); errors.project_members = { code: "XX000", message: "down" };
    assert.equal((await runDueToday(NOW)).reason, "load failed"); assert.equal(notes.length, 0);
    setup(["assigned_pm"]); errors.projects = { code: "XX000", message: "down" };
    const p = await runDueToday(NOW);
    assert.deepEqual([p.ok, p.sent, p.reason], [false, false, "load failed"], "a failing customer-projects read must not widen Assigned PMs to the fallback");
    assert.equal(notes.length + emails.length, 0); assert.equal((tables.desk_due_today_settings[0] as Row).last_run_at, null);
  });
  await ok("run: only the reads a role needs happen (All PMs does not read thread authors or customer projects)", async () => {
    setup(["all_pm"]); const { log } = await import("./641-fake-db");
    await runDueToday(NOW);
    assert.equal(log.includes("select inbox_messages"), false); assert.equal(log.includes("select project_members"), false);
  });

  // ── source rules outside the pure code ──
  await ok("source: the route turns a CHECK violation into a 409 'Needs migration 263'; test customers stay excluded by the loader; the UI shows the six chips", () => {
    const route = readFileSync("src/app/api/v2/settings/desk-due-today/route.ts", "utf8");
    assert.ok(/CHECK_VIOLATION && "recipient_roles" in v\.set\) return NextResponse\.json\(\{ error: NEEDS_263 \}, \{ status: 409 \}\)/.test(route) && route.includes("Needs migration 263"));
    const data = readFileSync("src/lib/desk/due-today-data.ts", "utf8");
    assert.ok(data.includes("testCustomers.has(r.customer_id)") && data.includes("customerId: row.customer_id"));
    const ui = readFileSync("src/app/(hub)/settings/_desk-due-today.tsx", "utf8");
    assert.ok(ui.includes("DESK_RECIPIENT_ROLES.map((k) => ({ value: k, label: DESK_ROLE_LABEL[k] }))") && ui.includes("ROLE_HELP"));
    const run = readFileSync("src/app/api/cron/desk-due-today/run.ts", "utf8");
    assert.ok(run.includes("filterDeskRecipients") && !run.includes("pickRecipients"), "the reminder uses the new filter");
    assert.ok(readFileSync("src/app/api/cron/desk-triage-digest/run.ts", "utf8").includes("filterDeskRecipients") && !readFileSync("src/lib/desk/due-today.ts", "utf8").includes("export function pickRecipients"), "since PR3 both runs use filterDeskRecipients and pickRecipients is gone");
  });
  console.log(`649 due-today check: ${n} ok`);
}
main().catch((e) => { console.error(e); process.exit(1); });
