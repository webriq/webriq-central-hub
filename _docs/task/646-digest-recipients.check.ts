// Task 646 — AI triage digest recipients checks. Run: node_modules/.bin/tsx _docs/task/646-digest-recipients.check.ts
// No database, no AI, no email, made-up data only: the in-memory adminClient from 641 (641-fake-db.ts) and stubs for the modules that touch the outside world.
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { fake, tables, errors, reset, type Row } from "./641-fake-db";
import { DEFAULT_DIGEST_RECIPIENTS, isDigestColumnMissing, parseDigestRow, validateDigestPatch } from "../../src/lib/desk/digest-recipients";
import { filterDeskRecipients, recipientLists, type StaffRow } from "../../src/lib/desk/due-today";

let n = 0;

/** Task 649 PR3: pickRecipients was replaced by recipientLists + filterDeskRecipients; this asks the same question the new way (roles and named people → ids). */
const pickRecipients = (s: { recipientRoles: readonly string[]; recipientProfileIds: string[] }, staff: readonly StaffRow[], inactive: ReadonlySet<string>, canView: (r: string) => boolean) =>
  filterDeskRecipients(recipientLists([], s as never, { pmIds: staff.filter((p) => p.role === "pm").map((p) => p.id), adminIds: staff.filter((p) => p.role === "admin" || p.role === "super_admin").map((p) => p.id), projectPmIds: new Map() }, { mode: "all_pm", profileIds: [] }).keys(), staff, inactive, canView);
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };

const W = path.resolve(__dirname, "../..");
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
stub("src/lib/supabase/admin.ts", { adminClient: fake });
stub("src/lib/notifications/index.ts", { createNotification: async () => undefined });
stub("src/lib/email/triage-digest-email.ts", { sendTriageDigestEmail: async () => undefined });
stub("src/lib/supabase/server.ts", { createClient: async () => { throw new Error("no cookie session on the cron path"); } });
stub("src/lib/escalation/email-delivery.ts", { loadEmailDelivery: async () => ({ mode: "off", redirect: null }), loadFullNames: async () => new Map() });
stub("src/lib/test-data.ts", { loadTestScope: async () => ({ customerIds: [] }) });

const U = (k: number) => `00000000-0000-4000-8000-00000000000${k}`;
const ADMIN = U(1), SUPER = U(2), PM1 = U(3), PM2 = U(4), DEV = U(5), CLIENT = U(6), GONE = U(7), HR = U(8);
const staff: StaffRow[] = [
  { id: ADMIN, role: "admin" }, { id: SUPER, role: "super_admin" }, { id: PM1, role: "pm" }, { id: PM2, role: "pm" },
  { id: DEV, role: "developer" }, { id: CLIENT, role: "client" }, { id: GONE, role: "pm" }, { id: HR, role: "hr" },
];
const inactive = new Set([GONE]);
const canView = (role: string) => role === "admin" || role === "super_admin" || role === "pm"; // the catalog default: developers and hr have none
const sorted = (xs: string[]) => [...xs].sort();

function setup(row: Row = {}, role_permissions: Row[] = []) {
  reset();
  tables.desk_triage_settings = [{ id: true, mode: "live", ...row }];
  tables.profiles = staff.map((s) => ({ id: s.id, role: s.role }));
  tables.hub_users = [{ id: GONE, status: "inactive" }, ...staff.filter((s) => s.id !== GONE).map((s) => ({ id: s.id, status: "active" }))];
  tables.role_permissions = role_permissions;
}

async function main() {
  const { loadRecipients } = await import("../../src/app/api/cron/desk-triage-digest/run");

  await ok("parse: NULL roles (never chosen) = the default audience, custom false", () => {
    for (const row of [null, undefined, {}, { digest_recipient_roles: null, digest_recipient_profile_ids: [] }]) assert.deepEqual(parseDigestRow(row), DEFAULT_DIGEST_RECIPIENTS);
    assert.deepEqual(DEFAULT_DIGEST_RECIPIENTS.roles, ["admins", "all_pm"]);
    assert.equal(DEFAULT_DIGEST_RECIPIENTS.custom, false);
  });
  await ok("parse: a saved row is custom; unknown roles and non-string ids dropped; duplicates removed; an empty pair stays empty (nobody)", () => {
    assert.deepEqual(parseDigestRow({ digest_recipient_roles: ["all_pm", "all_pm", "hr", 3], digest_recipient_profile_ids: [DEV, DEV, 5, null] }), { custom: true, roles: ["all_pm"], profileIds: [DEV] });
    assert.deepEqual(parseDigestRow({ digest_recipient_roles: [], digest_recipient_profile_ids: [] }), { custom: true, roles: [], profileIds: [] });
    assert.deepEqual(parseDigestRow({ digest_recipient_roles: ["admins"], digest_recipient_profile_ids: "nope" }), { custom: true, roles: ["admins"], profileIds: [] });
  });
  await ok("PATCH validation: roles + ids together; null resets (and clears the ids); bad input refused; no digest key = null", () => {
    assert.deepEqual(validateDigestPatch({ mode: "live" }), { ok: true, set: null });
    assert.deepEqual(validateDigestPatch({ digest_recipient_roles: ["admins"], digest_recipient_profile_ids: [DEV, DEV] }), { ok: true, set: { digest_recipient_roles: ["admins"], digest_recipient_profile_ids: [DEV] } });
    assert.deepEqual(validateDigestPatch({ digest_recipient_roles: [], digest_recipient_profile_ids: [] }), { ok: true, set: { digest_recipient_roles: [], digest_recipient_profile_ids: [] } });
    assert.deepEqual(validateDigestPatch({ digest_recipient_roles: null }), { ok: true, set: { digest_recipient_roles: null, digest_recipient_profile_ids: [] } });
    assert.deepEqual(validateDigestPatch({ digest_recipient_roles: null, digest_recipient_profile_ids: [] }), { ok: true, set: { digest_recipient_roles: null, digest_recipient_profile_ids: [] } });
    for (const bad of [
      { digest_recipient_roles: null, digest_recipient_profile_ids: [DEV] },
      { digest_recipient_roles: ["admins"] },
      { digest_recipient_profile_ids: [DEV] },
      { digest_recipient_roles: ["hr"], digest_recipient_profile_ids: [] },
      { digest_recipient_roles: "admins", digest_recipient_profile_ids: [] },
      { digest_recipient_roles: [], digest_recipient_profile_ids: ["not-a-uuid"] },
      { digest_recipient_roles: [], digest_recipient_profile_ids: Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) },
    ]) assert.equal(validateDigestPatch(bad).ok, false, JSON.stringify(bad).slice(0, 60));
  });
  await ok("missing-column test: 42703 / PGRST204 / schema-cache text; nothing else", () => {
    assert.equal(isDigestColumnMissing({ code: "42703", message: "x" }), true);
    assert.equal(isDigestColumnMissing({ code: "PGRST204", message: "x" }), true);
    assert.equal(isDigestColumnMissing({ message: "Could not find the 'digest_recipient_roles' column of 'desk_triage_settings' in the schema cache" }), true);
    assert.equal(isDigestColumnMissing({ code: "57014", message: "statement timeout" }), false);
    assert.equal(isDigestColumnMissing(null), false);
  });

  await ok("default audience through recipientLists + filterDeskRecipients = today's rule (admins + super admins + PMs, minus deactivated; clients, developers and hr never)", () => {
    const r = pickRecipients({ recipientRoles: DEFAULT_DIGEST_RECIPIENTS.roles, recipientProfileIds: [] }, staff, inactive, canView);
    assert.deepEqual(sorted(r.ids), sorted([ADMIN, SUPER, PM1, PM2]));
  });

  await ok("run: NULL columns → the default audience (the loader gives the same ids as today's rule)", async () => {
    setup({ digest_recipient_roles: null, digest_recipient_profile_ids: [] });
    assert.deepEqual(sorted(await loadRecipients()), sorted([ADMIN, SUPER, PM1, PM2]));
  });
  await ok("run: roles + named people merge without duplicates; a named developer with no Desk Inbox access is skipped", async () => {
    setup({ digest_recipient_roles: ["all_pm"], digest_recipient_profile_ids: [PM1, ADMIN, DEV, HR] });
    assert.deepEqual(sorted(await loadRecipients()), sorted([ADMIN, PM1, PM2]));
  });
  await ok("run: a developer who Settings gave the Inbox is reached (role_permissions read with the service client)", async () => {
    setup({ digest_recipient_roles: [], digest_recipient_profile_ids: [DEV] }, [{ role: "developer", action: "desk.view_inbox", scope: "all", params: null }]);
    assert.deepEqual(await loadRecipients(), [DEV]);
  });
  await ok("run: deactivated, client and unknown ids are dropped even when named", async () => {
    setup({ digest_recipient_roles: ["admins"], digest_recipient_profile_ids: [GONE, CLIENT, U(9)] });
    assert.deepEqual(sorted(await loadRecipients()), sorted([ADMIN, SUPER]));
  });
  await ok("run: nobody picked (empty arrays) → nobody, no fallback to the default", async () => {
    setup({ digest_recipient_roles: [], digest_recipient_profile_ids: [] });
    assert.deepEqual(await loadRecipients(), []);
  });
  await ok("run: migration 262 missing (42703 on the settings read) → the default audience, the run still sends", async () => {
    setup(); errors.desk_triage_settings = { code: "42703", message: "column desk_triage_settings.digest_recipient_roles does not exist" };
    assert.deepEqual(sorted(await loadRecipients()), sorted([ADMIN, SUPER, PM1, PM2]));
    setup(); errors.desk_triage_settings = { code: "PGRST204", message: "x" };
    assert.deepEqual(sorted(await loadRecipients()), sorted([ADMIN, SUPER, PM1, PM2]));
  });
  await ok("run: any other read error fails closed (throws), so the run restores its marker and sends nothing", async () => {
    setup(); errors.desk_triage_settings = { code: "57014", message: "statement timeout" };
    await assert.rejects(() => loadRecipients());
    setup(); errors.hub_users = { code: "57014", message: "statement timeout" };
    await assert.rejects(() => loadRecipients(), "a failed inactive lookup must not reach deactivated people");
    setup({ digest_recipient_roles: ["admins"], digest_recipient_profile_ids: [] }); errors.profiles = { code: "57014", message: "x" };
    await assert.rejects(() => loadRecipients());
  });

  console.log(`\n${n} checks passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
