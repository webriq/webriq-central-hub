// Task 602 — On-time leaves Desk tickets out (they are scored in SLA). Run with `npx tsx _docs/task/602-ontime-no-tickets.check.ts`.
// The behaviour itself (no ticket row, good/total without tickets, tasks and checklist rows unchanged) is asserted by
// src/lib/scorecard/measures/loaders.check.ts against the in-memory stand-in; this file pins the switch, the wiring and the text.
import { readFileSync } from "node:fs";
import { MEASURE_COPY } from "../../src/app/(hub)/performance/_lib/measure-copy";
import { ONTIME_COUNTS_PROGRAMME_DELIVERABLES, ONTIME_COUNTS_TICKETS } from "../../src/lib/scorecard/ontime";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const src = (p: string) => readFileSync(p, "utf8");

ok("the switch is off (Allen 2026-12-09) and the 593 deliverables switch is unchanged", ONTIME_COUNTS_TICKETS === false && ONTIME_COUNTS_PROGRAMME_DELIVERABLES === false);

const ontime = src("src/lib/scorecard/measures/ontime.ts");
ok("the ticket loop runs only when the switch is on (flip it and the same loop brings tickets back)", ontime.includes("for (const t of ONTIME_COUNTS_TICKETS ? await (sharedFacts ?? loadTicketFacts(period, now)) : [])"));
ok("the ticket row code is intact behind the switch (verdict, 600 note, 601 override)", ontime.includes('add({ type: "ticket"') && ontime.includes("ontimeVerdictWith(") && ontime.includes("TRIAL_RESOLUTION_NOTE") && ontime.includes("overrideNote(t.override)"));
ok("only the ticket loop is behind the switch (tasks and Phase 1 checklist rows are not)", (ontime.match(/ONTIME_COUNTS_TICKETS \?/g) ?? []).length === 1);

const sla = src("src/lib/scorecard/measures/sla.ts");
ok("SLA does not read the switch and still uses the shared facts, the 600 note and the 601 override", !sla.includes("ONTIME_COUNTS_TICKETS") && sla.includes("sharedFacts ?? loadTicketFacts") && sla.includes("TRIAL_RESOLUTION_NOTE") && sla.includes("overrideNote(t.override)"));

const route = src("src/app/api/performance/measures/[key]/route.ts");
ok("the override control is offered on On-time only if tickets are counted there", route.includes('(measure.key === "sla" || (measure.key === "ontime" && ONTIME_COUNTS_TICKETS))'));

const copy = src("src/app/(hub)/performance/_lib/measure-copy.ts");
ok("measure copy follows the switch (counts line, delivery sentence, data-used line, trial sentence)", (copy.match(/ONTIME_COUNTS_TICKETS/g) ?? []).length >= 5 && copy.includes("Desk tickets are scored in SLA") && copy.includes("SLA scores them"));
const guide = src("src/app/(hub)/performance/_lib/guide-content.ts");
ok("the guide's override step names the SLA page only", guide.includes("on the SLA page an admin can open Count as Met") && !guide.includes("SLA and On-time pages"));
const on = MEASURE_COPY.ontime;
ok("the rendered On-time copy says no ticket is counted and points to SLA", !on.counts.includes("ticket is closed") && on.counts.includes("scored in SLA") && !on.dataUsed.includes("Closed for a ticket") && on.dataUsed.includes("Desk tickets are not counted here") && !on.dataUsed.includes("last reply"));
ok("the SLA copy keeps the trial sentence", MEASURE_COPY.sla.dataUsed.includes("last reply from us"));

console.log(fails === 0 ? "all ok" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
