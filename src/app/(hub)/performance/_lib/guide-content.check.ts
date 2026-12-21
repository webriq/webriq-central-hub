// Run: npx tsx "src/app/(hub)/performance/_lib/guide-content.check.ts"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SETTINGS_SECTIONS } from "../../settings/_sections";
import { MEASURES, MINIMUM_SCORE, SCORECARD_CACHE_SECONDS, TARGET_SCORE, WATCH_SCORE, PROVISIONAL_BUSINESS_DAYS } from "@/lib/scorecard/score";
import { ESCALATION_DATA_USED, ESCALATION_RULES } from "@/lib/scorecard/escalation";
import { MEASURE_COPY, MEASURE_TARGET_TEXT, NON_TICKET_TEXT } from "./measure-copy";
import { ONTIME_COUNTS_TICKETS } from "@/lib/scorecard/ontime";
import { DEFAULT_THRESHOLD, MOOD_LABEL, REASON_LABEL } from "@/lib/desk/triage";
import { KIND_LABEL, TICKET_KINDS } from "@/lib/desk/ticket-kind";
import { DESK_TICKET_STEPS, GUIDE, IMAGE_KEY_RE, PAGES_FOLLOW_SCOPE_TEXT, guideImageKeys, guideProblems, imagePath, stepAlt, type GuideWalkthrough } from "./guide-content";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };
// Task 639: find a step by a phrase it starts with or contains, never by position, so adding a step
// elsewhere in a walkthrough can't break the check. Fails with a clear message on zero or several matches.
const walk = (id: string) => { const x = GUIDE.find((g) => g.id === id); assert.ok(x, `walkthrough "${id}" is missing`); return x!; };
const stepWith = (id: string, phrase: string, atStart = false): string => {
  const hits = walk(id).steps.filter((s) => (atStart ? s.text.startsWith(phrase) : s.text.includes(phrase)));
  assert.equal(hits.length, 1, `walkthrough "${id}": expected exactly one step ${atStart ? "starting with" : "containing"} "${phrase}", found ${hits.length}`);
  return hits[0].text;
};
const w = (o: Partial<GuideWalkthrough> = {}): GuideWalkthrough => ({ id: "a", title: "A", steps: [{ text: "x", image: "a.one" }], ...o });

ok("the shipped content is valid", () => { assert.deepEqual(guideProblems(GUIDE), []); });
ok("the 14 walkthroughs are present, in order", () => {
  assert.equal(GUIDE.length, 14);
  assert.equal(GUIDE[0].title, "Open Team Performance");
  assert.equal(GUIDE[13].title, "Daily, weekly and monthly checklists");
  const si = GUIDE.findIndex((x) => x.id === "settings");
  assert.equal(GUIDE[si].title, "Admins: Settings");
  assert.equal(GUIDE[si + 1].id, "desk-settings");
  assert.equal(GUIDE[si + 1].title, "Admins: Desk settings");
});
ok("task 611: the desk-tickets walkthrough sits right after the Escalations page, one screenshot key per step", () => {
  const i = GUIDE.findIndex((x) => x.id === "escalations-page");
  const d = GUIDE[i + 1];
  assert.equal(d.id, "desk-tickets");
  assert.equal(d.title, "Desk tickets: not a ticket, AI triage, mood and missing info");
  assert.equal(d.steps, DESK_TICKET_STEPS);
  assert.deepEqual(d.steps.map((s) => s.image), [
    "desk-tickets.type", "desk-tickets.filtered", "desk-tickets.triage", "desk-tickets.mood", "desk-tickets.needs-info", "desk-tickets.ai-verdicts", "desk-tickets.digest",
  ]);
  for (const k of d.steps.map((s) => s.image!)) assert.ok(guideImageKeys().includes(k), k);
});
ok("task 611: the steps follow the triage code (kinds, threshold, never hidden, fail-open, mood alert)", () => {
  const [type, filtered, triage, mood, needsInfo, verdicts, digest] = DESK_TICKET_STEPS.map((s) => s.text);
  for (const k of TICKET_KINDS) assert.ok(type.includes(KIND_LABEL[k]), k);
  assert.ok(type.includes("SLA, On-time, escalation and the monthly spot-check draw") && type.includes("not deleted") && type.includes("back to Request"));
  assert.ok(filtered.includes("Filtered view") && filtered.includes("Type filter"));
  for (const m of ["Off", "Dry run", "Live"]) assert.ok(triage.includes(m), m);
  assert.ok(triage.includes(`${DEFAULT_THRESHOLD}%`), "threshold from the constant");
  assert.ok(triage.includes(`when the AI says ${REASON_LABEL.misdirected}`) && triage.includes("sender is WebriQ staff"), "neverHiddenBecause");
  assert.ok(triage.includes("doesn't answer in time") && triage.includes("stays a normal ticket"), "fail-open (AS_TODAY)");
  assert.ok(triage.includes("severity as its priority") && triage.includes('no "ticket created" email'), "routeTriage in Live");
  assert.ok(triage.includes("email or from StackShift"));
  assert.ok(mood.includes(`"${MOOD_LABEL.IRATE} client"`) && mood.includes(`${MOOD_LABEL.FRUSTRATED} on a High or Critical ticket`), "moodNeedsAlert");
  assert.ok(mood.includes("Client mood"));
  // Task 619: the needs-more-info step (618) is display only and names where it shows.
  assert.ok(triage.includes("needs to send more information"));
  assert.ok(needsInfo.includes("Needs more info") && needsInfo.includes('"Needs info" chip') && needsInfo.includes("never changes the ticket or replies"), "618 display only");
  assert.ok(verdicts.includes("AI verdicts view") && verdicts.includes("set its type to Request"));
  assert.ok(digest.includes("08:00 Manila") && digest.includes("Monday to Friday"));
  for (const sec of ["Kept as tickets (AI said not a ticket)", "AI unsure", "Hidden as not a ticket", "Corrected by staff", "Needs more info", "Mood alerts sent"]) assert.ok(digest.includes(sec), sec);
  assert.ok(digest.indexOf("Review two sections first") < digest.indexOf("Hidden as not a ticket"), "review Kept and Unsure first");
  const all = DESK_TICKET_STEPS.map((s) => s.text).join(" ");
  assert.equal(/Allen|Claude|Haiku|Sonnet|Opus|GPT|OpenRouter/i.test(all), false, "no names or model names");
});
ok("task 611: SLA (and On-time when it counts tickets) leaves out non-tickets", () => {
  for (const k of TICKET_KINDS) assert.ok(NON_TICKET_TEXT.includes(KIND_LABEL[k]), k);
  assert.ok(MEASURE_COPY.sla.dataUsed.includes(`Not counted: deleted tickets, ${NON_TICKET_TEXT} and test customers.`));
  assert.equal(MEASURE_COPY.ontime.dataUsed.includes(NON_TICKET_TEXT), ONTIME_COUNTS_TICKETS);
});
ok("task 611: checklists add the daily digest check and the weekly Filtered look", () => {
  const steps = GUIDE.find((x) => x.id === "checklists")!.steps;
  assert.ok(stepWith("checklists", "Every day (PMs", true).includes("08:00 AI triage digest"));
  assert.ok(stepWith("checklists", "Every week:", true).includes("Filtered view"));
  assert.ok(steps.every((s) => s.image === null));
});
ok("task 588: the score walkthrough sits right after the overview, text only", () => {
  const i = GUIDE.findIndex((x) => x.id === "overview");
  assert.equal(GUIDE[i + 1].id, "score");
  assert.equal(GUIDE[i + 1].title, "How the score is calculated");
  assert.ok(GUIDE[i + 1].steps.every((s) => s.image === null));
});
ok("task 588: the score walkthrough keeps its order: total, each measure in MEASURES order, periods, escalation", () => {
  const expected = [
    "The six measures' points are added",
    ...MEASURES.map((m) => `${m.label} · `),
    "If a measure has nothing to count",
    "Escalation levels don't change the score.",
  ];
  const steps = walk("score").steps;
  assert.equal(steps.length, expected.length, "score walkthrough step count");
  expected.forEach((phrase, i) => assert.ok(steps[i].text.startsWith(phrase), `score step ${i + 1} should start with "${phrase}", starts with "${steps[i].text.slice(0, 40)}"`));
});
ok("task 588: one step per measure, with its weight, target and how the points work", () => {
  const steps = GUIDE.find((x) => x.id === "score")!.steps;
  assert.equal(steps.length, 1 + MEASURES.length + 2);
  MEASURES.forEach((m) => {
    const t = stepWith("score", `${m.label} · `, true);
    assert.ok(t.startsWith(m.label), m.key);
    assert.ok(t.includes(`${m.weight} points`), m.key);
    assert.ok(t.toLowerCase().includes(MEASURE_TARGET_TEXT[m.key].toLowerCase()), m.key);
    assert.ok(t.includes(MEASURE_COPY[m.key].howPoints), m.key);
    assert.ok(t.includes(`Data used: ${MEASURE_COPY[m.key].dataUsed}`), m.key);
    assert.ok(MEASURE_COPY[m.key].dataUsed.includes("("), `${m.key}: table.column in parentheses`);
  });
  assert.equal(MEASURES.reduce((s, m) => s + m.weight, 0), 100);
});
ok("task 588: the total, periods and escalation steps name the constants", () => {
  const total = stepWith("score", "The six measures' points are added", true);
  for (const n of [TARGET_SCORE, WATCH_SCORE, MINIMUM_SCORE]) assert.ok(total.includes(String(n)), String(n));
  assert.ok(stepWith("score", "If a measure has nothing to count", true).includes(`${PROVISIONAL_BUSINESS_DAYS} business days`));
  const esc = stepWith("score", "Escalation levels don't change the score.", true);
  for (const r of ESCALATION_RULES) assert.ok(esc.includes(r.guide), r.level);
  assert.ok(esc.includes("2 business days") && esc.includes("1 business day") && esc.includes("2 hours"));
  assert.ok(esc.includes("alerted once"));
  assert.ok(esc.includes(`Data used: ${ESCALATION_DATA_USED}`));
  assert.ok(total.includes(`every ${SCORECARD_CACHE_SECONDS / 60} minutes`) && total.includes("daily snapshot"));
});
ok("task 588: the escalation walkthrough no longer restates the level rules", () => {
  const t = stepWith("escalation", "You're told in the bell", true);
  assert.ok(t.includes("How the score is calculated"));
  assert.equal(/business days?|2 hours/.test(t), false);
});
ok("image keys: unique, well formed, mapped to <key>.png", () => {
  const keys = guideImageKeys();
  assert.equal(new Set(keys).size, keys.length);
  for (const k of keys) assert.ok(IMAGE_KEY_RE.test(k), k);
  assert.equal(imagePath("overview.score"), "overview.score.png");
});
ok("key regex rejects traversal and odd names", () => {
  for (const bad of ["../x.y", "a/b.c", "A.b", "a.b.c", "a", ".a.b", "a..b", "a.b.png", "a b.c", "a.b-", "a_b.c", ""]) assert.equal(IMAGE_KEY_RE.test(bad), false, bad);
  for (const good of ["a.b", "spot-check.review", "x1.y2-z3"]) assert.equal(IMAGE_KEY_RE.test(good), true, good);
});
ok("validation catches each problem", () => {
  assert.deepEqual(guideProblems([w()]), []);
  assert.match(guideProblems([w(), w()]).join("|"), /duplicate walkthrough id "a"/);
  assert.match(guideProblems([w({ steps: [{ text: " ", image: "a.one" }] })]).join("|"), /no text/);
  assert.match(guideProblems([w({ steps: [] })]).join("|"), /no steps/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "b.one" }] })]).join("|"), /must start with "a\."/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "A.one" }] })]).join("|"), /malformed/);
  assert.match(guideProblems([w({ steps: [{ text: "x", image: "a.one" }, { text: "y", image: "a.one" }] })]).join("|"), /duplicate image key/);
  assert.match(guideProblems([w({ id: "Bad id" })]).join("|"), /not lowercase/);
  assert.match(guideProblems([w({ title: "" })]).join("|"), /no title/);
  assert.deepEqual(guideProblems([w({ steps: [{ text: "x", image: null }] })]), []);
});
ok("alt text names the walkthrough and step, and is capped", () => {
  assert.equal(stepAlt({ title: "Read the Overview" }, 1, "Look at the score"), "Read the Overview, step 2: Look at the score");
  assert.equal(stepAlt({ title: "T" }, 0, "x".repeat(500)).length, 200);
});
ok("task 612: pages show counted projects only; alerts and chips still cover every project", () => {
  const all = GUIDE.flatMap((w) => w.steps.map((s) => s.text)).join(" ");
  assert.equal(all.includes("Escalation alerts are not affected"), false);
  const settings = stepWith("settings", "Projects that count (Settings", true);
  assert.ok(settings.includes(PAGES_FOLLOW_SCOPE_TEXT));
  assert.ok(PAGES_FOLLOW_SCOPE_TEXT.includes("risk chips") && PAGES_FOLLOW_SCOPE_TEXT.includes("every project"));
  const esc = stepWith("escalations-page", "Team Performance › Escalations lists the escalated items that count", true);
  assert.ok(esc.includes("tasks on counted projects") && esc.includes("no customer") && esc.includes("projects that don't count"));
});
ok("task 649: the Settings steps name the six Desk recipient roles and the Mood alerts picker", () => {
  const roles = ["Assignees", "Assigned PMs", "Project owner PM", "All PMs", "All developers", "All admins"];
  const tc = stepWith("desk-settings", "Ticket check (Settings", true);
  const reminder = stepWith("desk-settings", "Desk reminder (Settings", true);
  for (const r of roles) { assert.ok(tc.includes(r), `ticket check: ${r}`); assert.ok(reminder.includes(r), `reminder: ${r}`); }
  assert.equal(tc.includes("Project PMs"), false, "the old Ticket check wording is gone");
  assert.ok(tc.includes("named people") && reminder.includes("named people"));
  assert.ok(reminder.includes("staff who replied in the thread") && reminder.includes("owner of the customer's projects"));
  assert.equal(reminder.includes("Everyone chosen gets the same full list"), false, "per-person lists");
  const overview = stepWith("desk-settings", "Desk triage (Settings", true);
  assert.ok(overview.includes("Mood alerts go to") && overview.includes("phone push") && overview.includes("without Desk › Inbox access"));
  const digest = DESK_TICKET_STEPS.map((s) => s.text).find((t) => t.includes("AI triage digest arrives"))!;
  assert.ok(digest.includes("Settings › Desk triage") && digest.includes("all admins and all PMs") && digest.includes("only their own tickets") && digest.includes("only in the full digest"));
  assert.equal(digest.includes("for admins and PMs at 08:00"), false, "the old fixed audience is gone");
  assert.equal(digest.includes("Assignees and PMs get"), false, "All PMs get the full digest, so the scoped roles are named");
  assert.ok(digest.includes("Assigned PMs and Project owner PMs get a digest of only their own tickets") && digest.includes("all PMs, all developers and named people get the full one") && digest.includes("tickets with no customer") && digest.includes("check that the people alerted"));
  assert.equal(tc.includes("the PM roles") || reminder.includes("the PM roles"), false, "no PM-roles shorthand");
  assert.ok(DESK_TICKET_STEPS[3].text.includes("Settings › Desk triage"), "mood chip step points to the picker");
  assert.ok(DESK_TICKET_STEPS[3].text.includes('"Alert about upset clients"') && !DESK_TICKET_STEPS[3].text.includes("Alert PMs about"), "the switch label matches Settings (PR3 rename)");
});
ok("task 651: every quoted label in the Settings steps matches the Settings UI source, and the structure is complete", () => {
  const read = (f: string) => readFileSync(resolve(process.cwd(), f), "utf8").replace(/&apos;|&lsquo;|&rsquo;|[‘’]/g, "'").replace(/[“”]/g, '"');
  const S = "src/app/(hub)/settings/";
  const sources: Record<string, [string, string[]]> = {
    "Test data (Settings": ["settings", [S + "_settings-fields.tsx"]],
    "Role permissions (Settings": ["settings", [S + "_role-permissions.tsx"]],
    "Escalation (Settings": ["settings", [S + "_escalation-rules.tsx"]],
    "Projects that count (Settings": ["settings", ["src/app/(hub)/performance/_components/project-scope-editor.tsx"]],
    "Desk triage (Settings": ["desk-settings", [S + "_desk-triage.tsx", S + "_desk-triage-alerts.tsx", S + "_desk-triage-digest.tsx"]],
    "Ticket check (Settings": ["desk-settings", [S + "_ticket-check.tsx"]],
    "Desk reminder (Settings": ["desk-settings", [S + "_desk-due-today.tsx"]],
    "SLA deadlines (Settings": ["desk-settings", [S + "_sla-deadlines.tsx"]],
    "AI reply (Settings": ["desk-settings", [S + "_desk-reply.tsx"]],
    "StackShift tools (Settings": ["desk-settings", [S + "page.tsx"]],
  };
  const NOT_UI = new Set(["saved", "Needs migration", "no PM"]); // plain wording in quotes, not a label
  for (const [start, [wid, files]] of Object.entries(sources)) {
    const text = stepWith(wid, start, true);
    const src = files.map(read).join("\n");
    const quoted = [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((q) => !NOT_UI.has(q));
    assert.ok(quoted.length > 0, `${start}: quotes at least one label`);
    for (const q of quoted) assert.ok(src.includes(q), `${start}: "${q}" is not in the UI source`);
  }
  // the section names in the overview are the sidebar's, in order
  const overview = walk("settings").steps[0].text;
  const labels = SETTINGS_SECTIONS.map((x) => x.label);
  let at = overview.indexOf(labels[0]);
  assert.ok(at >= 0, "first section named");
  for (const l of labels.slice(1)) { const i = overview.indexOf(l, at); assert.ok(i > at, `section "${l}" in sidebar order`); at = i; }
  // every section has its entry; the escalation levels are the code's; the retired wording is gone
  const all = [...walk("settings").steps, ...walk("desk-settings").steps].map((x) => x.text).join(" ");
  for (const r of ESCALATION_RULES) assert.ok(stepWith("settings", "Escalation (Settings", true).includes(r.label), r.label);
  assert.equal(/Project PMs|alerts PMs|only groups push|Settings → /.test(all), false, "retired wording");
  assert.ok(!/Alert PMs about/.test(all));
  assert.ok(stepWith("desk-settings", "Desk triage (Settings", true).includes("Everyone picked gets the bell, an email and a phone push, so a whole-group role pushes to the whole group."));
  assert.ok(stepWith("desk-settings", "Count a ticket as Met", true).includes("it is on the SLA page, not in Settings"));
  assert.ok(stepWith("settings", "Admins only, except Test data", true).includes("Needs migration"));
  assert.equal(walk("desk-settings").steps.at(-1)!.text.startsWith("Count a ticket as Met"), true);
  assert.equal(readFileSync(resolve(process.cwd(), S + "_sections.ts"), "utf8").includes("alerts PMs"), false, "desk-triage section description");
  assert.ok(read(S + "_desk-triage-alerts.tsx").includes("Everyone picked gets a phone push, so a whole-group role pushes to the whole group."));
  assert.deepEqual(walk("settings").steps.map((x) => x.image), ["settings.sidebar", null, "settings.permissions", "settings.escalation", null], "Settings image keys (escalation kept)");
  assert.equal(stepWith("desk-settings", "Desk triage (Settings", true) !== "" && walk("desk-settings").steps.find((x) => x.text.startsWith("Desk triage (Settings"))!.image, "desk-settings.triage", "the Desk triage shot (a key starts with its walkthrough id)");
  assert.ok(stepWith("desk-settings", "Desk reminder (Settings", true).includes("It starts Off with nobody picked."), "Desk reminder default");
});
console.log(`${n} ok`);
