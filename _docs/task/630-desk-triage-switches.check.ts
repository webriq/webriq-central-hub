// Task 630 — Desk triage switches (AI sets the priority, Alert PMs about upset clients): checks A–E of the plan. Run with
// `node_modules/.bin/tsx _docs/task/630-desk-triage-switches.check.ts`. No database and no model call: routing and the settings read are pure, the
// StackShift after-insert triage runs with fakes, and the source blocks read the files for what lives outside the pure modules.
import { readFileSync } from "node:fs";
import {
  MOODS, SEVERITIES, TRIAGE_MODES, TRIAGE_REASONS, REASON_TO_KIND, isSwitchColumnMissing, moodNeedsAlert, neverHiddenBecause, parseSwitch, readTriageSettingsRow,
  routeTriage, thresholdDecision, type Mood, type Triage, type TriageMode, type TriageReason, type TriageRoute, type Severity,
} from "../../src/lib/desk/triage";
import { keepsAiPriority, triageStoredTicket, type StoredTriageDeps } from "../../src/lib/desk/triage-stackshift";
import type { ThreadTriage } from "../../src/lib/desk/triage-server";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const read = (p: string) => readFileSync(`${__dirname}/../../${p}`, "utf8");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── The routing as it was before 630 (copied verbatim from 596/609), the reference for check A ───────────────────────────────────────────
// Before 630 the StackShift path wrote the priority exactly when `applied` was true, so the reference carries setsPriority = applied.
const AS_TODAY: TriageRoute = { priority: "normal", kind: null, notifyCustomer: true, alert: false, applied: false, setsPriority: false };
function routeBefore630(t: Triage | null, mode: TriageMode, threshold: number, senderIsStaff: boolean): TriageRoute {
  if (mode !== "live" || !t) return AS_TODAY;
  if (neverHiddenBecause(t, senderIsStaff)) return AS_TODAY;
  if (t.ticket === "TICKET") {
    return { priority: (t.severity ?? "NORMAL").toLowerCase() as TriageRoute["priority"], kind: null, notifyCustomer: true, alert: moodNeedsAlert(t), applied: true, setsPriority: true };
  }
  if (t.reason && t.confidence >= threshold) return { priority: "normal", kind: REASON_TO_KIND[t.reason], notifyCustomer: false, alert: false, applied: true, setsPriority: true };
  return AS_TODAY;
}

const mk = (o: Partial<Triage>): Triage => ({ ticket: "TICKET", reason: null, severity: "NORMAL", mood: "NEUTRAL", confidence: 90, evidence: { ticket: "", severity: "", mood: "", ok: { ticket: true, severity: true, mood: true } }, ...o }) as Triage;

// Every answer the model can give: tickets × severity (incl. null) × mood, non-tickets × reason × confidence around the threshold.
const answers: (Triage | null)[] = [null];
for (const severity of [...SEVERITIES, null] as (Severity | null)[]) for (const mood of MOODS as readonly Mood[]) answers.push(mk({ ticket: "TICKET", severity, mood }));
for (const reason of TRIAGE_REASONS as readonly TriageReason[]) for (const confidence of [0, 79, 80, 81, 100]) for (const mood of MOODS as readonly Mood[]) answers.push(mk({ ticket: "NON_TICKET", reason, severity: null, mood, confidence }));
answers.push(mk({ ticket: "NON_TICKET", reason: null, severity: null, confidence: 99 }));

async function main(): Promise<void> {
// ── A. Both switches on: routing identical to today for every verdict, severity, mood, mode, threshold and sender ─────────────────────
{
  let cases = 0, diffs = 0;
  for (const t of answers) for (const mode of TRIAGE_MODES) for (const threshold of [50, 80, 100]) for (const staff of [false, true]) {
    const before = routeBefore630(t, mode, threshold, staff);
    for (const opts of [{ senderIsStaff: staff }, { senderIsStaff: staff, aiPriority: true, moodAlerts: true }]) {
      cases++;
      if (!same(routeTriage(t, mode, threshold, opts), before)) diffs++;
    }
    cases++;
    if (staff === false && !same(routeTriage(t, mode, threshold), routeBefore630(t, mode, threshold, false))) diffs++;
  }
  ok(`A: ${cases} combinations: routeTriage with both switches on (explicit, or the defaults) equals the pre-630 routing, including whether the StackShift path would write the priority (setsPriority = applied)`, diffs === 0 && cases > 1000);
  ok("A: a missing / null / non-boolean stored value counts as on (never turns a Live part off)", parseSwitch(undefined) && parseSwitch(null) && parseSwitch("x") && parseSwitch(true) && !parseSwitch(false));
}

// ── B. AI priority off ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  let badEmail = 0, badOther = 0;
  for (const t of answers) for (const mode of TRIAGE_MODES) for (const staff of [false, true]) {
    const on = routeTriage(t, mode, 80, { senderIsStaff: staff });
    const off = routeTriage(t, mode, 80, { senderIsStaff: staff, aiPriority: false });
    if (t?.ticket === "TICKET" && mode === "live" && !neverHiddenBecause(t, staff)) {
      if (!(off.priority === "normal" && off.applied === false && off.kind === null && off.notifyCustomer === true && off.alert === on.alert)) badEmail++;
    } else if (t?.ticket === "NON_TICKET" && mode === "live" && off.applied) {
      // a filtered non-ticket: tag, no confirmation and applied:true stay; only the priority write goes
      if (!(same({ ...off, setsPriority: true }, on) && off.setsPriority === false && on.setsPriority === true && off.kind !== null && off.notifyCustomer === false)) badOther++;
    } else if (!same(on, off)) badOther++;
  }
  ok("B: live TICKET with the switch off → priority normal, applied false, no tag, confirmation sent, alert unchanged", badEmail === 0);
  ok("B: a filtered non-ticket with the switch off: tag, no confirmation and applied:true as today; only setsPriority goes false", badOther === 0);
  ok("B: everything else (off, dry run, never-hidden, unsure non-ticket, no answer) routes the same with the switch off", answers.some((t) => t?.ticket === "NON_TICKET") && TRIAGE_MODES.every((m) => m === "live" || same(routeTriage(answers[1], m, 80, { aiPriority: false }), routeTriage(answers[1], m, 80))));
  ok("B: with it on, a CRITICAL ticket is critical and applied (today)", (() => { const r = routeTriage(mk({ severity: "CRITICAL" }), "live"); return r.priority === "critical" && r.applied; })());

  // StackShift: the help desk's own priority must survive triage and re-polls.
  const run = async (route: TriageRoute, triage: Triage | null = mk({ severity: "CRITICAL", mood: "IRATE" })) => {
    const calls: string[] = [];
    const thread = { mode: "live", triage, route, model: "m", skipped: null, log: null, customerId: null } as ThreadTriage;
    const deps: StoredTriageDeps = {
      alreadyTriaged: async () => false, classify: async () => thread, log: async () => { calls.push("log"); },
      record: async (_id, t) => { calls.push(`record:applied=${t.route.applied}`); }, setPriority: async (_id, p) => { calls.push(`setPriority:${p}`); },
      alert: async (_id, t) => { calls.push(`alert:${t.route.alert}`); },
    };
    const skipped = await triageStoredTicket(deps, { inboxId: "i1", ticketNumber: 1, subject: "s", requesterEmail: "a@b.c", customerId: null, openingHtml: "<p>x</p>" }, null);
    return { calls, skipped };
  };
  const onRoute = routeTriage(mk({ severity: "CRITICAL", mood: "IRATE" }), "live", 80, { aiPriority: true });
  const offRoute = routeTriage(mk({ severity: "CRITICAL", mood: "IRATE" }), "live", 80, { aiPriority: false });
  const rOn = await run(onRoute);
  const rOff = await run(offRoute);
  ok("B: StackShift, switch on: the AI priority is written (critical) and the answer is stored applied", rOn.calls.includes("setPriority:critical") && rOn.calls.includes("record:applied=true"));
  ok("B: StackShift, switch off: setPriority is never called (the help desk's priority is not overwritten with normal)", !rOff.calls.some((c) => c.startsWith("setPriority")));
  ok("B: StackShift, switch off: the answer is still stored (applied false) and the mood alert still runs", rOff.calls.includes("record:applied=false") && rOff.calls.includes("alert:true"));
  const spam = mk({ ticket: "NON_TICKET", reason: "spam", severity: null, mood: "NEUTRAL", confidence: 95 });
  const fOn = await run(routeTriage(spam, "live", 80, { aiPriority: true }), spam);
  const fOff = await run(routeTriage(spam, "live", 80, { aiPriority: false }), spam);
  ok("B: StackShift filtered non-ticket, switch on: Normal is written and the answer stored applied (today)", fOn.calls.includes("setPriority:normal") && fOn.calls.includes("record:applied=true"));
  ok("B: StackShift filtered non-ticket, switch off: stored applied (the tag is written by recordTriage from route.kind) but setPriority is not called", fOff.calls.includes("record:applied=true") && !fOff.calls.some((c) => c.startsWith("setPriority")) && routeTriage(spam, "live", 80, { aiPriority: false }).kind === "spam");
  ok("B: re-poll: the stored applied=false does not freeze the priority (keepsAiPriority false), applied=true still does", !keepsAiPriority(offRoute.applied) && keepsAiPriority(onRoute.applied));
}

// ── C. Mood alerts off ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const irate = mk({ severity: "NORMAL", mood: "IRATE" });
  const frustratedHigh = mk({ severity: "HIGH", mood: "FRUSTRATED" });
  const calm = mk({ mood: "NEUTRAL" });
  ok("C: alerts on: IRATE and FRUSTRATED+HIGH alert (today); NEUTRAL does not", routeTriage(irate, "live").alert && routeTriage(frustratedHigh, "live").alert && !routeTriage(calm, "live").alert);
  ok("C: alerts off: no alert for either upset case, in every combination with the priority switch", [true, false].every((p) => !routeTriage(irate, "live", 80, { moodAlerts: false, aiPriority: p }).alert && !routeTriage(frustratedHigh, "live", 80, { moodAlerts: false, aiPriority: p }).alert));
  const offOnly = routeTriage(irate, "live", 80, { moodAlerts: false });
  ok("C: alerts off changes nothing else (priority, tag, confirmation, applied as today)", same({ ...offOnly, alert: true }, routeTriage(irate, "live")));
  ok("C: would_alert is still 'would full Live have alerted': the poll stores routeTriage(triage, \"live\").alert with no switches", read("src/lib/desk/triage-server.ts").includes('would_alert: routeTriage(t.triage, "live").alert,'));
  ok("C: alertMood returns before it claims alerted_at or notifies when route.alert is false", /export async function alertMood[\s\S]*?\n  if \(!t\.route\.alert \|\| !t\.triage\) return;\n  try \{\n    const \{ data: claimed/.test(read("src/lib/desk/triage-server.ts")));
  // with alerts off the route never asks for one, so the real alertMood claim / notification / email path is unreachable (previous line)
  ok("C: the StackShift path hands alertMood the switched-off route (alert:false)", await (async () => {
    let seen: boolean | null = null;
    const thread = { mode: "live", triage: irate, route: routeTriage(irate, "live", 80, { moodAlerts: false }), model: null, skipped: null, log: null, customerId: null } as ThreadTriage;
    await triageStoredTicket({ alreadyTriaged: async () => false, classify: async () => thread, log: async () => {}, record: async () => {}, setPriority: async () => {}, alert: async (_i, t) => { seen = t.route.alert; } },
      { inboxId: "i", ticketNumber: 1, subject: "s", requesterEmail: null, customerId: null, openingHtml: "x" }, null);
    return seen === false;
  })());
}

// ── D. Filtering is the same in all four switch combinations ─────────────────────────────────────────────────────────────────────────────
{
  let bad = 0, n = 0;
  for (const t of answers) for (const staff of [false, true]) for (const threshold of [50, 80, 100]) {
    const ref = routeTriage(t, "live", threshold, { senderIsStaff: staff });
    for (const aiPriority of [true, false]) for (const moodAlerts of [true, false]) {
      const r = routeTriage(t, "live", threshold, { senderIsStaff: staff, aiPriority, moodAlerts });
      n++;
      if (r.kind !== ref.kind || r.notifyCustomer !== ref.notifyCustomer) bad++; // the filtering part: the tag and the sender confirmation
      if (t && t.ticket === "NON_TICKET" && !same({ ...r, setsPriority: ref.setsPriority }, ref)) bad++; // non-ticket routing is untouched by either switch (only the priority write follows the priority one)
    }
  }
  ok(`D: ${n} combinations: tag and customer confirmation never depend on the switches; a non-ticket's route differs only in setsPriority`, bad === 0 && n > 1000);
}

// ── E. Columns missing: Live keeps working, mode and threshold still save ──────────────────────────────────────────────────────────────────
{
  const reads: string[] = [];
  const fake = (full: { data?: unknown; error?: unknown }, old: { data?: unknown; error?: unknown }) => async (cols: string) => {
    reads.push(cols);
    const r = cols.includes("ai_priority") ? full : old;
    return { data: r.data ?? null, error: r.error ?? null };
  };
  const live = { mode: "live", nonticket_threshold: 85 };
  const e42703 = { code: "42703", message: "column desk_triage_settings.ai_priority does not exist" };

  const a = await readTriageSettingsRow(fake({ data: { ...live, ai_priority: false, mood_alerts: true } }, { data: live }));
  ok("E: columns present: both read, switchesReady", a.switchesReady && a.error === null && a.row?.ai_priority === false && a.row?.mood_alerts === true && reads.length === 1);

  reads.length = 0;
  const b = await readTriageSettingsRow(fake({ error: e42703 }, { data: live }));
  ok("E: 42703 on the new columns → re-read the OLD columns: mode and threshold intact, no error, switchesReady false", b.error === null && !b.switchesReady && b.row?.mode === "live" && b.row?.nonticket_threshold === 85 && reads.length === 2 && !reads[1].includes("ai_priority"));
  ok("E: …and the missing switch values count as on (Live is NOT turned off)", parseSwitch(b.row?.ai_priority) && parseSwitch(b.row?.mood_alerts));
  const c = await readTriageSettingsRow(fake({ error: { code: "PGRST204", message: "Could not find the 'ai_priority' column of 'desk_triage_settings' in the schema cache" } }, { data: live }));
  ok("E: PGRST204 (schema cache) is treated the same", c.error === null && c.row?.mode === "live" && !c.switchesReady);
  ok("E: a missing-column error is recognised only for the switch columns", isSwitchColumnMissing(e42703) && !isSwitchColumnMissing({ code: "42P01", message: 'relation "desk_triage_settings" does not exist' }) && !isSwitchColumnMissing({ code: "57014", message: "timeout" }) && !isSwitchColumnMissing(null));

  reads.length = 0;
  const d = await readTriageSettingsRow(fake({ error: { code: "57014", message: "canceled" } }, { data: live }));
  ok("E: any other failure is returned as an error (callers keep today's behaviour: triage off), no second read", d.error !== null && d.row === null && reads.length === 1);
  const f = await readTriageSettingsRow(fake({ error: { code: "42P01", message: "relation does not exist" } }, { data: live }));
  ok("E: migration 235 missing (42P01) is an error, not a re-read", f.error !== null);
  const g = await readTriageSettingsRow(fake({ error: e42703 }, { error: { code: "XX000", message: "boom" } }));
  ok("E: the old-columns re-read failing is an error too (triage off)", g.error !== null);
  const h = await readTriageSettingsRow(fake({ data: null }, { data: null }));
  ok("E: no row at all is not an error (callers default: off, 80, both on)", h.error === null && h.row === null);

  const server = read("src/lib/desk/triage-server.ts");
  ok("E: loadTriageSettings reads through readTriageSettingsRow and maps the switches with parseSwitch", server.includes("readTriageSettingsRow(") && server.includes("aiPriority: parseSwitch(r.ai_priority)") && server.includes("moodAlerts: parseSwitch(r.mood_alerts)"));
  const page = read("src/app/(hub)/settings/page.tsx");
  ok("E: the Settings page reads through the same function and passes switchesReady", page.includes("readTriageSettingsRow(") && page.includes("switchesReady={triage.switchesReady}"));
  const route = read("src/app/api/v2/settings/desk-triage/route.ts");
  ok("E: PATCH takes ai_priority / mood_alerts as booleans only (400 otherwise) and maps a missing column to 409 not_migrated", route.includes('typeof body[key] !== "boolean"') && route.includes("status: 400") && route.includes("triageWriteFailure(error"));
  ok("E: PATCH still saves mode and threshold on their own (they are separate keys in the same patch)", route.includes("patch.mode = body.mode as TriageMode") && route.includes("patch.nonticket_threshold = n"));
}

// ── G-follow-up. The threshold box: compare with the LAST SAVED value, undo to it, one change = one request ────────────────────────────────
{
  const d = (t: string, saved: number) => JSON.stringify(thresholdDecision(t, saved));
  ok("threshold: unchanged text sends nothing", d("80", 80) === '{"action":"none"}');
  ok("threshold: a new value is sent and undoes to the saved one", d("85", 80) === '{"action":"save","value":85,"undoTo":80}');
  // The reported bug: load at 80, save 85, then type 80 again. The saved value is now 85, so 80 IS a change.
  ok("threshold: after saving 85 (saved = 85), typing 80 again is sent (was: nothing sent, the database stayed at 85)", d("80", 85) === '{"action":"save","value":80,"undoTo":85}');
  ok("threshold: and typing 85 again after that is a no-op", d("85", 85) === '{"action":"none"}');
  ok("threshold: undo target after a failed save is the last saved value, not the value the page loaded with", (() => {
    let saved = 80; const log: string[] = [];
    const run = (text: string, success: boolean) => { const r = thresholdDecision(text, saved); if (r.action !== "save") { log.push(r.action); return; } if (success) { saved = r.value; log.push(`saved ${r.value}`); } else log.push(`undo ${r.undoTo}`); };
    run("85", true); run("90", false); run("80", true); run("80", true);
    return log.join(",") === "saved 85,undo 85,saved 80,none";
  })());
  ok("threshold: invalid text (empty, 49, 101, 85.5, abc) is rejected, 50 and 100 accepted", ["", "  ", "49", "101", "85.5", "abc"].every((t) => thresholdDecision(t, 80).action === "invalid") && thresholdDecision("50", 80).action === "save" && thresholdDecision("100", 80).action === "save");
  const ui = read("src/app/(hub)/settings/_desk-triage.tsx");
  ok("threshold: the box uses the decision, the last-saved state, and one in-flight guard that Enter and blur share", ui.includes("thresholdDecision(textRef.current, savedRef.current)") && ui.includes("savedRef.current = d.value;") && ui.includes("if (inFlight.current) {") && !ui.includes("n === initial.threshold"));
  ok("threshold: the box is not disabled while saving (focus stays after Enter); it is read-only and aria-busy during ANY save (busy)", ui.includes("readOnly={busy}") && ui.includes("aria-busy={busy}") && ui.includes("disabled={!migrated}"));
  ok("refresh: router.refresh() runs once, only after a successful save (not on failure, not in the API route), and the state lives in useState so a refresh resets nothing being typed", (() => {
    const ok2 = /\} else \{\n        onSaved\?\.\(\);[\s\S]*?router\.refresh\(\);\n      \}/.test(ui);
    return ok2 && (ui.match(/router\.refresh\(\)/g) ?? []).length === 1 && ui.includes('import { useRouter } from "next/navigation"') && !read("src/app/api/v2/settings/desk-triage/route.ts").includes("refresh");
  })());
  ok("threshold: a commit (blur / Enter) during another save is remembered and saved when that save finishes", ui.includes("thresholdWaiting.current = true;") && /if \(thresholdWaiting\.current\) \{\n      thresholdWaiting\.current = false;\n      saveThreshold\(\);/.test(ui));
  // The sequence QA-2 found, as the decisions the screen makes: switch save running; 77 typed; blur → waiting; switch done → 77 vs saved 80 → saved.
  ok("threshold: switch save running, 77 typed, blur (deferred), switch finishes → 77 is sent once; Enter then blur after that sends nothing more", (() => {
    let saved = 80; const sent: number[] = [];
    const commit = () => { const r = thresholdDecision("77", saved); if (r.action === "save") { sent.push(r.value); saved = r.value; } };
    commit(); // deferred commit runs after the switch save ends
    commit(); // the blur that follows an Enter once 77 is saved
    return sent.join(",") === "77";
  })());
  ok("mode: changeMode undoes to the value just before the click (state, never `initial`), so it has no stale-value problem", /function changeMode\(next: TriageMode\) \{\n    const prev = mode;/.test(ui) && !/setMode\(initial/.test(ui));
  ok("layout: the section is a container and both card groups stack by container width (no viewport breakpoints on them)", ui.includes('"@container min-w-0') && ui.includes("@2xl:grid-cols-3") && ui.includes("@xl:grid-cols-2") && !ui.includes("sm:grid-cols-3") && !ui.includes("md:grid-cols-2"));
}

// ── F (API / RLS wiring) and the migration text ───────────────────────────────────────────────────────────────────────────────────────────
{
  const route = read("src/app/api/v2/settings/desk-triage/route.ts");
  ok("F: the route is admin / super_admin only (403) and writes with the session client, so 235's admin-only RLS is the second gate", route.includes("isAdmin") && route.includes("status: 403") && route.includes("supabase\n    .from(\"desk_triage_settings\")") && !route.includes("adminClient"));
  const mig = read("supabase/migrations/255_desk_triage_switches.sql");
  ok("255: adds ai_priority and mood_alerts, boolean not null default true, idempotent, in a transaction", /add column if not exists ai_priority boolean not null default true/.test(mig) && /add column if not exists mood_alerts boolean not null default true/.test(mig) && mig.includes("begin;") && mig.includes("commit;"));
  ok("255: no policy changes (235's cover the new columns)", !/create policy|drop policy|alter policy/i.test(mig.replace(/--.*$/gm, "")));
}

}

void main().then(() => {
if (fails) { console.error(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\n630: all checks passed");
});
