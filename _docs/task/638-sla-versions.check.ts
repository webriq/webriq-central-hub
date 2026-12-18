// Task 638 — Settings › SLA deadlines: pure checks. Run: node_modules/.bin/tsx _docs/task/638-sla-versions.check.ts   (SEED=638 N=200000 by default)
// No database, no AI, made-up data only. The real-chain SQL checks are in 638-257.sql-check.sh.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pausesFromEvents, slaCalendarDays, slaDeadlineFor, type SlaStatusEvent, type SlaUnit } from "../../src/lib/scorecard/sla-deadline";
import {
  PAIR_PROBLEM, STALE_MESSAGE, boxProblems, checkSave, currentLimits, dayWord, daysProblem, fieldProblem, daysText, differs, historyLines, latestVersion, pickVersion, policyDays, saveOutcome, toMicros, type SlaLimits, type SlaVersion,
} from "../../src/lib/scorecard/sla-versions";
import { SLA_SEVERITIES, type SlaSeverity } from "../../src/lib/scorecard/severity";
import { GUIDE, guideFor } from "../../src/app/(hub)/performance/_lib/guide-content";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

// ── made-up data ────────────────────────────────────────────────────────────────────────────────────────────────────────
type Policy = { severity: SlaSeverity; response_value: number; response_unit: SlaUnit; resolution_value: number; resolution_unit: SlaUnit };
const POLICIES: Policy[] = [ // the production rows (task 513 seed)
  { severity: "critical", response_value: 60, response_unit: "window_minutes", resolution_value: 240, resolution_unit: "window_minutes" },
  { severity: "high", response_value: 240, response_unit: "window_minutes", resolution_value: 1, resolution_unit: "business_days" },
  { severity: "normal", response_value: 1, response_unit: "business_days", resolution_value: 3, resolution_unit: "business_days" },
  { severity: "low", response_value: 1, response_unit: "business_days", resolution_value: 5, resolution_unit: "business_days" },
];
let nextId = 1;
const ver = (severity: SlaSeverity, reply: number, close: number, from: string, o: Partial<SlaVersion> = {}): SlaVersion =>
  ({ id: nextId++, severity, reply_days: reply, close_days: close, effective_from: from, set_by: "u-1", set_at: from, based_on: null, ...o });
const EPOCH = "1970-01-01T00:00:00+00:00";
const seedRows = (): SlaVersion[] => POLICIES.map((p) => { const d = policyDays(p); return ver(p.severity, d.reply, d.close, EPOCH, { set_by: null }); });

ok("seed rule: today's rows become 0/0, 0/1, 1/3, 1/5 days (minute units are the same day)", () => {
  assert.deepEqual(POLICIES.map((p) => policyDays(p)), [{ reply: 0, close: 0 }, { reply: 0, close: 1 }, { reply: 1, close: 3 }, { reply: 1, close: 5 }]);
  assert.deepEqual(seedRows().map((v) => [v.severity, v.reply_days, v.close_days]), [["critical", 0, 0], ["high", 0, 1], ["normal", 1, 3], ["low", 1, 5]]);
  const sql = readFileSync("supabase/migrations/257_sla_policy_versions.sql", "utf8");
  assert.ok(sql.includes("case p.response_unit when 'business_days' then p.response_value else 0 end"), "the migration seed uses the same rule");
});

ok("timestamps compare at microsecond precision, in any Postgres format", () => {
  assert.ok(toMicros("2026-12-18T01:00:00.123456+00:00") > toMicros("2026-12-18T01:00:00.123400+00:00"));
  assert.ok(toMicros("2026-12-18T01:00:00.1+00:00") < toMicros("2026-12-18T01:00:00.123+00:00"));
  assert.equal(toMicros("2026-12-18T01:00:00+00:00"), toMicros("2026-12-18T01:00:00.000000+00:00"));
  assert.equal(toMicros("2026-12-18T09:00:00.5+08:00"), toMicros("2026-12-18T01:00:00.500000+00:00"));
});

ok("pickVersion: before a change the old days, at the exact instant the new days, after the new days", () => {
  const change = "2026-12-20T03:00:00.250000+00:00";
  const v = [...seedRows(), ver("normal", 2, 7, change)];
  const days = (created: string) => { const p = pickVersion(v, "normal", created)!; return [p.reply_days, p.close_days]; };
  assert.deepEqual(days("2026-12-20T03:00:00.249999+00:00"), [1, 3], "one microsecond before");
  assert.deepEqual(days("2026-12-20T03:00:00.25+00:00"), [2, 7], "the exact moment of the change");
  assert.deepEqual(days("2026-12-20T03:00:00.250001+00:00"), [2, 7]);
  assert.deepEqual(days("2025-01-01T00:00:00+00:00"), [1, 3], "an old ticket");
  assert.deepEqual(days("2026-12-20T11:00:00.25+08:00"), [2, 7], "the same instant written in Manila time");
});
ok("pickVersion: two changes on the same day; the later one wins only for tickets created after it", () => {
  const v = [...seedRows(), ver("low", 2, 6, "2026-12-20T01:00:00+00:00"), ver("low", 3, 9, "2026-12-20T05:00:00+00:00")];
  const at = (created: string) => pickVersion(v, "low", created)!.close_days;
  assert.deepEqual(["2026-12-20T00:59:59Z", "2026-12-20T01:00:00Z", "2026-12-20T04:59:59Z", "2026-12-20T05:00:00Z", "2026-12-21T00:00:00Z"].map(at), [5, 6, 6, 9, 9]);
});
ok("pickVersion: the same instant twice picks the higher id (cannot happen in the table: unique index), other severities and order of rows never matter", () => {
  const a = ver("high", 1, 2, "2026-12-20T01:00:00+00:00"), b = ver("high", 4, 5, "2026-12-20T01:00:00+00:00");
  assert.equal(pickVersion([b, a, ...seedRows()], "high", "2026-12-21T00:00:00Z")!.id, b.id);
  const rows = [...seedRows(), ver("critical", 0, 2, "2026-12-20T01:00:00+00:00")];
  assert.equal(pickVersion([...rows].reverse(), "high", "2026-12-21T00:00:00Z")!.close_days, 1, "a critical change does not touch high");
  assert.equal(pickVersion(rows, "critical", "2026-12-21T00:00:00Z")!.close_days, 2);
});
ok("pickVersion: a ticket whose severity changed uses the version of its CURRENT severity from its creation time", () => {
  const v = [...seedRows(), ver("critical", 0, 2, "2026-12-20T01:00:00+00:00"), ver("low", 4, 8, "2026-12-19T01:00:00+00:00")];
  // created 12-19 as low, raised to critical on 12-22: judged on critical's version in force at 12-19 (the seed: 0/0)
  const p = pickVersion(v, "critical", "2026-12-19T05:00:00Z")!;
  assert.deepEqual([p.reply_days, p.close_days], [0, 0]);
  assert.equal(pickVersion([], "low", "2026-12-19T05:00:00Z"), null, "no version at all gives null, never a guess");
  assert.equal(pickVersion([ver("low", 1, 1, "2026-12-20T01:00:00+00:00")], "low", "2026-12-19T05:00:00Z"), null, "created before the first version");
});
ok("latestVersion / currentLimits", () => {
  const v = [...seedRows(), ver("normal", 2, 7, "2026-12-20T01:00:00+00:00")];
  assert.equal(latestVersion(v, "normal")!.reply_days, 2);
  assert.deepEqual(currentLimits(v), { critical: { reply: 0, close: 0 }, high: { reply: 0, close: 1 }, normal: { reply: 2, close: 7 }, low: { reply: 1, close: 5 } });
  assert.equal(currentLimits(seedRows().slice(1)), null, "a severity without a version");
});

// ── validation ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const cur = Object.fromEntries(seedRows().map((v) => [v.severity, v])) as Record<SlaSeverity, SlaVersion>;
const change = (o: Record<string, unknown> = {}) => ({ severity: "normal", reply_days: 2, close_days: 4, based_on: cur.normal.id, ...o });
const bad = (body: unknown, status: 400 | 409 = 400) => { const r = checkSave(body, cur); assert.equal(r.ok, false, JSON.stringify(body)); if (!r.ok) assert.equal(r.status, status, JSON.stringify(body)); };

ok("checkSave: a valid change comes back as a row based on the latest version", () => {
  const r = checkSave({ changes: [change()] }, cur);
  assert.deepEqual(r.ok && r.rows, [{ severity: "normal", reply_days: 2, close_days: 4, based_on: cur.normal.id }]);
});
ok("checkSave: bad values are refused (negative, 61, decimal, string, null, close < reply, NaN, Infinity, boolean)", () => {
  for (const o of [{ reply_days: -1 }, { close_days: 61 }, { reply_days: 1.5 }, { close_days: "4" }, { reply_days: null }, { reply_days: 5, close_days: 4 }, { close_days: NaN }, { close_days: Infinity }, { reply_days: true }, { reply_days: undefined }]) bad({ changes: [change(o)] });
});
ok("checkSave: 0 and 60 are allowed; bounds", () => {
  assert.equal(checkSave({ changes: [change({ reply_days: 0, close_days: 0 })] }, cur).ok, true);
  assert.equal(checkSave({ changes: [change({ reply_days: 60, close_days: 60 })] }, cur).ok, true);
});
ok("checkSave: wrong shapes and severities are refused", () => {
  for (const b of [null, undefined, 5, "x", [], {}, { changes: null }, { changes: [] }, { changes: "x" }, { changes: [null] }, { changes: [[]] }, { changes: [5] }]) bad(b);
  bad({ changes: [change({ severity: "urgent" })] }); bad({ changes: [change({ severity: undefined })] }); bad({ changes: [change({ severity: "__proto__" })] }); bad({ changes: [change({ severity: "toString" })] });
  bad({ changes: [change(), change()] }); // twice
  bad({ changes: Array.from({ length: 5 }, () => change()) });
  bad({ changes: [change({ based_on: undefined })] }); bad({ changes: [change({ based_on: "1" })] }); bad({ changes: [change({ based_on: 1.5 })] });
});
ok("checkSave: a stale based_on is a 409 (someone saved first)", () => { bad({ changes: [change({ based_on: cur.normal.id + 100 })] }, 409); });
ok("checkSave: values equal to the current days store nothing; all equal = 400 'Nothing changed'; mixed keeps only the changed, in fixed order", () => {
  const same = { severity: "normal", reply_days: 1, close_days: 3, based_on: cur.normal.id };
  const r0 = checkSave({ changes: [same] }, cur);
  assert.ok(!r0.ok && r0.error === "Nothing changed." && r0.status === 400);
  const low = { severity: "low", reply_days: 2, close_days: 6, based_on: cur.low.id }, crit = { severity: "critical", reply_days: 0, close_days: 1, based_on: cur.critical.id };
  const r = checkSave({ changes: [low, same, crit] }, cur);
  assert.deepEqual(r.ok && r.rows.map((x) => x.severity), ["critical", "low"], "critical before low, the unchanged one dropped");
});
ok("checkSave: unknown extra fields are ignored, not stored (set_by, effective_from cannot be chosen)", () => {
  const r = checkSave({ changes: [change({ set_by: "x", effective_from: "2000-01-01", id: 1 })] }, cur);
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.ok ? r.rows[0] : {}).sort(), ["based_on", "close_days", "reply_days", "severity"]);
});
ok("daysProblem (the screen): whole numbers 0-60, close >= reply", () => {
  assert.equal(daysProblem("0", "0"), null); assert.equal(daysProblem("2", "60"), null); assert.equal(daysProblem(" 3 ", "3"), null);
  for (const [a, b] of [["", "1"], ["1", ""], ["-1", "1"], ["1.5", "2"], ["a", "1"], ["61", "61"], ["100", "100"], ["+1", "2"], ["1e1", "20"]]) assert.ok(daysProblem(a, b), `${a}/${b}`);
  assert.ok(daysProblem("3", "2")?.includes("fewer days"));
});
ok("Save stays off until a value differs", () => {
  assert.equal(differs({ reply: 1, close: 3 }, { reply: 1, close: 3 }), false);
  assert.equal(differs({ reply: 1, close: 3 }, { reply: 1, close: 4 }), true);
  const form = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(form.includes("const canSave = changes.length > 0 && !hasProblem && !locked;") && form.includes("disabled={!canSave || confirming}"));
  assert.ok(form.includes('role="alertdialog"') && form.includes("Yes, save"), "a confirmation before saving");
});

ok("a refused save: 409 resets the form and the message survives it; every other error keeps what was typed", () => {
  assert.deepEqual(saveOutcome(409, "Someone else saved at the same time. Reload and try again."), { message: STALE_MESSAGE, reset: true });
  assert.deepEqual(saveOutcome(409, "Normal was changed by someone else. Reload and try again."), { message: STALE_MESSAGE, reset: true });
  assert.equal(STALE_MESSAGE, "Someone else changed these deadlines. The latest values are shown; check them and make your change again.");
  assert.deepEqual(saveOutcome(409, "not_migrated"), { message: "Needs migration 257 (SLA deadlines).", reset: false });
  for (const st of [400, 403, 500]) assert.equal(saveOutcome(st, "Failed").reset, false, String(st));
  assert.equal(saveOutcome(500, undefined).message, "HTTP 500");
  const form = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  const parent = form.slice(form.indexOf("export function SlaDeadlines"), form.indexOf("function Form("));
  assert.ok(parent.includes("useState<Notice | null>(null)") && parent.includes("{notice && ("), "the message is held by the parent, not the re-keyed form");
  assert.ok(parent.includes("key={versionKey}") && parent.includes("onNotice={setNotice}"));
  const body = form.slice(form.indexOf("function Form("));
  assert.ok(body.includes("if (out.reset) { onNotice({ kind: \"stale\", text: out.message });") && body.includes("else setError(out.message);"), "only a reset clears the form; other errors stay in it");
});
ok("the unit next to a box: same day for 0, day for 1, days for anything else", () => {
  assert.equal(dayWord("0"), "same day"); assert.equal(dayWord("00"), "same day");
  assert.equal(dayWord("1"), "day"); assert.equal(dayWord(" 1 "), "day"); assert.equal(dayWord("01"), "day");
  for (const t of ["2", "10", "60", "", "1.5", "a", "100", "-1"]) assert.equal(dayWord(t), "days", t);
  assert.ok(readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8").includes("{dayWord(v[f])}"));
});
ok("F1: what is typed is never changed: no maxLength, and 100 / ' 15' / 007 are judged as typed, never cut", () => {
  const src = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(!/maxLength/.test(src.replace(/\/\/.*$/gm, "")), "no maxLength on the boxes");
  assert.ok(fieldProblem("100"), "100 is refused, not saved as 10");
  assert.equal(fieldProblem(" 15"), null, "' 15' is the number 15, not ' 1'");
  assert.equal(Number(" 15".trim()), 15);
  assert.ok(fieldProblem("007"), "007 is refused, not saved as 00");
  for (const t of ["", "-1", "1.5", "61", "1e1", "+3", "٣", " "]) assert.ok(fieldProblem(t), JSON.stringify(t));
  for (const t of ["0", "7", "60", "07", " 7 "]) assert.equal(fieldProblem(t), null, JSON.stringify(t));
});
ok("F4: only the wrong box is invalid; both only when closing days are below reply days; every box is named with its severity", () => {
  assert.deepEqual(boxProblems("x", "3"), { reply: fieldProblem("x"), close: null });
  assert.deepEqual(boxProblems("2", "100"), { reply: null, close: fieldProblem("100") });
  const both = boxProblems("5", "2");
  assert.deepEqual(both, { reply: PAIR_PROBLEM, close: PAIR_PROBLEM });
  assert.deepEqual(boxProblems("2", "5"), { reply: null, close: null });
  assert.deepEqual(boxProblems("", ""), { reply: fieldProblem(""), close: fieldProblem("") });
  const src = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(src.includes("aria-label={`${SLA_SEVERITY_LABEL[s]}: ${label.toLowerCase()}`}") && src.includes("aria-invalid={invalid}") && src.includes("const invalid = !!problems[f];"));
});
ok("F2/F3/F5/F6 (source): focus moves, Escape works but not while saving, the message is scrolled into view, the form stays locked until the refresh (with a time limit)", () => {
  const src = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(src.includes("if (confirming) confirmRef.current?.focus();"), "focus goes to the confirmation when it opens");
  assert.ok(src.includes("setBackToSave((n) => n + 1);") && src.includes("if (backToSave > 0) saveRef.current?.focus();"), "Cancel returns to Save changes after the re-render");
  assert.ok(src.includes('e.key === "Escape" && !saving') && src.includes("if (saving) return;"), "Escape closes it, never during a save");
  assert.ok(src.includes("errorRef.current?.focus(") && src.includes("noticeRef.current?.focus("), "an error, a 409 and a save move focus to the message");
  assert.equal((src.match(/scrollIntoView\(\{ block: "center" \}\)/g) ?? []).length, 2, "both messages are scrolled into view");
  assert.ok(src.includes("const locked = saving || syncing !== null;") && src.includes("disabled={locked}") && src.includes("if (locked) return;"));
  assert.ok(src.includes('setSyncing("saved"); // locked until the refresh') && src.includes('setSyncing("stale"); router.refresh()') && src.includes("SYNC_LIMIT_MS"));
  assert.ok(!src.includes("setSyncing(null)") && !src.includes("setSyncing(false)"), "the form never unlocks by a timer: a late refresh would silently replace what was typed");
  assert.ok(src.includes("onNotice({ kind: syncing, text: STUCK_TEXT[syncing], stuck: true })") && src.includes("window.location.reload()") && src.includes("Reload page") && src.includes("max-md:min-h-11"));
  assert.ok(src.includes("Your changes were saved, but the page could not load the latest values.") && src.includes("Someone else changed these deadlines, but the page could not load the latest values. Reload, then make your change again."));
  assert.ok(src.includes("setNotice((n) => (n?.stuck ? normalNotice(n.kind) : n))"), "a late refresh puts the normal message back");
  assert.ok(src.includes('role={notice.kind === "saved" && !notice.stuck ? "status" : "alert"}') && src.includes('const SAVED_TEXT = "Saved. The new days apply to tickets created from now on."'));
  assert.ok(src.includes('syncing === null && differs(') , "no 'Unsaved' while locked after a save");
});
ok("N8/N9: the message names the wrong box (both when both are); typing clears Saved / Someone else changed", () => {
  const src = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(src.includes("`First reply: ${lower(problems.reply)}`") && src.includes("`Closed: ${lower(problems.close)}`") && src.includes("const pair = problems.reply === PAIR_PROBLEM;"));
  assert.ok(src.includes("aria-describedby={invalid ? errId(f) : undefined}"));
  assert.ok(src.includes("onNotice(null); // typing the next change clears"));
  assert.equal(fieldProblem("x"), "Use a whole number from 0 to 60.");
});
ok("F7: the rows wrap instead of overflowing; N1 colour; N2 only what changes; N6 the cut history says so", () => {
  const src = readFileSync("src/app/(hub)/settings/_sla-deadlines.tsx", "utf8");
  assert.ok(src.includes("flex min-w-0 flex-wrap items-center") && src.includes("min-w-0 break-words text-[13px]") && src.includes("min-w-0 rounded-lg border p-3"));
  assert.ok(!src.includes("#8A93AD"), "the pale grey is gone (3.06 contrast)");
  assert.ok(src.includes("r.cur.reply_days !== r.next.reply ?") && src.includes("r.cur.close_days !== r.next.close ?") && src.includes(".filter(Boolean)"), "unchanged legs are not listed");
  assert.ok(src.includes("historyTotal > history.length") && src.includes("Showing the latest {history.length} changes."));
  const page = readFileSync("src/app/(hub)/settings/page.tsx", "utf8");
  assert.ok(page.includes("history: lines.slice(0, 50), historyTotal: lines.length"));
});
ok("N5: the phone pill row centres the active pill by setting its own scrollLeft (the page never moves), stays a Server Component, plain links without JavaScript", () => {
  const row = readFileSync("src/app/(hub)/settings/_pill-row.tsx", "utf8");
  assert.ok(row.startsWith('"use client";') && row.includes("row.scrollLeft = pill.offsetLeft - (row.clientWidth - pill.offsetWidth) / 2;") && row.includes("[active]"));
  assert.ok(!/scrollIntoView|\.focus\(|scrollTo|behavior/.test(row.replace(/\/\/.*$/gm, "")), "no scrollIntoView, no focus, no animation");
  const nav = readFileSync("src/app/(hub)/settings/_settings-nav.tsx", "utf8");
  assert.ok(!nav.startsWith('"use client"') && nav.includes("<PillRow active={active}") && nav.includes("md:hidden") && nav.includes('hidden space-y-1'), "nav is still a Server Component; the md+ sidebar is unchanged");
  assert.equal(nav.split('aria-current={on ? "page" : undefined}').length - 1, 2);
});
ok("M1 (source): 257 revokes the table rights on sla_policies from anon and authenticated, keeps SELECT; the rollback grants them back", () => {
  const sql = readFileSync("supabase/migrations/257_sla_policy_versions.sql", "utf8");
  assert.ok(sql.includes("revoke insert, update, delete, truncate, references, trigger on table public.sla_policies from anon, authenticated;") && sql.includes("revoke maintain on table public.sla_policies from anon, authenticated"));
  assert.ok(!/revoke[^;]*select[^;]*sla_policies/i.test(sql));
  const down = readFileSync("supabase/rollbacks/257_down.sql", "utf8");
  assert.ok(down.includes("grant insert, update, delete, truncate, references, trigger on table public.sla_policies to authenticated;") && down.includes("grant maintain on table public.sla_policies to authenticated"));
});

// ── history ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ok("history: Starting values for the seed, Former user for a deleted profile, old → new, newest first", () => {
  const v = [...seedRows(), ver("normal", 2, 3, "2026-12-20T01:00:00+00:00", { set_by: "u-gone", set_at: "2026-12-20T01:00:00+00:00" }), ver("normal", 2, 9, "2026-12-21T01:00:00+00:00", { set_by: "u-ann", set_at: "2026-12-21T01:00:00+00:00" })];
  const lines = historyLines(v, new Map([["u-ann", "Ann Made-Up"]]));
  assert.deepEqual(lines.slice(0, 2).map((l) => [l.severity, l.by, l.reply, l.close]), [["normal", "Ann Made-Up", "2 days", "3 days → 9 days"], ["normal", "Former user", "1 day → 2 days", "3 days"]]);
  const starting = lines.filter((l) => l.starting);
  assert.equal(starting.length, 4); assert.ok(starting.every((l) => l.by === "Starting values"));
  assert.equal(lines.find((l) => l.severity === "critical")!.reply, "same day");
  assert.equal(daysText(0), "same day"); assert.equal(daysText(1), "1 day"); assert.equal(daysText(7), "7 days");
  assert.equal(historyLines(v, new Map([["u-gone", "   "]])).find((l) => l.by === "Former user")!.severity, "normal", "a profile with no name also reads Former user");
});

// ── the deadlines ────────────────────────────────────────────────────────────────────────────────────────────────────────
let s = Number(process.env.SEED ?? 638);
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const pickN = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const iso = (ms: number) => new Date(ms).toISOString();
const T0 = Date.parse("2026-12-01T00:00:00Z");

ok("identical results: with only the seed, every deadline equals the one the old code computes from sla_policies (200,000 random tickets)", () => {
  const N = Number(process.env.N ?? 200000);
  const v = seedRows();
  for (let i = 0; i < N; i++) {
    const sev = pickN(SLA_SEVERITIES), p = POLICIES.find((x) => x.severity === sev)!;
    const createdAt = iso(T0 + Math.floor(rnd() * 120 * 86400000) + Math.floor(rnd() * 1000));
    const events: SlaStatusEvent[] = [];
    let t = Date.parse(createdAt);
    for (let k = Math.floor(rnd() * 4); k > 0; k--) { t += Math.floor(rnd() * 5 * 86400000); events.push({ at: iso(t), to: pickN(["on_hold", "open", "closed", "in_progress"]), reason: pickN(["waiting_on_client", null, "third_party"]) }); }
    const pauses = pausesFromEvents(events, iso(t + 3 * 86400000));
    const old = [slaDeadlineFor({ createdAt, value: p.response_value, unit: p.response_unit, pauses: [] }), slaDeadlineFor({ createdAt, value: p.resolution_value, unit: p.resolution_unit, pauses })];
    const pv = pickVersion(v, sev, createdAt)!;
    const neu = [slaDeadlineFor({ createdAt, value: pv.reply_days, unit: "business_days", pauses: [] }), slaDeadlineFor({ createdAt, value: pv.close_days, unit: "business_days", pauses })];
    assert.deepEqual(neu, old, `${sev} ${createdAt}`);
  }
});

ok("deadlines do not depend on later changes: open, closed, reopened and held tickets keep the same deadline before and after a later change", () => {
  const before = seedRows();
  const changeAt = "2027-01-10T00:00:00+00:00";
  const after = [...before, ...SLA_SEVERITIES.map((sv, i) => ver(sv, 5, 6 + i, changeAt))];
  const now = "2027-02-01T00:00:00Z";
  const created = "2027-01-05T02:00:00+00:00"; // before the change
  const kinds: Record<string, SlaStatusEvent[]> = {
    open: [],
    closed: [{ at: "2027-01-06T01:00:00Z", to: "closed" }],
    reopened: [{ at: "2027-01-06T01:00:00Z", to: "closed" }, { at: "2027-01-08T05:00:00Z", to: "open" }],
    "on hold (waiting on client)": [{ at: "2027-01-05T10:00:00Z", to: "on_hold", reason: "waiting_on_client" }, { at: "2027-01-07T10:00:00Z", to: "open" }],
    "still on hold": [{ at: "2027-01-05T10:00:00Z", to: "on_hold", reason: "waiting_on_client" }],
  };
  for (const sev of SLA_SEVERITIES) for (const [kind, ev] of Object.entries(kinds)) {
    const dl = (vs: SlaVersion[]) => { const pv = pickVersion(vs, sev, created)!; const pauses = pausesFromEvents(ev, now); return [slaDeadlineFor({ createdAt: created, value: pv.reply_days, unit: "business_days" }), slaDeadlineFor({ createdAt: created, value: pv.close_days, unit: "business_days", pauses })]; };
    assert.deepEqual(dl(after), dl(before), `${sev} ${kind}`);
  }
  // ...and a ticket created after the change does use the new days
  for (const sev of SLA_SEVERITIES) {
    const late = "2027-01-12T02:00:00+00:00";
    assert.equal(pickVersion(after, sev, late)!.reply_days, 5);
    assert.notEqual(slaDeadlineFor({ createdAt: late, value: pickVersion(after, sev, late)!.close_days, unit: "business_days" }), slaDeadlineFor({ createdAt: late, value: pickVersion(before, sev, late)!.close_days, unit: "business_days" }));
  }
  // a ticket created exactly at the change takes the new days; the same ticket judged on any later day of the run keeps them
  assert.equal(pickVersion(after, "low", changeAt)!.reply_days, 5);
});
ok("the calendar-day rule reads days as given: 0 is the same Manila day, N adds N days", () => {
  const created = "2027-01-05T02:00:00+00:00"; // 10:00 Manila
  assert.equal(slaDeadlineFor({ createdAt: created, value: 0, unit: "business_days" }), "2027-01-05T15:59:59.999Z");
  assert.equal(slaDeadlineFor({ createdAt: created, value: 3, unit: "business_days" }), "2027-01-08T15:59:59.999Z");
  assert.equal(slaCalendarDays(0, "business_days"), 0);
});

// ── the code around it ──────────────────────────────────────────────────────────────────────────────────────────────────
ok("Guide: no hard-coded numbers; the step shows the days passed in, or names the setting when there are none", () => {
  const src = readFileSync("src/app/(hub)/performance/_lib/guide-content.ts", "utf8");
  assert.ok(!/SLA_PRIORITY_LIMITS|window_minutes|\[240,|\[60,/.test(src), "the old numbers are gone");
  const text = (g: typeof GUIDE) => g.find((w) => w.id === "measure")!.steps.map((x) => x.text).find((t) => t.includes("SLA page"))!;
  const none = text(GUIDE);
  assert.ok(none.includes("Settings › SLA deadlines") && !/within \d/.test(none) && !none.includes("Critical:"));
  const limits: SlaLimits = { critical: { reply: 0, close: 0 }, high: { reply: 0, close: 2 }, normal: { reply: 1, close: 4 }, low: { reply: 3, close: 9 } };
  const t = text(guideFor(limits));
  assert.ok(t.includes("Critical: first reply and fix the same day."), t);
  assert.ok(t.includes("High: first reply the same day, fixed within 2 days."), t);
  assert.ok(t.includes("Normal: first reply within 1 day, fixed within 4 days."), t);
  assert.ok(t.includes("Low: first reply within 3 days, fixed within 9 days."), t);
  assert.ok(t.includes("applies only to tickets created after it"));
  const today = text(guideFor({ critical: { reply: 0, close: 0 }, high: { reply: 0, close: 1 }, normal: { reply: 1, close: 3 }, low: { reply: 1, close: 5 } }));
  assert.ok(today.includes("High: first reply the same day, fixed within 1 day.") && today.includes("Low: first reply within 1 day, fixed within 5 days."), "today's numbers read the same as the old Guide");
  const slaStep = GUIDE.find((w) => w.id === "settings")!.steps.find((x) => x.text.startsWith("SLA deadlines (Settings › SLA deadlines)"))!;
  assert.ok(slaStep && !slaStep.text.includes("Until the setting is switched on"), "no sentence that goes stale once 257 is applied");
});
ok("every reader goes through the one loader; the cache key changed; the route saves with the session and clears the cache only after the insert", () => {
  const facts = readFileSync("src/lib/scorecard/measures/inbox-facts.ts", "utf8");
  assert.ok(facts.includes("loadSlaRules(adminClient)") && !/policies\[|loadSlaPolicies|\.response_value|\.resolution_value/.test(facts));
  assert.ok(Number(/\["scorecard-v(\d+)"\]/.exec(readFileSync("src/lib/scorecard/overview.ts", "utf8"))?.[1]) >= 5); // 638 bumped it to v5; 640 to v6
  const route = readFileSync("src/app/api/v2/settings/sla-deadlines/route.ts", "utf8");
  assert.ok(!route.includes("adminClient") && route.includes("getSettingsViewer(user.id)).isAdmin"));
  assert.ok(route.indexOf("from(\"sla_policy_versions\").insert") < route.indexOf("revalidateTag(\"scorecard\""), "cache cleared after the write");
  assert.ok(route.includes('error.code === "40001"') && route.includes("not_migrated"));
  const reads = ["src/lib/escalation/run.ts", "src/lib/scorecard/spot-check-draw.ts", "src/lib/scorecard/measures/sla.ts", "src/lib/scorecard/measures/ontime.ts"].map((f) => readFileSync(f, "utf8"));
  assert.ok(reads.every((r) => !r.includes("sla_policies") || r.includes("//")), "no other reader of sla_policies");
});
ok("migration 257: grants first revoked, then SELECT/INSERT only; trigger sets who and when; guard; drop of the old write policy; rollback warns", () => {
  const sql = readFileSync("supabase/migrations/257_sla_policy_versions.sql", "utf8");
  const i = (t: string) => { const k = sql.indexOf(t); assert.ok(k >= 0, t); return k; };
  assert.ok(i("revoke all on table public.sla_policy_versions from public, anon, authenticated;") < i("grant select, insert on table public.sla_policy_versions to authenticated;"));
  assert.ok(i("revoke all on sequence public.sla_policy_versions_id_seq from public, anon, authenticated;") > 0);
  assert.ok(sql.includes("new.set_by := auth.uid();") && sql.includes("new.effective_from := greatest(clock_timestamp()") && sql.includes("pg_advisory_xact_lock") && sql.includes("using errcode = '40001'"));
  assert.ok(sql.includes("before update or delete") && sql.includes("before truncate"));
  assert.ok(sql.includes("drop policy if exists sla_policies_admin_write on public.sla_policies;"));
  const down = readFileSync("supabase/rollbacks/257_down.sql", "utf8");
  assert.ok(down.includes("DELETES THE WHOLE HISTORY") && down.includes("create policy sla_policies_admin_write"));
});

console.log(`638 sla versions check: ${n} ok`);
