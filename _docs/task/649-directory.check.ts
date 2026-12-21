// Task 649 PR3 — loadDeskDirectory reads a customer's PMs and owners strictly (QA finding: Escalation's loadDirectory swallows a failed customer-projects read, which
// would widen "Assigned PMs" to the PM fallback). Run: node_modules/.bin/tsx _docs/task/649-directory.check.ts. In-memory stand-in only, made-up data.
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fake, tables, errors, reset, log, type Row } from "./641-fake-db";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };
const W = path.resolve(__dirname, "../..");
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
/** Fails the Nth read of one table, once (the "only the first read fails" case); every other read goes to the stand-in. */
const flaky: { table: string | null; failOn: number; calls: number } = { table: null, failOn: 0, calls: 0 };
const failing = (): unknown => { const p: unknown = new Proxy(() => p, { get: (_t, k) => (k === "then" ? (res: (v: unknown) => unknown) => res({ data: null, error: { code: "XX000", message: "flaky read" } }) : () => p), apply: () => p }); return p; };
stub("src/lib/supabase/admin.ts", { adminClient: { from: (t: string) => (t === flaky.table && ++flaky.calls === flaky.failOn ? failing() : fake.from(t)) } });

const PMA = "00000000-0000-4000-8000-0000000000a1", PMB = "00000000-0000-4000-8000-0000000000a2", DEV = "00000000-0000-4000-8000-0000000000b1", OWN = "00000000-0000-4000-8000-0000000000b2", ADM = "00000000-0000-4000-8000-0000000000c1";
const setup = () => {
  reset(); flaky.table = null; flaky.calls = 0;
  tables.profiles = [{ id: PMA, role: "pm" }, { id: PMB, role: "pm" }, { id: DEV, role: "developer" }, { id: OWN, role: "developer" }, { id: ADM, role: "admin" }, { id: "sup", role: "super_admin" }];
  tables.projects = [
    { id: "P1", project_id: "WRQ-1", name: "p1", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false },
    { id: "P2", project_id: "WRQ-2", name: "p2", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false },
    { id: "P3", project_id: "WRQ-3", name: "p3", customer_id: "C2", kickoff_confirmed_at: null, external_project_id: null, is_test: false },
    { id: "PT", project_id: "WRQ-T", name: "pt", customer_id: "CT", kickoff_confirmed_at: null, external_project_id: null, is_test: true },
  ];
  tables.customers = [{ customer_id: "C1", is_test: false }, { customer_id: "C2", is_test: false }, { customer_id: "CT", is_test: true }];
  tables.project_members = [
    { id: 1, project_id: "P1", user_id: PMA, is_owner: false }, { id: 2, project_id: "P2", user_id: PMB, is_owner: true }, { id: 3, project_id: "P1", user_id: DEV, is_owner: false },
    { id: 4, project_id: "P3", user_id: OWN, is_owner: true }, { id: 5, project_id: "PT", user_id: PMA, is_owner: false },
  ];
};
const plain = (m: ReadonlyMap<string, readonly string[]> | undefined) => JSON.stringify([...(m ?? new Map())].filter(([, v]) => v.length).sort());

async function main() {
  const { loadDeskDirectory } = await import("../../src/lib/desk/recipients-server");
  const { loadDirectory } = await import("../../src/lib/escalation/run");

  await ok("customerPmIds equals Escalation's loadDirectory result on the same data (non-test projects only, PMs = members whose profile role is pm)", async () => {
    setup();
    const mine = await loadDeskDirectory([], ["C1", "C2", "CT"]);
    const theirs = await loadDirectory([], ["C1", "C2", "CT"]);
    assert.equal(plain(mine.customerPmIds), plain(theirs.customerPmIds));
    assert.deepEqual(mine.customerPmIds?.get("C1"), [PMA, PMB].sort());
    assert.equal(mine.customerPmIds?.has("CT"), false, "a test customer's project never counts");
    assert.equal(mine.customerPmIds?.has("C2"), false, "a developer-only customer has no PM");
  });
  await ok("customerOwnerIds: owners (any role) of the customer's non-test projects; the same single read", async () => {
    setup();
    const d = await loadDeskDirectory([], ["C1", "C2", "CT"]);
    assert.deepEqual(d.customerOwnerIds?.get("C1"), [PMB]); assert.deepEqual(d.customerOwnerIds?.get("C2"), [OWN]); assert.equal(d.customerOwnerIds?.has("CT"), false);
    assert.deepEqual([...d.adminIds].sort(), [ADM, "sup"].sort());
    assert.equal(log.filter((l) => l === "select project_members").length, 1, "members are read once for the customers' projects");
  });
  await ok("a failing customer-projects read makes loadDeskDirectory throw (even when only the FIRST read of projects fails)", async () => {
    setup(); errors.projects = { code: "XX000", message: "down" };
    await assert.rejects(loadDeskDirectory([], ["C1"]), /down|projects/);
    setup(); flaky.table = "projects"; flaky.failOn = 1;
    await assert.rejects(loadDeskDirectory([], ["C1"]), /flaky read|projects/);
  });
  await ok("a failing project_members read makes it throw", async () => {
    setup(); errors.project_members = { code: "XX000", message: "down" };
    await assert.rejects(loadDeskDirectory([], ["C1"]), /down|project_members/);
  });
  await ok("with no customer ids there is no customer read at all, and project-ticket maps are as before", async () => {
    setup(); tables.project_members.push({ id: 9, project_id: "P1", user_id: OWN, is_owner: true });
    const d = await loadDeskDirectory(["P1"]);
    assert.equal(log.includes("select projects"), false); assert.equal(d.customerPmIds, undefined); assert.equal(d.customerOwnerIds, undefined);
    assert.deepEqual(d.projectPmIds.get("P1"), [PMA]); assert.deepEqual(d.projectOwnerIds?.get("P1"), [OWN]);
  });
  await ok("source: loadDirectory is called without customer ids (its soft catch is never reached)", () => {
    const src = readFileSync("src/lib/desk/recipients-server.ts", "utf8");
    assert.ok(src.includes("loadDirectory(projectIds);") && !/loadDirectory\(projectIds, customerIds\)/.test(src));
  });
  console.log(`649 directory check: ${n} ok`);
}
main().catch((e) => { console.error(e); process.exit(1); });
