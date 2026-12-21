// Task 649 PR3 — the AI triage digest (per person) and the Mood alerts picker. Run: node_modules/.bin/tsx _docs/task/649-alerts-digest.check.ts
// No database, no AI, no email, made-up data only (the in-memory stand-in of 641-fake-db.ts and stubs for the bell, the email, the email mode and the model).
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fake, tables, errors, reset, type Row } from "./641-fake-db";
import { digestLists, parseDigestRow, validateDigestPatch, DEFAULT_DIGEST_RECIPIENTS } from "../../src/lib/desk/digest-recipients";
import { ALERT_COLS, DEFAULT_ALERT_RECIPIENTS, alertAudience, isAlertColumnMissing, parseAlertRow, validateAlertPatch } from "../../src/lib/desk/alert-recipients";
import { buildDigest, type DigestItem } from "../../src/lib/desk/triage-digest";
import type { DeskDirectory } from "../../src/lib/desk/recipients";

let n = 0;
let failBell = false;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };
const W = path.resolve(__dirname, "../..");
const notes: { id: string; payload: { type: string; title: string; url?: string }; opts?: { push?: boolean } }[] = [];
const mails: { to: string }[] = [];
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
let releaseFails = false;
const failing = (): unknown => { const p: unknown = new Proxy(() => p, { get: (_t, k) => (k === "then" ? (res: (v: unknown) => unknown) => res({ data: null, error: { code: "XX000", message: "release down" } }) : () => p), apply: () => p }); return p; };
stub("src/lib/supabase/admin.ts", { adminClient: { from: (t: string) => {
  const b = fake.from(t) as Record<string, unknown>;
  if (t !== "inbox_triage" || !releaseFails) return b;
  return new Proxy(b, { get: (target, k) => (k === "update" ? (v: Row) => (v.alerted_at === null ? failing() : (target.update as (x: Row) => unknown)(v)) : target[k as string]) });
} } });
stub("src/lib/notifications/index.ts", { createNotification: async (id: string, payload: (typeof notes)[number]["payload"], opts?: { push?: boolean }) => { if (failBell) throw new Error("bell down"); notes.push({ id, payload, opts }); } });
stub("src/lib/email/mood-alert-email.ts", { sendMoodAlertEmail: async (to: string) => { mails.push({ to }); } });
stub("src/lib/escalation/email-delivery.ts", { loadEmailDelivery: async () => ({ mode: "live", redirect: null }), loadFullNames: async () => new Map<string, string | null>() });
stub("src/lib/ai/model-config.ts", { getModelConfig: async () => null });
stub("src/lib/ai/providers.ts", { getLanguageModel: () => null });
stub("src/lib/ai/logger.ts", { logLLMInvocation: async () => undefined });
stub("src/lib/supabase/server.ts", { createClient: async () => { throw new Error("no cookie session on a cron path"); } });

const item = (id: string, o: Partial<DigestItem> = {}): DigestItem => ({
  inboxId: id, ticketNumber: 1, subject: `s${id}`, senderDomain: "x.test", isTest: false, ticket: "TICKET", reason: null, severity: "HIGH", mood: "NEUTRAL", moodCurrent: null, confidence: 90,
  mode: "live", applied: true, classifiedAt: "2026-12-18T01:00:00Z", alertedAt: null, moodOverrideAt: null, kind: null, kindSource: null, kindAt: null, customerId: "C1", assignees: [], ...o,
});
const dir: DeskDirectory = {
  pmIds: ["pmA", "pmB", "pmC"], adminIds: ["adm1"], developerIds: ["dev1", "dev2"], projectPmIds: new Map(), projectOwnerIds: new Map(),
  customerPmIds: new Map([["C1", ["pmA"]], ["C2", ["pmB"]]]), customerOwnerIds: new Map([["C1", ["own1"]]]),
};
const FB = { mode: "all_pm", profileIds: [] } as const;
const idsOf = (l: DigestItem[] | undefined) => (l ?? []).map((i) => i.inboxId).join("");

async function main() {
  // ── the per-person digest ──
  const items = [item("a", { assignees: ["dev1"] }), item("b", { customerId: "C2", assignees: ["dev2"] }), item("c", { customerId: "C3" }), item("n", { ticket: "NON_TICKET", assignees: ["dev1"] }),
    item("s", { customerId: null, assignees: ["dev1"] }), item("k", { kind: "spam" as never, assignees: ["dev1"] })];
  await ok("whole-group roles and named people get the FULL digest, including spam and non-tickets", () => {
    const m = digestLists(items, ["all_pm", "admins"], ["nm1"], dir, FB);
    for (const id of ["pmA", "pmB", "pmC", "adm1", "nm1"]) assert.equal(idsOf(m.get(id)), "abcnsk", id);
    assert.equal(m.size, 5);
  });
  await ok("assignees: a staff author's digest holds only their own real tickets; a non-ticket, a tagged one and one with no customer never appear in a scoped digest", () => {
    const m = digestLists(items, ["assignees"], [], dir, FB);
    assert.equal(idsOf(m.get("dev1")), "a"); assert.equal(idsOf(m.get("dev2")), "b"); assert.equal(m.size, 2);
  });
  await ok("assigned PMs: the customer's PMs get their customers' tickets; a customer with no PM follows the fallback; no customer never does", () => {
    const m = digestLists(items, ["assigned_pm"], [], dir, FB);
    assert.equal(idsOf(m.get("pmA")), "ac"); assert.equal(idsOf(m.get("pmB")), "bc"); assert.equal(idsOf(m.get("pmC")), "c");
    assert.equal([...m.values()].some((l) => l.some((i) => ["n", "s", "k"].includes(i.inboxId))), false);
    const none = digestLists(items, ["assigned_pm"], [], dir, { mode: "none", profileIds: [] });
    assert.equal(idsOf(none.get("pmA")), "a"); assert.equal(none.has("pmC"), false);
  });
  await ok("project owner PM: owners of the customer's projects get that customer's tickets", () => {
    assert.equal(idsOf(digestLists(items, ["project_owner_pm"], [], dir, FB).get("own1")), "a");
  });
  await ok("a person reached both ways gets the full digest; per-person counts are rebuilt by buildDigest", () => {
    const m = digestLists(items, ["assignees", "all_developers"], [], dir, FB);
    assert.equal(idsOf(m.get("dev1")), "abcnsk"); assert.equal(idsOf(m.get("dev2")), "abcnsk");
    const own = digestLists(items, ["assignees"], [], dir, FB);
    const opts = { start: new Date("2026-12-17T00:00:00Z"), end: new Date("2026-12-18T02:00:00Z"), threshold: 80 };
    assert.equal(buildDigest(own.get("dev1")!, opts).triaged, 1); assert.equal(buildDigest(m.get("dev1")!, opts).triaged, 6);
  });
  await ok("the default {admins, all_pm} (NULL columns) and a saved {all_pm} give exactly the full digest to the same people as before 649", () => {
    assert.deepEqual(DEFAULT_DIGEST_RECIPIENTS.roles, ["admins", "all_pm"]);
    const m = digestLists(items, DEFAULT_DIGEST_RECIPIENTS.roles, [], dir, FB);
    assert.deepEqual([...m.keys()].sort(), ["adm1", "pmA", "pmB", "pmC"]); assert.ok([...m.values()].every((l) => idsOf(l) === "abcnsk"));
    assert.deepEqual([...digestLists(items, parseDigestRow({ digest_recipient_roles: ["all_pm"], digest_recipient_profile_ids: [] }).roles, [], dir, FB).keys()].sort(), ["pmA", "pmB", "pmC"]);
  });
  await ok("digest settings: the six roles parse and validate; an unknown role is a 400; null still resets", () => {
    assert.deepEqual(parseDigestRow({ digest_recipient_roles: ["assignees", "bogus", "admins"], digest_recipient_profile_ids: [] }).roles, ["assignees", "admins"]);
    assert.equal(validateDigestPatch({ digest_recipient_roles: ["project_owner_pm"], digest_recipient_profile_ids: [] }).ok, true);
    assert.equal(validateDigestPatch({ digest_recipient_roles: ["everyone"], digest_recipient_profile_ids: [] }).ok, false);
    assert.deepEqual(validateDigestPatch({ digest_recipient_roles: null }), { ok: true, set: { digest_recipient_roles: null, digest_recipient_profile_ids: [] } });
  });

  // ── the mood alert audience ──
  await ok("default NULL and an explicit {assigned_pm} give the same audience", () => {
    assert.deepEqual(DEFAULT_ALERT_RECIPIENTS.roles, ["assigned_pm"]); assert.equal(DEFAULT_ALERT_RECIPIENTS.custom, false);
    const explicit = parseAlertRow({ alert_recipient_roles: ["assigned_pm"], alert_recipient_profile_ids: [] });
    assert.equal(explicit.custom, true);
    for (const customerId of ["C1", "C2", "C9", null]) assert.deepEqual(alertAudience(explicit, { customerId }, dir, FB), alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId }, dir, FB), String(customerId));
    assert.deepEqual(parseAlertRow(null), DEFAULT_ALERT_RECIPIENTS); assert.deepEqual(parseAlertRow({ alert_recipient_roles: null, alert_recipient_profile_ids: [] }), DEFAULT_ALERT_RECIPIENTS);
  });
  await ok("the default is today's audience: the customer's PMs, else the fallback, even with no customer (as ALERT_RULE did before 649)", () => {
    assert.deepEqual(alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId: "C1" }, dir, FB), ["pmA"]);
    assert.deepEqual(alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId: "C9" }, dir, FB), ["pmA", "pmB", "pmC"]);
    assert.deepEqual(alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId: null }, dir, FB), ["pmA", "pmB", "pmC"]);
    assert.deepEqual(alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId: "C9" }, dir, { mode: "none", profileIds: [] }), []);
    assert.deepEqual(alertAudience(DEFAULT_ALERT_RECIPIENTS, { customerId: "C9" }, dir, { mode: "named", profileIds: ["fb"] }), ["fb"]);
  });
  await ok("the other roles: assignees, owners, groups and named people", () => {
    const c = (roles: string[], named: string[] = [], a: string[] = []) => alertAudience({ custom: true, roles: roles as never, profileIds: named }, { customerId: "C1", assignees: a }, dir, FB);
    assert.deepEqual(c(["assignees"], [], ["dev1"]), ["dev1"]); assert.deepEqual(c(["project_owner_pm"]), ["own1"]);
    assert.deepEqual(c(["all_developers", "admins"], ["n1"]), ["adm1", "dev1", "dev2", "n1"]); assert.deepEqual(c([]), []);
  });
  await ok("alert settings: parse, the six roles, the 400s, the column-missing test; reset writes NULL (never {assigned_pm})", () => {
    assert.deepEqual(parseAlertRow({ alert_recipient_roles: ["assigned_pm", "zzz", "all_pm"], alert_recipient_profile_ids: ["u1", 7] }), { custom: true, roles: ["assigned_pm", "all_pm"], profileIds: ["u1"] });
    const U = "00000000-0000-4000-8000-000000000001";
    assert.deepEqual(validateAlertPatch({ mode: "live" }), { ok: true, set: null });
    assert.deepEqual(validateAlertPatch({ alert_recipient_roles: ["all_pm", "project_pm"], alert_recipient_profile_ids: [U, U] }), { ok: true, set: { alert_recipient_roles: ["all_pm", "assigned_pm"], alert_recipient_profile_ids: [U] } });
    assert.deepEqual(validateAlertPatch({ alert_recipient_roles: null }), { ok: true, set: { alert_recipient_roles: null, alert_recipient_profile_ids: [] } });
    for (const bad of [{ alert_recipient_roles: ["everyone"], alert_recipient_profile_ids: [] }, { alert_recipient_roles: ["all_pm"] }, { alert_recipient_roles: null, alert_recipient_profile_ids: [U] }, { alert_recipient_roles: [], alert_recipient_profile_ids: ["nope"] }]) assert.equal(validateAlertPatch(bad).ok, false, JSON.stringify(bad).slice(0, 50));
    assert.equal(isAlertColumnMissing({ code: "42703" }), true); assert.equal(isAlertColumnMissing({ code: "PGRST204" }), true);
    assert.equal(isAlertColumnMissing({ message: "Could not find the 'alert_recipient_roles' column of 'desk_triage_settings' in the schema cache" }), true);
    assert.equal(isAlertColumnMissing({ code: "57014", message: "timeout" }), false);
    assert.ok(ALERT_COLS.includes("alert_recipient_roles"));
  });

  // ── alertMood, end to end against the stand-in ──
  const { alertMood } = await import("../../src/lib/desk/triage-server");
  const P = (c: string) => `00000000-0000-4000-8000-0000000000${c}`;
  const PMA = P("a1"), PMB = P("a2"), PMOFF = P("a3"), DEV = P("b1"), ADM = P("c1"), CLI = P("d1"), HR = P("f1"), TST = P("e1");
  const setup = (alert: Row = {}, customer = "C1", isTest = false) => {
    reset(); notes.length = 0; mails.length = 0;
    tables.inbox_triage = [{ inbox_id: "i1", alerted_at: null }];
    tables.desk_triage_settings = [{ id: true, ...alert }];
    tables.customers = [{ customer_id: customer, is_test: isTest }, { customer_id: "C1", is_test: false }, { customer_id: "C2", is_test: false }];
    tables.profiles = [{ id: PMA, role: "pm" }, { id: PMB, role: "pm" }, { id: PMOFF, role: "pm" }, { id: DEV, role: "developer" }, { id: ADM, role: "admin" }, { id: CLI, role: "client" }, { id: HR, role: "hr" }, { id: TST, role: "pm", is_test_user: true }];
    tables.hub_users = (tables.profiles as Row[]).map((p) => ({ id: p.id, email: `${String(p.id).slice(-2)}@example.test`, status: p.id === PMOFF ? "inactive" : "active" }));
    tables.role_permissions = [{ role: "developer", action: "desk.view_inbox", scope: "all", params: null }];
    tables.escalation_settings = [{ id: true, ticket_pm_fallback: "all_pm", ticket_pm_fallback_profile_ids: [] }];
    tables.projects = [{ id: "P1", project_id: "WRQ-1", name: "p1", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false }, { id: "P2", project_id: "WRQ-2", name: "p2", customer_id: "C2", kickoff_confirmed_at: null, external_project_id: null, is_test: false }];
    tables.project_members = [{ id: 1, project_id: "P1", user_id: PMA, is_owner: false }, { id: 2, project_id: "P1", user_id: PMOFF, is_owner: false }, { id: 3, project_id: "P1", user_id: ADM, is_owner: true }];
    tables.inbox_messages = [{ id: 1, inbox_id: "i1", author_type: "staff", author_id: DEV, deleted_at: null }];
  };
  const run = (customerId: string | null) => alertMood("i1", { mode: "live", skipped: null, model: null, log: null, customerId, route: { alert: true }, triage: { mood: "IRATE", severity: "HIGH", evidence: { mood: "q" } } } as never, { ticketNumber: 7, subject: "Made-up subject" });
  const told = () => notes.map((x) => x.id).sort();

  await ok("alertMood default (NULL columns): the customer's active PMs, in-app (push as today) and email; the inactive PM is skipped", async () => {
    setup({ alert_recipient_roles: null, alert_recipient_profile_ids: [] }); await run("C1");
    assert.deepEqual(told(), [PMA]); assert.ok(notes.every((x) => x.payload.type === "desk_mood_alert" && x.opts === undefined), "push left as createNotification's default"); assert.equal(mails.length, 1);
  });
  await ok("alertMood: columns missing (migration 263 not applied) → the same default; a customer with no PM → the fallback (all active PMs, test users included) as before", async () => {
    setup(); errors.desk_triage_settings = { code: "42703", message: 'column "alert_recipient_roles" does not exist' };
    await run("C2"); assert.deepEqual(told(), [PMA, PMB, TST].sort());
    setup(); errors.desk_triage_settings = { code: "42703", message: 'column "alert_recipient_roles" does not exist' };
    await run("C1"); assert.deepEqual(told(), [PMA]);
  });
  await ok("alertMood: an explicit {assigned_pm} sends exactly what NULL sends", async () => {
    setup({ alert_recipient_roles: null, alert_recipient_profile_ids: [] }); await run("C1"); const a = told();
    setup({ alert_recipient_roles: ["assigned_pm"], alert_recipient_profile_ids: [] }); await run("C1");
    assert.deepEqual(told(), a);
  });
  await ok("alertMood: chosen roles and named people; clients, inactive staff and roles without desk.view_inbox never get it", async () => {
    setup({ alert_recipient_roles: ["admins", "all_developers", "assignees"], alert_recipient_profile_ids: [HR, CLI, PMOFF, PMB] }); await run("C1");
    assert.deepEqual(told(), [ADM, DEV, PMB].sort(), "dev is both an all_developers and an assignee: told once; hr has no access, the client and the inactive PM are dropped");
    assert.ok(mails.length === 3);
  });
  await ok("alertMood: project owner PM = owners of the customer's projects", async () => {
    setup({ alert_recipient_roles: ["project_owner_pm"], alert_recipient_profile_ids: [] }); await run("C1");
    assert.deepEqual(told(), [ADM]);
  });
  await ok("alertMood: a test customer's ticket tells only the Test Users among the audience, in-app only, no email", async () => {
    setup({ alert_recipient_roles: ["all_pm"], alert_recipient_profile_ids: [] }, "CT", true); tables.customers.push({ customer_id: "CT", is_test: true }); await run("CT");
    assert.deepEqual(told(), [TST]); assert.equal(mails.length, 0);
  });
  await ok("alertMood: nobody picked → nobody; the alert is still claimed (once per ticket)", async () => {
    setup({ alert_recipient_roles: [], alert_recipient_profile_ids: [] }); await run("C1");
    assert.equal(notes.length, 0); assert.notEqual((tables.inbox_triage[0] as Row).alerted_at, null);
  });
  await ok("alertMood fails closed: a failed audience read (settings, directory, inactive list) tells nobody", async () => {
    for (const table of ["desk_triage_settings", "profiles", "hub_users", "project_members"]) {
      setup({ alert_recipient_roles: ["assigned_pm"], alert_recipient_profile_ids: [] });
      if (table === "desk_triage_settings") errors.desk_triage_settings = { code: "XX000", message: "down" }; else errors[table] = { code: "XX000", message: "down" };
      // the claim itself needs desk_triage_settings only for the read, not inbox_triage
      await run("C1"); assert.equal(notes.length + mails.length, 0, table);
    }
  });

  // ── task 649 PR4: a failed read before any delivery releases the claim; once delivery has started it stays ──
  const alertedAt = () => (tables.inbox_triage[0] as Row).alerted_at;
  await ok("PR4: a failed read BEFORE delivery releases the claim and tells nobody; a direct second call then sends exactly once (nothing in production re-calls it today)", async () => {
    for (const table of ["desk_triage_settings", "profiles", "hub_users", "project_members", "customers"]) {
      setup({ alert_recipient_roles: ["assigned_pm"], alert_recipient_profile_ids: [] });
      errors[table] = { code: "XX000", message: "down" };
      await run("C1");
      assert.equal(notes.length + mails.length, 0, table); assert.equal(alertedAt(), null, `${table}: the claim is released`);
      delete errors[table];
      await run("C1");
      assert.deepEqual(told(), [PMA], `${table}: a direct second call sends once`); assert.notEqual(alertedAt(), null);
      await run("C1");
      assert.equal(notes.length, 1, `${table}: and a third call sends nothing more`);
    }
  });
  await ok("PR4: a failed thread-staff read (Assignees) also releases the claim", async () => {
    setup({ alert_recipient_roles: ["assignees"], alert_recipient_profile_ids: [] }); errors.inbox_messages = { code: "XX000", message: "down" };
    await run("C1"); assert.equal(alertedAt(), null); assert.equal(notes.length, 0);
  });
  await ok("PR4: a failure while delivering keeps the claim (nothing is sent twice)", async () => {
    setup({ alert_recipient_roles: ["all_pm"], alert_recipient_profile_ids: [] }); failBell = true;
    await run("C1"); failBell = false;
    assert.notEqual(alertedAt(), null, "the claim stays once delivery has started");
    await run("C1"); assert.equal(notes.length, 0, "no second attempt");
  });
  await ok("PR4: nobody picked, or nobody reachable, is not a failure: the claim stays", async () => {
    setup({ alert_recipient_roles: [], alert_recipient_profile_ids: [] }); await run("C1"); assert.notEqual(alertedAt(), null);
    setup({ alert_recipient_roles: ["all_developers"], alert_recipient_profile_ids: [] }); tables.role_permissions = []; await run("C1");
    assert.equal(notes.length, 0); assert.notEqual(alertedAt(), null, "developers have no Desk Inbox access: nobody reachable, claim kept");
  });
  await ok("PR4: a failed release is logged and never throws; the ticket keeps its mark and nothing re-sends it", async () => {
    setup({ alert_recipient_roles: ["assigned_pm"], alert_recipient_profile_ids: [] }); errors.profiles = { code: "XX000", message: "down" }; releaseFails = true;
    await assert.doesNotReject(run("C1")); releaseFails = false;
    assert.equal(notes.length, 0); assert.notEqual(alertedAt(), null, "release failed: the claim is still held");
  });
  await ok("PR4: the release only clears the value this call claimed (a newer claim is untouched)", () => {
    const src = readFileSync("src/lib/desk/triage-server.ts", "utf8");
    assert.ok(/update\(\{ alerted_at: null \}\)\.eq\("inbox_id", inboxId\)\.eq\("alerted_at", claimedAt\)/.test(src) && src.includes("if (claimHeld && !delivering) await releaseAlertClaim"));
    assert.ok(src.includes("throw new Error(`test-user lookup failed"), "a failed Test User lookup throws, so it releases too");
  });

  // ── the digest run, end to end against the stand-in ──
  const digestMails: { to: string; tickets: number }[] = [];
  stub("src/lib/email/triage-digest-email.ts", { sendTriageDigestEmail: async (to: string, d: { triaged: number }) => { digestMails.push({ to, tickets: d.triaged }); } });
  const { runTriageDigest } = await import("../../src/app/api/cron/desk-triage-digest/run");
  const NOW = new Date("2026-12-18T00:05:00Z");
  const dsetup = (roles: string[] | null, named: string[] = []) => {
    setup(); notes.length = 0; digestMails.length = 0;
    (tables.project_members as Row[]).push({ id: 4, project_id: "P2", user_id: PMB, is_owner: false }); // C2 has its own PM, so no fallback
    tables.desk_triage_settings = [{ id: true, mode: "live", nonticket_threshold: 80, last_digest_at: null, digest_recipient_roles: roles, digest_recipient_profile_ids: named }];
    const t = (id: string, o: Row = {}): Row => ({ inbox_id: id, ticket: "TICKET", reason: null, severity: "HIGH", mood: "NEUTRAL", mood_current: null, confidence: 90, mode: "live", applied: true, classified_at: "2026-12-17T23:00:00Z", alerted_at: null, mood_override_at: null, needs_info: false, needs_info_missing: null, ...o });
    tables.inbox_triage = [t("i1"), t("i2"), t("i3", { ticket: "NON_TICKET", reason: "SPAM" })];
    const ib = (id: string, c: string | null, num: number): Row => ({ id, ticket_number: num, subject: `s${id}`, requester_email: "a@x.test", customer_id: c, channel: null, not_a_ticket_kind: null, not_a_ticket_source: null, not_a_ticket_at: null });
    tables.inbox = [ib("i1", "C1", 1), ib("i2", "C2", 2), ib("i3", null, 3)];
    tables.inbox_messages = [{ id: 1, inbox_id: "i1", author_type: "staff", author_id: DEV, deleted_at: null }, { id: 2, inbox_id: "i2", author_type: "staff", author_id: ADM, deleted_at: null }];
  };
  await ok("digest run: default (NULL) → every active admin and PM gets the one full digest, as before 649", async () => {
    dsetup(null); const r = await runTriageDigest(NOW);
    assert.equal(r.sent, true); assert.deepEqual(notes.map((x) => x.id).sort(), [ADM, PMA, PMB, TST].sort());
    assert.ok(digestMails.length === 4 && digestMails.every((m) => m.tickets === 3));
  });
  await ok("digest run: Assigned PMs → each PM's own digest (their customer's tickets only); spam is not in it; admins and named people still get everything", async () => {
    dsetup(["assigned_pm", "admins"]); await runTriageDigest(NOW);
    const by = new Map(digestMails.map((m) => [m.to.slice(0, 2), m.tickets]));
    assert.equal(by.get("a1"), 1, "pmA: only C1's ticket"); assert.equal(by.get("a2"), 1, "pmB: only C2's ticket"); assert.equal(by.get("c1"), 3, "the admin: the full digest");
    assert.equal(notes.some((x) => x.id === PMOFF), false);
  });
  await ok("digest run: Assignees → a staff author gets only the tickets they wrote on; someone whose digest is empty gets nothing", async () => {
    dsetup(["assignees"]); await runTriageDigest(NOW);
    assert.deepEqual(notes.map((x) => x.id).sort(), [ADM, DEV].sort()); assert.ok(digestMails.every((m) => m.tickets === 1));
  });
  await ok("digest run: a failed customer-projects read restores the claim and sends nothing", async () => {
    dsetup(["assigned_pm"]); errors.projects = { code: "XX000", message: "down" };
    const r = await runTriageDigest(NOW);
    assert.deepEqual([r.ok, r.sent, r.reason], [false, false, "load failed"]); assert.equal(notes.length + digestMails.length, 0);
    assert.equal((tables.desk_triage_settings[0] as Row).last_digest_at, null);
  });

  // ── source rules outside the pure code ──
  await ok("source: the digest run uses the per-person lists and the shared filter; the route turns a CHECK violation into a 409; Reset writes NULL; digest help says spam is full-digest only", () => {
    const run = readFileSync("src/app/api/cron/desk-triage-digest/run.ts", "utf8");
    assert.ok(run.includes("digestLists(") && run.includes("filterDeskRecipients(") && run.includes("buildDigest(list.filter((i) => !i.isTest), own)") && run.includes("sendEmails(mine)") && !run.includes("pickRecipients"));
    assert.ok(/catch \(err\) \{\s*await restore\(\);\s*return fail\("load"/.test(run), "a failed load restores the marker and sends nothing");
    const route = readFileSync("src/app/api/v2/settings/desk-triage/route.ts", "utf8");
    assert.ok(route.includes("CHECK_VIOLATION && (digest.set || alerts.set)") && route.includes("Needs migration 263") && route.includes("...alerts.set"));
    const ui = readFileSync("src/app/(hub)/settings/_desk-triage-alerts.tsx", "utf8");
    assert.ok(ui.includes("save({ alert_recipient_roles: null }") && !/alert_recipient_roles: \["assigned_pm"\]/.test(ui) && ui.includes("a whole-group role pushes to the whole group"));
    assert.ok(readFileSync("src/app/(hub)/settings/_desk-triage-digest.tsx", "utf8").includes("spam, newsletters and tickets with no customer appear only in"));
    assert.ok(readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("loadReachable(") && !readFileSync("src/lib/desk/triage-server.ts", "utf8").includes("ALERT_RULE"));
  });
  console.log(`649 alerts+digest check: ${n} ok`);
}
main().catch((e) => { console.error(e); process.exit(1); });
