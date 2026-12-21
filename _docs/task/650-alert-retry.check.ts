// Task 650 — the mood alert retry pass. Run: node_modules/.bin/tsx _docs/task/650-alert-retry.check.ts
// No database, AI or email: the in-memory stand-in of 641-fake-db.ts, stubs for the bell/email, made-up data only.
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fake, tables, errors, reset, type Row } from "./641-fake-db";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };
const W = path.resolve(__dirname, "../..");
const notes: { id: string; type: string }[] = [];
const mails: string[] = [];
let failBell = false;
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
stub("src/lib/supabase/admin.ts", { adminClient: fake });
stub("src/lib/notifications/index.ts", { createNotification: async (id: string, p: { type: string }) => { if (failBell) throw new Error("bell down"); notes.push({ id, type: p.type }); } });
stub("src/lib/email/mood-alert-email.ts", { sendMoodAlertEmail: async (to: string) => { mails.push(to); } });
stub("src/lib/escalation/email-delivery.ts", { loadEmailDelivery: async () => ({ mode: "live", redirect: null }), loadFullNames: async () => new Map<string, string | null>() });
stub("src/lib/ai/model-config.ts", { getModelConfig: async () => null });
stub("src/lib/ai/providers.ts", { getLanguageModel: () => null });
stub("src/lib/ai/logger.ts", { logLLMInvocation: async () => undefined });

const P = (c: string) => `00000000-0000-4000-8000-0000000000${c}`;
const PMA = P("a1"), PMOFF = P("a3"), CLI = P("d1");
const NOW = new Date("2026-12-21T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const trow = (id: string, o: Row = {}): Row => ({ inbox_id: id, ticket: "TICKET", reason: null, severity: "HIGH", mood: "IRATE", mood_current: "IRATE", evidence: { ticket: "q", severity: "q", mood: "Secret quote", ok: { ticket: true, severity: true, mood: true } }, confidence: 90, model: "m", mode: "live", would_alert: true, alerted_at: null, classified_at: ago(1), ...o });
const irow = (id: string, num: number, o: Row = {}): Row => ({ id, ticket_number: num, subject: `Secret subject ${num}`, customer_id: "C1", deleted_at: null, not_a_ticket_kind: null, ...o });
const setup = (settings: Row = {}) => {
  reset(); notes.length = 0; mails.length = 0; failBell = false;
  tables.desk_triage_settings = [{ id: true, mode: "live", nonticket_threshold: 80, ai_priority: true, mood_alerts: true, alert_recipient_roles: null, alert_recipient_profile_ids: [], ...settings }];
  tables.customers = [{ customer_id: "C1", is_test: false }, { customer_id: "CT", is_test: true }];
  tables.profiles = [{ id: PMA, role: "pm" }, { id: PMOFF, role: "pm" }, { id: CLI, role: "client" }, { id: P("e1"), role: "pm", is_test_user: true }];
  tables.hub_users = (tables.profiles as Row[]).map((p) => ({ id: p.id, email: `${String(p.id).slice(-2)}@example.test`, status: p.id === PMOFF ? "inactive" : "active" }));
  tables.role_permissions = [];
  tables.escalation_settings = [{ id: true, ticket_pm_fallback: "all_pm", ticket_pm_fallback_profile_ids: [] }];
  tables.projects = [{ id: "P1", project_id: "WRQ-1", name: "p1", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false }];
  tables.project_members = [{ id: 1, project_id: "P1", user_id: PMA, is_owner: false }];
  tables.inbox_messages = [];
  tables.inbox_triage = []; tables.inbox = [];
};
const add = (id: string, num: number, t: Row = {}, i: Row = {}) => { tables.inbox_triage.push(trow(id, t)); tables.inbox.push(irow(id, num, i)); };
const alerted = (id: string) => (tables.inbox_triage.find((r) => r.inbox_id === id) as Row).alerted_at;

async function main() {
  const { retryMoodAlerts, rebuildThreadTriage, RETRY_LIMIT, RETRY_MAX_AGE_MS, RETRY_BUDGET_MS } = await import("../../src/lib/desk/alert-retry");
  const { moodNeedsAlert, routeTriage } = await import("../../src/lib/desk/triage");
  const sw = { threshold: 80, aiPriority: true, moodAlerts: true };
  const inbox = irow("x", 1) as never;

  await ok("constants: 6 h, 10 per run, ~20 s budget", () => { assert.equal(RETRY_MAX_AGE_MS, 6 * 3600_000); assert.equal(RETRY_LIMIT, 10); assert.equal(RETRY_BUDGET_MS, 20_000); });
  await ok("rebuild: the rule is routeTriage/moodNeedsAlert on every combination; a corrected mood (mood_current) is what it sees", () => {
    for (const mood of ["SATISFIED", "NEUTRAL", "FRUSTRATED", "IRATE"]) for (const severity of ["CRITICAL", "HIGH", "NORMAL", "LOW"]) for (const cur of [null, "NEUTRAL", "IRATE", "FRUSTRATED"]) {
      const r = trow("x", { mood, severity, mood_current: cur }) as never;
      const got = rebuildThreadTriage(r, inbox, sw) !== null;
      const eff = (cur ?? mood) as "IRATE";
      assert.equal(got, moodNeedsAlert({ ticket: "TICKET", mood: eff, severity: severity as "HIGH" }), `${mood}/${severity}/${cur}`);
      const b = rebuildThreadTriage(r, inbox, sw);
      if (b) assert.deepEqual(b.t.route, routeTriage(b.t.triage, "live", 80, sw));
    }
    assert.equal(rebuildThreadTriage(trow("x") as never, inbox, { ...sw, moodAlerts: false }), null, "switch off");
    assert.equal(rebuildThreadTriage(trow("x", { ticket: "NON_TICKET", reason: "spam", severity: null }) as never, inbox, sw), null);
    assert.equal(rebuildThreadTriage(trow("x") as never, irow("x", 1, { deleted_at: "2026-12-21T00:00:00Z" }) as never, sw), null, "deleted");
    assert.equal(rebuildThreadTriage(trow("x") as never, irow("x", 1, { not_a_ticket_kind: "spam" }) as never, sw), null, "tagged");
    const b = rebuildThreadTriage(trow("x") as never, irow("x", 7, { customer_id: "C9" }) as never, sw)!;
    assert.deepEqual([b.t.mode, b.t.customerId, b.ticket.ticketNumber, b.t.triage!.evidence.mood], ["live", "C9", 7, "Secret quote"]);
  });

  await ok("a row whose alert failed is alerted by the next run, exactly once; a third run sends nothing", async () => {
    setup(); add("a", 1); errors.hub_users = { code: "XX000", message: "down" };
    const logged: string[] = []; const orig = console.log; const origE = console.error; console.log = (...a) => logged.push(a.join(" ")); console.error = (...a) => logged.push(a.join(" "));
    try { assert.equal(await retryMoodAlerts(NOW), 1); } finally { console.log = orig; console.error = origE; }
    assert.equal(notes.length, 0); assert.equal(alerted("a"), null, "failed lookup: claim released, row stays for the next run");
    assert.ok(!logged.some((l) => l.includes("Secret")), "no subject or quote in the logs");
    delete errors.hub_users;
    assert.equal(await retryMoodAlerts(NOW), 1); assert.deepEqual(notes.map((x) => x.id), [PMA]); assert.notEqual(alerted("a"), null);
    assert.equal(await retryMoodAlerts(NOW), 0); assert.equal(notes.length, 1);
  });
  await ok("never alerted: already alerted, older than 6 h, not live, no would_alert, calm, non-ticket, deleted, tagged, mood corrected calm", async () => {
    setup();
    add("done", 1, { alerted_at: ago(0.5) }); add("old", 2, { classified_at: ago(7) }); add("dry", 3, { mode: "dry_run" }); add("nowa", 4, { would_alert: false });
    add("calm", 5, { mood: "NEUTRAL", mood_current: "NEUTRAL", would_alert: true }); add("nt", 6, { ticket: "NON_TICKET", reason: "spam", severity: null });
    add("del", 7, {}, { deleted_at: ago(1) }); add("tag", 8, {}, { not_a_ticket_kind: "spam" }); add("fixed", 9, { mood_current: "NEUTRAL" });
    assert.equal(await retryMoodAlerts(NOW), 0); assert.equal(notes.length, 0);
    for (const id of ["old", "dry", "nowa", "calm", "nt", "del", "tag", "fixed"]) assert.equal(alerted(id), null, id);
  });
  await ok("settings: not live, mood switch off, or settings unreadable → nothing is read or sent", async () => {
    for (const s of [{ mode: "dry_run" }, { mode: "off" }, { mood_alerts: false }]) { setup(s); add("a", 1); assert.equal(await retryMoodAlerts(NOW), 0); assert.equal(notes.length, 0); }
    setup(); add("a", 1); errors.desk_triage_settings = { code: "XX000", message: "down" }; assert.equal(await retryMoodAlerts(NOW), 0);
  });
  await ok("a failed candidate or inbox read ends the run quietly and leaves the rows", async () => {
    for (const t of ["inbox_triage", "inbox"]) { setup(); add("a", 1); errors[t] = { code: "XX000", message: "down" }; assert.equal(await retryMoodAlerts(NOW), 0); assert.equal(notes.length, 0); assert.equal(alerted("a"), null); }
  });
  await ok("a delivery failure never causes a second alert (the claim stays)", async () => {
    setup(); add("a", 1); failBell = true; assert.equal(await retryMoodAlerts(NOW), 1); failBell = false;
    assert.notEqual(alerted("a"), null); assert.equal(await retryMoodAlerts(NOW), 0); assert.equal(notes.length, 0);
  });
  await ok("at most 10 per run, oldest first; the rest go on the next run; deleted rows do not starve the others", async () => {
    setup(); for (let i = 0; i < 4; i++) add(`d${i}`, 100 + i, {}, { deleted_at: ago(1) });
    for (let i = 0; i < 13; i++) add(`r${String(i).padStart(2, "0")}`, i + 1, { classified_at: ago(5 - i * 0.1) });
    assert.equal(await retryMoodAlerts(NOW), 10);
    for (let i = 0; i < 13; i++) assert.equal(alerted(`r${String(i).padStart(2, "0")}`) !== null, i < 10, `r${i}`);
    assert.equal(await retryMoodAlerts(NOW), 3);
  });
  await ok("test customer: Test Users only, in-app, no email; a failed customer lookup leaves the row", async () => {
    setup({ alert_recipient_roles: ["all_pm"], alert_recipient_profile_ids: [] }); add("t", 1, {}, { customer_id: "CT" });
    assert.equal(await retryMoodAlerts(NOW), 1); assert.deepEqual(notes.map((x) => x.id), [P("e1")]); assert.equal(mails.length, 0);
    setup(); add("t", 1, {}, { customer_id: "CT" }); errors.customers = { code: "XX000", message: "down" };
    await retryMoodAlerts(NOW); assert.equal(alerted("t"), null); assert.equal(notes.length, 0);
  });
  await ok("source: the retry reuses routeTriage and alertMood (no copy of the rule), runs first in the poll in its own try/catch, and orders oldest first", () => {
    const src = readFileSync("src/lib/desk/alert-retry.ts", "utf8");
    assert.ok(src.includes("routeTriage(") && src.includes("await alertMood(") && !src.includes("IRATE") && !src.includes("FRUSTRATED") && !src.includes("moodNeedsAlert"));
    assert.ok(src.includes("ascending: true") && !/console\.(log|error)\([^)]*(subject|evidence|quote)/.test(src));
    const poll = readFileSync("src/app/api/cron/email-poll/route.ts", "utf8");
    const i = poll.indexOf("await retryMoodAlerts()");
    assert.ok(i > 0 && i < poll.indexOf("listNewMessages({") && /try \{\s*await retryMoodAlerts\(\);\s*\} catch/.test(poll) && poll.includes("move this call with it"));
  });
  console.log(`650 alert retry check: ${n} ok`);
}
main().catch((e) => { console.error(e); process.exit(1); });
