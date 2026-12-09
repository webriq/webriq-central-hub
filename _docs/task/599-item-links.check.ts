// Task 599 — item links never come out null while the project has a link. Run with `npx tsx _docs/task/599-item-links.check.ts`.
import { readFileSync } from "node:fs";
import { buildChecklistHref, buildItemHref, buildItemHrefOrProject, buildProjectHref } from "../../src/lib/projects/deep-links";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const src = (p: string) => readFileSync(p, "utf8");

const v2 = buildProjectHref({ projectDisplayId: "PRJ-0042", isLegacy: false });
const legacy = buildProjectHref({ projectDisplayId: "PRJ-0007", isLegacy: true });
ok("project links", v2 === "/projects/v2/PRJ-0042" && legacy === "/projects/legacy/PRJ-0007");

// a checklist item (no display id) gets the programme link
ok("checklist item: Checklist tab of the onboarding workspace", buildChecklistHref(v2, false) === "/projects/v2/PRJ-0042/onboarding-workspace?tab=checklist");
ok("checklist item on a legacy project: the project page (no workspace there)", buildChecklistHref(legacy, true) === legacy);
ok("checklist item without a project link stays null", buildChecklistHref(null, false) === null);

// a task with a display id keeps its task link
ok("task with a display id keeps its task link", buildItemHrefOrProject(v2, "task", "T-12") === "/projects/v2/PRJ-0042/tasks/T-12");
ok("ticket with a display id keeps its ticket link", buildItemHrefOrProject(v2, "ticket", "TK-3") === "/projects/v2/PRJ-0042/tickets/TK-3");
ok("same link as before for an item that had one", buildItemHrefOrProject(v2, "task", "T-12") === buildItemHref(v2, "task", "T-12"));

// no display id: the project link instead of null
ok("task without a display id falls back to the project link", buildItemHrefOrProject(v2, "task", null) === v2);
ok("no project link: still null (nothing to link to)", buildItemHrefOrProject(null, "task", "T-12") === null);

// wiring
const ontime = src("src/lib/scorecard/measures/ontime.ts");
ok("On-time: the Phase 1 checklist branch uses the checklist link and keeps its note", /outcome_note: noHistory \? `Phase 1 checklist; \$\{NO_HISTORY\}` : "Phase 1 checklist", exception_id, href: checklistHref\(p\)/.test(ontime));
const data = src("src/lib/scorecard/measures/data.ts");
ok("taskHref goes through the fallback", /export function taskHref[\s\S]*?itemHref\(p, "task", displayId\)/.test(data));
ok("review and missing-outcome rows use the fallback", src("src/lib/scorecard/measures/acceptance-data.ts").includes("itemHref(p, r.entity_type, e.display_id)") && src("src/lib/scorecard/measures/missing-outcomes.ts").includes("itemHref(p,"));

console.log(fails === 0 ? "all ok" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
