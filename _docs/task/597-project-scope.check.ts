// Task 597 — project scope: pure checks. Run with `npx tsx _docs/task/597-project-scope.check.ts`.
import { readFileSync } from "node:fs";
import { withoutNonTickets } from "../../src/lib/desk/ticket-kind";
import { MeasureUnavailable, raise } from "../../src/lib/scorecard/paginate";
import {
  NO_LIST, countsProject, defaultEditQuarter, editableQuarters, nextQuarterKey, planScopeEdit, previousQuarterKey, scopeOf, scopeQuarterOf, withinCustomerScope, withinScope,
} from "../../src/lib/scorecard/project-scope";
import {
  buildChanges, copyFromPrevious, countAllActive, countLine, effective, filterProjects, isNew, reasonOk, type ScopeProject,
} from "../../src/app/(hub)/performance/_lib/project-scope-view";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const src = (p: string) => readFileSync(p, "utf8");

// the scope filter
ok("no rows = no list: everything counts", !NO_LIST.listed && countsProject(NO_LIST, "p1") && countsProject(scopeOf([]), "anything"));
const list = scopeOf([{ project_id: "a", counts: true }, { project_id: "b", counts: false }]);
ok("a list: only switched-on projects count", list.listed && countsProject(list, "a") && !countsProject(list, "b"));
ok("a project with no row in a list does not count (new mid-quarter)", !countsProject(list, "new"));
ok("a list with everything off counts nothing", !countsProject(scopeOf([{ project_id: "a", counts: false }]), "a"));
ok("withinScope keeps only counted projects / all without a list", withinScope([{ id: "a" }, { id: "b" }, { id: "c" }], list).map((p) => p.id).join() === "a" && withinScope([{ id: "a" }, { id: "b" }], NO_LIST).length === 2);

// SLA by customer
const tickets = [{ id: "t1", customer_id: "c1" }, { id: "t2", customer_id: "c2" }, { id: "t3", customer_id: null }];
const counted = new Set(["c1"]);
ok("SLA: customer with a counted project counts", withinCustomerScope(tickets, list, counted).some((t) => t.id === "t1"));
ok("SLA: customer with none is excluded", !withinCustomerScope(tickets, list, counted).some((t) => t.id === "t2"));
ok("SLA: no customer counts", withinCustomerScope(tickets, list, counted).some((t) => t.id === "t3"));
ok("SLA: no list keeps every ticket", withinCustomerScope(tickets, NO_LIST, new Set()).length === 3);
const tagged: { id: string; customer_id: string | null; not_a_ticket_kind?: string | null }[] = [...tickets, { id: "spam", customer_id: "c1", not_a_ticket_kind: "spam" }];
ok("composes with 594's tag filter", withinCustomerScope(withoutNonTickets(tagged), list, counted).map((t) => t.id).join() === "t1,t3");

// the quarter lock
ok("before the quarter starts: free", JSON.stringify(planScopeEdit("2026-12-09", "2027-Q1", null)) === '{"ok":true,"needsReason":false}');
ok("after it starts: a reason is required", JSON.stringify(planScopeEdit("2027-01-10", "2027-Q1", null)) === '{"ok":false,"error":"reason_required"}' && JSON.stringify(planScopeEdit("2027-01-10", "2027-Q1", "too short")) === '{"ok":false,"error":"reason_required"}');
ok("after it starts: a reason of 10+ characters is accepted", JSON.stringify(planScopeEdit("2027-01-10", "2027-Q1", "  Customer left in January  ")) === '{"ok":true,"needsReason":true}');
ok("the first and last day of the quarter need a reason", !planScopeEdit("2027-01-01", "2027-Q1", null).ok && planScopeEdit("2027-03-31", "2027-Q1", "long enough reason").ok);
ok("a finished quarter is locked", JSON.stringify(planScopeEdit("2027-04-01", "2027-Q1", "long enough reason")) === '{"ok":false,"error":"locked"}');
ok("the December trial is current now (needs a reason); Q1 is free", !planScopeEdit("2026-12-09", "2026-12-trial", null).ok && planScopeEdit("2026-12-09", "2027-Q2", null).ok);
ok("an unknown quarter is rejected", JSON.stringify(planScopeEdit("2026-12-09", "2027-Q5", null)) === '{"ok":false,"error":"bad_quarter"}' && !planScopeEdit("2026-12-09", "2026-11", null).ok);
ok("the editor opens on the next quarter", defaultEditQuarter("2026-12-09") === "2027-Q1" && defaultEditQuarter("2027-01-05") === "2027-Q2" && defaultEditQuarter("2027-12-31") === "2028-Q1");
ok("quarter keys: next and previous", nextQuarterKey("2026-12-trial") === "2027-Q1" && nextQuarterKey("2027-Q4") === "2028-Q1" && previousQuarterKey("2027-Q1") === "2026-12-trial" && previousQuarterKey("2028-Q1") === "2027-Q4" && previousQuarterKey("2026-12-trial") === null);
ok("editable quarters: current and the next two", editableQuarters("2026-12-09").join() === "2026-12-trial,2027-Q1,2027-Q2" && editableQuarters("2027-02-01").join() === "2027-Q1,2027-Q2,2027-Q3");
ok("a measure period maps to its quarter", scopeQuarterOf("2026-12-31") === "2026-12-trial" && scopeQuarterOf("2027-03-31") === "2027-Q1" && scopeQuarterOf("2026-11-30") === null);

// missing table (migration 234 not applied) = everything counts
let threw: unknown = null;
try { raise({ code: "42P01", message: 'relation "performance_project_scope" does not exist' }, "performance_project_scope"); } catch (e) { threw = e; }
ok("a missing table surfaces as MeasureUnavailable", threw instanceof MeasureUnavailable);
const data = src("src/lib/scorecard/project-scope-data.ts");
ok("the loader turns that into no list", data.includes("instanceof MeasureUnavailable") && data.includes("NO_LIST") && data.includes("if (!quarter) return NO_LIST"));

// the loaders really use the list
const facts = src("src/lib/scorecard/measures/inbox-facts.ts");
ok("SLA facts: tag filter first, then the customer scope", facts.indexOf("withoutNonTickets(all)") > 0 && facts.indexOf("withinCustomerScope(notTest") > facts.indexOf("withoutNonTickets(all)"));
ok("facts honour opts.projectScope === false (escalation)", facts.includes("opts.projectScope === false ? null"));
ok("escalation opts out of the list and still reads unfiltered projects", src("src/lib/escalation/run.ts").includes("{ projectScope: false }") && src("src/lib/escalation/run.ts").includes("(await loadProjects()).values()"));
ok("the draw honours the quarter's list", src("src/lib/scorecard/spot-check-draw.ts").includes("loadProjects({ quarter: scopeQuarterOf(start) })"));
ok("First-pass and Rework (loadReviews) honour the list", src("src/lib/scorecard/measures/acceptance-data.ts").includes("loadProjects({ quarter: scopeQuarterOf(period.end) })"));
ok("attention queues stay unfiltered", src("src/lib/scorecard/decisions.ts").includes("loadProjects()") && src("src/lib/scorecard/measures/missing-outcomes.ts").includes("loadProjects()") && src("src/lib/scorecard/spot-check-describe.ts").includes("loadProjects()"));
ok("loadProjects applies the list only when asked", src("src/lib/scorecard/measures/data.ts").includes("countsProject(list, r.id)") && src("src/lib/scorecard/measures/data.ts").includes("opts: { quarter?: string | null } = {}"));

// the editor's logic
const P = (id: string, status: string, counts: boolean | null, name = id): ScopeProject => ({ id, name, display_id: `WRQ-${id}`, status, customer: "Acme", counts, set_at: null, reason: null });
const projects = [P("a", "active", true), P("b", "active", false), P("c", "completed", null), P("d", "on_hold", true)];
ok("a switch shows draft, then the row; no row in a list = off", effective(projects[0], true, {}) && !effective(projects[1], true, {}) && !effective(projects[2], true, {}) && effective(projects[1], true, { b: true }));
ok("with no list every switch starts on", projects.every((p) => effective(p, false, {})) && !effective(projects[0], false, { a: false }));
ok("a project with no row in a list is marked new", isNew(projects[2], true) && !isNew(projects[2], false) && !isNew(projects[0], true));
ok("with a list only real changes are sent", JSON.stringify(buildChanges(projects, true, { a: true, b: true, c: false })) === '[{"project_id":"b","counts":true}]');
ok("with no list saving sends every project", buildChanges(projects, false, { a: false }).length === 4 && buildChanges(projects, false, { a: false })[0].counts === false && buildChanges(projects, false, { a: false })[1].counts === true);
ok("Count all active", JSON.stringify(countAllActive(projects)) === '{"a":true,"b":true,"c":false,"d":false}');
ok("Copy from last quarter", JSON.stringify(copyFromPrevious(projects, ["a", "c"])) === '{"a":true,"b":false,"c":true,"d":false}');
ok("search and status filter", filterProjects(projects, "wrq-c", "all").map((p) => p.id).join() === "c" && filterProjects(projects, "", "active").length === 2 && filterProjects(projects, "acme", "on_hold").length === 1);
ok("reason and count line text", reasonOk("0123456789") && !reasonOk("   short  ") && countLine("Q1 2027", true, 3, 10) === "Counting 3 of 10 projects (Q1 2027)" && countLine("Q1 2027", false, 10, 10).startsWith("Counting all 10 projects"));

// access: the routes and the page
const guard = src("src/lib/scorecard/project-scope-guard.ts");
ok("guard: Team Performance gate, then admin / super_admin / pm only (never developer)", guard.includes("guardPerformance()") && guard.includes('["admin", "super_admin", "pm"]') && !guard.includes('"developer"'));
ok("only admins write", src("src/app/api/performance/project-scope/route.ts").includes("if (!guard.canEdit) return NextResponse.json({ error: \"Forbidden\" }, { status: 403 })"));
ok("the read-only page uses the performance gate and the reader check", src("src/app/(hub)/performance/project-scope/page.tsx").includes("requirePerformanceViewer()") && src("src/app/(hub)/performance/project-scope/page.tsx").includes("canReadProjectScope(viewer.role)"));
ok("the locked 593 files are untouched", !/ProjectScope|project-scope/.test(src("src/lib/scorecard/measures/ontime.ts") + src("src/lib/scorecard/ontime.ts") + src("src/app/(hub)/performance/_lib/measure-copy.ts")));

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
