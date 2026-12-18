// Task 612 — Team Performance pages show counted projects only; alerts keep every project.
// Run: node_modules/.bin/tsx _docs/task/612-pages-counted-projects.check.ts   (pure: no database, no network, no AI)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inIdOrder, inPageScope, PAGE_NO_LIST, scopeOf, scopedPage, splitByScope, type PageScope } from "../../src/lib/scorecard/project-scope";
import { scopedRows, visibleRows } from "../../src/lib/escalation/list";
import { countedOnlyLine, outsideLine } from "../../src/app/(hub)/performance/_lib/project-scope-view";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
const read = (p: string) => readFileSync(p, "utf8");

const listed: PageScope = {
  scope: scopeOf([{ project_id: "P1", counts: true }, { project_id: "P2", counts: false }]),
  countedCustomers: new Set(["C1"]), // C1 owns P1
};

ok("with a list: tasks by counted project; P2 (switched off) and P3 (no row) are out", () => {
  assert.equal(inPageScope({ kind: "project", projectId: "P1" }, listed), true);
  assert.equal(inPageScope({ kind: "project", projectId: "P2" }, listed), false);
  assert.equal(inPageScope({ kind: "project", projectId: "P3" }, listed), false);
});
ok("an item with no project keeps the page's current rule (never hidden by the list)", () => {
  assert.equal(inPageScope({ kind: "project", projectId: null }, listed), true);
});
ok("tickets: the SLA rule (no customer, or a customer with a counted project)", () => {
  assert.equal(inPageScope({ kind: "ticket", customerId: null }, listed), true, "no customer counts");
  assert.equal(inPageScope({ kind: "ticket", customerId: "C1" }, listed), true, "customer with a counted project");
  assert.equal(inPageScope({ kind: "ticket", customerId: "C9" }, listed), false, "customer with no counted project");
});
ok("test rows are exempt (Test Users keep seeing them where they do today)", () => {
  assert.equal(inPageScope({ kind: "project", projectId: "PT", exempt: true }, listed), true);
  assert.equal(inPageScope({ kind: "ticket", customerId: "CT", exempt: true }, listed), true);
});
ok("no list for the period: everything counts, nothing is counted as outside", () => {
  const rows = [{ p: "P2" }, { p: "P3" }, { p: null }];
  const r = splitByScope(rows, (x) => ({ kind: "project", projectId: x.p }), PAGE_NO_LIST);
  assert.equal(r.kept.length, 3);
  assert.equal(r.outside, 0);
  assert.equal(inPageScope({ kind: "ticket", customerId: "C9" }, PAGE_NO_LIST), true);
});
ok("splitByScope keeps order and counts the rest", () => {
  const rows = [{ id: "a", p: "P1" }, { id: "b", p: "P2" }, { id: "c", p: null }, { id: "d", p: "P3" }];
  const r = splitByScope(rows, (x) => ({ kind: "project", projectId: x.p }), listed);
  assert.deepEqual(r.kept.map((x) => x.id), ["a", "c"]);
  assert.equal(r.outside, 2);
});

ok("Exceptions with a list: paging happens after the split (page 2, an empty page, a row deleted meanwhile)", () => {
  // 7 changes in display order; P2/P3 are uncounted, null = no project (kept), PT exempt (test).
  const light = [
    { id: 1, p: "P1" }, { id: 2, p: "P2" }, { id: 3, p: null }, { id: 4, p: "P1" }, { id: 5, p: "P3" }, { id: 6, p: "PT" }, { id: 7, p: "P1" },
  ];
  const subj = (r: { p: string | null }) => ({ kind: "project" as const, projectId: r.p, exempt: r.p === "PT" });
  const p1 = scopedPage(light, subj, listed, 0, 2);
  assert.deepEqual(p1, { pageIds: [1, 3], total: 5, outside: 2 });
  const p2 = scopedPage(light, subj, listed, 2, 2);
  assert.deepEqual(p2.pageIds, [4, 6]);
  assert.deepEqual(scopedPage(light, subj, listed, 4, 2).pageIds, [7]);
  assert.deepEqual(scopedPage(light, subj, listed, 6, 2).pageIds, [], "past the end: an empty page, totals unchanged");
  // The full read returns rows in any order, and row 6 was deleted meanwhile: display order kept, the gap skipped.
  assert.deepEqual(inIdOrder(p2.pageIds, [{ id: 4, x: "d" }]).map((r) => r.id), [4]);
  assert.deepEqual(inIdOrder([7, 1, 4], [{ id: 1 }, { id: 4 }, { id: 7 }]).map((r) => r.id), [7, 1, 4]);
});

type Esc = { entityType: "task" | "inbox"; id: string; projectId: string | null; customerId: string | null; isTest: boolean; level: "stale" | "overdue" };
const esc: Esc[] = [
  { entityType: "task", id: "t-counted", projectId: "P1", customerId: "C1", isTest: false, level: "overdue" },
  { entityType: "task", id: "t-uncounted", projectId: "P2", customerId: "C2", isTest: false, level: "overdue" },
  { entityType: "inbox", id: "k-nocust", projectId: null, customerId: null, isTest: false, level: "stale" },
  { entityType: "inbox", id: "k-counted", projectId: null, customerId: "C1", isTest: false, level: "stale" },
  { entityType: "inbox", id: "k-uncounted", projectId: null, customerId: "C9", isTest: false, level: "stale" },
  { entityType: "task", id: "t-test", projectId: "PT", customerId: null, isTest: true, level: "stale" },
];
ok("Escalations: an uncounted project's escalation is hidden and only counted (outside), apart from hidden_count", () => {
  const s = scopedRows(esc, listed);
  assert.deepEqual(s.kept.map((r) => r.id), ["t-counted", "k-nocust", "k-counted", "t-test"]);
  assert.equal(s.outside, 2, "t-uncounted and k-uncounted");
  // The viewer filter runs on the kept rows: hidden_count ("projects you can't open") never includes an uncounted row.
  const v = visibleRows(s.kept, new Set<string>(), false);
  assert.deepEqual(v.rows.map((r) => r.id), ["k-nocust", "k-counted"]);
  assert.equal(v.hidden_count, 1, "t-counted only (the test row never reaches a non-test viewer, uncounted rows are in `outside`)");
  const tester = visibleRows(s.kept, null, true);
  assert.ok(tester.rows.some((r) => r.id === "t-test"), "a Test User still sees the test row");
});
ok("Escalations without a list: nothing is filtered", () => {
  const s = scopedRows(esc, PAGE_NO_LIST);
  assert.equal(s.kept.length, esc.length);
  assert.equal(s.outside, 0);
});
ok("page lines", () => {
  assert.equal(countedOnlyLine(12), "Showing counted projects only (12 projects, set in Settings → Projects that count)");
  assert.equal(countedOnlyLine(1), "Showing counted projects only (1 project, set in Settings → Projects that count)");
  assert.equal(outsideLine(3), "3 more on projects that don't count.");
  assert.equal(outsideLine(0), null);
  assert.equal(outsideLine(undefined), null);
});

ok("wiring: the pages use the one loader and split; alerts never do", () => {
  const escRoute = read("src/app/api/performance/escalations/route.ts");
  assert.ok(escRoute.includes("scopedRows(rows, await loadPageScope(currentScopeQuarter()))"));
  assert.ok(escRoute.indexOf("scopedRows(") < escRoute.indexOf("visibleRows("), "scope before the viewer filter");
  assert.ok(escRoute.includes("outside_count: outsideCount"));
  const outcomes = read("src/app/api/performance/outcomes/route.ts");
  assert.ok(outcomes.includes("splitByScope(all,") && outcomes.includes("outside_count: scoped.outside"));
  const exc = read("src/app/api/performance/exceptions/route.ts");
  assert.ok(exc.includes("loadPageScope(currentScopeQuarter())") && exc.includes("outside_count: outsideCount") && exc.includes("hold_outside_count"));
  assert.ok(exc.includes("if (!pageScope.scope.listed) {"), "no list: the database pages exactly as before");
  const dec = read("src/lib/scorecard/decisions.ts");
  assert.ok(dec.includes("loadPageScope(scopeQuarterOf(period.end))"), "decision counts follow the card's period");
  // 612 bumped the key to v4 for the new decisions shape; 638 bumped it to v5 (migration 257). Any key at v4 or later keeps this assertion true.
  const cacheKey = /\["scorecard-v(\d+)"\]/.exec(read("src/lib/scorecard/overview.ts"));
  assert.ok(cacheKey && Number(cacheKey[1]) >= 4, "cache key bumped (at least v4) for the new decisions shape");
  // The project-scope change log is never filtered.
  assert.equal(read("src/app/api/performance/project-scope/changes/route.ts").includes("loadPageScope"), false);
  // Alerts and chips: the run and its helpers never read the page scope.
  for (const f of ["src/lib/escalation/run.ts", "src/lib/escalation/plan.ts"]) assert.equal(read(f).includes("page-scope"), false, f);
  assert.ok(read("src/lib/escalation/run.ts").includes("projectScope: false"), "the run still reads every ticket");
});

console.log(`612 pages-counted-projects check: ${n} ok`);
