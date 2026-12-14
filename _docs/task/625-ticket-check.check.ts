// Task 625 — Desk › Tickets daily check: pure checks. Run with `npx tsx _docs/task/625-ticket-check.check.ts`.
// Synthetic fixtures only. The last blocks read the run / route / migration source for the rules that live outside the pure builder.
import { readFileSync } from "node:fs";
import {
  CHECK_LABEL, LIST_CAP, MAX_AI_TICKETS, audienceFor, buildDigest, checksFor, cleanSuggestion, digestNotification, dueAt, flagTickets, groupByRecipient, groupTestByRecipient, testUsersOnly, isRunDay,
  parseSettingsRow, pickForAi, renderDigestEmail, runDue, severityKey, severityRank, skipReason, statusLabel, validatePatch, DEFAULT_SETTINGS,
  type Directory, type TicketCheckSettings, type TicketRow,
} from "../../src/lib/desk/ticket-check";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const D = (s: string) => new Date(s);
/** An async case: run now, reported when the promise settles (the final line waits for all of them). */
const pending: Promise<void>[] = [];
const okAsync = (name: string, fn: () => Promise<boolean>) => { pending.push(fn().then((v) => ok(name, v), () => ok(name, false))); };
const NOW = D("2026-12-14T21:00:00Z"); // Tue 2026-12-15 05:00 Manila
const S: TicketCheckSettings = { ...DEFAULT_SETTINGS, enabled: true };

let n = 0;
const T = (over: Partial<TicketRow> = {}): TicketRow => ({
  id: `t${++n}`, displayId: `TKT-${n}`, title: `Ticket ${n}`, projectId: "p1", projectName: "Acme", severity: "Major", status: "open", assignees: ["dev1"],
  dueDate: "2026-12-30", dueTime: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z", onHoldSince: null,
  href: `/projects/v2/P-1/tickets/TKT-${n}`, description: null, sourceInboxId: null, isTest: false, ...over,
});
const checks = (t: TicketRow, s: Partial<TicketCheckSettings> = {}) => checksFor(t, { ...S, ...s }, NOW);

// ── Severity ──────────────────────────────────────────────────────────────────
ok("severity: null, '' and None (any case) mean no severity", [null, "", "  ", "None", "none", "NONE"].every((v) => severityKey(v) === null));
ok("severity: case-insensitive, Show stopper variants", severityKey("MAJOR") === "major" && severityKey("Show stopper") === "show stopper" && severityKey("show-stopper") === "show stopper" && severityKey("showstopper") === "show stopper");
ok("severity rank: Show stopper < Critical < Major < Minor < unknown label < none", severityRank("Show stopper") < severityRank("Critical") && severityRank("Critical") < severityRank("Major")
  && severityRank("Major") < severityRank("Minor") && severityRank("Minor") < severityRank("Blocker") && severityRank("Blocker") < severityRank("None"));

// ── The seven checks ─────────────────────────────────────────────────────────
ok("a healthy ticket hits nothing", checks(T()).length === 0);
ok("unassigned: empty assignees (a legacy name-only row has none)", checks(T({ assignees: [] })).includes("unassigned"));
ok("no severity", checks(T({ severity: null })).includes("no_severity") && checks(T({ severity: "None" })).includes("no_severity") && !checks(T({ severity: "Minor" })).includes("no_severity"));
ok("no due date", checks(T({ dueDate: null })).includes("no_due") && !checks(T({ dueDate: null })).includes("overdue"));
ok("due date alone: due at the END of that Manila day (not overdue on the day, overdue the next)", (() => {
  const d = dueAt("2026-12-15", null)!;
  return d.toISOString() === "2026-12-15T15:59:59.999Z" && !checks(T({ dueDate: "2026-12-15" })).includes("overdue") && checks(T({ dueDate: "2026-12-14" })).includes("overdue");
})());
ok("due time (Manila): 04:00 today is past at 05:00 Manila; 18:00 is not", checks(T({ dueDate: "2026-12-15", dueTime: "04:00" })).includes("overdue") && !checks(T({ dueDate: "2026-12-15", dueTime: "18:00:00" })).includes("overdue"));
ok("a malformed due date is ignored (no overdue, but it is a date, so not 'no due date' either)", dueAt("soon", null) === null && !checks(T({ dueDate: "soon" })).includes("overdue"));
ok("stale: calendar days since updated_at, boundary exact (3 days → not yet; just over → stale)", (() => {
  const edge = new Date(NOW.getTime() - 3 * 86_400_000).toISOString();
  const over = new Date(NOW.getTime() - 3 * 86_400_000 - 1000).toISOString();
  return !checks(T({ updatedAt: edge })).includes("stale") && checks(T({ updatedAt: over })).includes("stale");
})());
ok("stale counts weekends (calendar days, unlike escalation's business-day Stale): Fri 08:00 Manila → Tue 05:00 is stale although only 1 business day passed", checks(T({ updatedAt: "2026-12-11T00:00:00Z" })).includes("stale"));
ok("stale threshold is the setting", !checks(T({ updatedAt: "2026-12-11T00:00:00Z" }), { staleDays: 7 }).includes("stale"));
ok("on hold too long: uses the last move into on_hold, falls back to updated_at", (() => {
  const held = T({ status: "on_hold", onHoldSince: "2026-12-01T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z" });
  const fresh = T({ status: "on_hold", onHoldSince: "2026-12-12T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });
  const noEvent = T({ status: "on_hold", onHoldSince: null, updatedAt: "2026-12-01T00:00:00Z" });
  return checks(held).includes("on_hold_long") && !checks(fresh).includes("on_hold_long") && checks(noEvent).includes("on_hold_long");
})());
ok("on hold check only for on_hold tickets", !checks(T({ status: "open", onHoldSince: "2026-11-01T00:00:00Z" })).includes("on_hold_long"));
ok("escalated is always listed, even with every switch off", (() => {
  const off = { checks: { unassigned: false, no_severity: false, overdue: false, no_due: false, stale: false, on_hold_long: false } };
  return checks(T({ status: "escalated" }), off).join() === "escalated" && checks(T({ assignees: [] }), off).length === 0;
})());
ok("a switch turns its check off", !checks(T({ assignees: [] }), { checks: { ...S.checks, unassigned: false } }).includes("unassigned"));
ok("one ticket can hit several, in the table order", checks(T({ assignees: [], severity: null, dueDate: null, status: "escalated" })).join() === "unassigned,no_severity,no_due,escalated");

// ── Scope and ordering ────────────────────────────────────────────────────────
ok("closed tickets are never listed, whatever they hit", flagTickets([T({ status: "closed", assignees: [] }), T({ status: "Closed", assignees: [] })], S, NOW).length === 0);
ok("every non-closed status is listed: open, on_hold, escalated, in_progress, ready_for_qa, and an unknown future one", flagTickets(["open", "on_hold", "escalated", "in_progress", "ready_for_qa", "waiting_x"].map((status) => T({ status, assignees: [] })), S, NOW).length === 6);
ok("in_progress and ready_for_qa hit the general checks; a closed one is never listed; 'on hold too long' stays on_hold only", (() => {
  const old = "2026-11-01T00:00:00Z";
  const ip = T({ status: "in_progress", assignees: [], severity: null, dueDate: null, updatedAt: old, onHoldSince: old });
  const qa = T({ status: "ready_for_qa", assignees: [], updatedAt: old, onHoldSince: old, dueDate: "2026-12-01" });
  const closed = T({ status: "closed", assignees: [], severity: null, dueDate: null, updatedAt: old });
  return checks(ip).join() === "unassigned,no_severity,no_due,stale" && checks(qa).join() === "unassigned,overdue,stale" && flagTickets([ip, qa, closed], S, NOW).length === 2;
})());
ok("status words: In progress, Ready for QA, On hold; an unknown status shows as it is", statusLabel("in_progress") === "In progress" && statusLabel("ready_for_qa") === "Ready for QA" && statusLabel("on_hold") === "On hold" && statusLabel("waiting_x") === "waiting_x"
  && renderDigestEmail(buildDigest(flagTickets([T({ status: "ready_for_qa", assignees: [] })], S, NOW)), "https://h", true).text.includes("Ready for QA") && renderDigestEmail(buildDigest(flagTickets([T({ status: "waiting_x", assignees: [] })], S, NOW)), "https://h", true).html.includes("waiting_x"));
ok("order: severity first, then most checks, then oldest", (() => {
  const a = T({ severity: "Minor", assignees: [], dueDate: null, createdAt: "2026-11-01T00:00:00Z" });          // Minor, 2 checks
  const b = T({ severity: "Critical", assignees: [], createdAt: "2026-12-10T00:00:00Z" });                      // Critical, 1 check
  const c = T({ severity: "Critical", assignees: [], dueDate: null, createdAt: "2026-12-11T00:00:00Z" });       // Critical, 2 checks
  const d = T({ severity: "Critical", assignees: [], dueDate: null, createdAt: "2026-12-02T00:00:00Z" });       // Critical, 2 checks, older
  const e = T({ severity: null, assignees: [], dueDate: null, createdAt: "2026-10-01T00:00:00Z" });             // none
  const f = T({ severity: "Show stopper", assignees: [], createdAt: "2026-12-14T00:00:00Z" });                  // Show stopper first
  return flagTickets([a, b, c, d, e, f], S, NOW).map((x) => x.ticket.id).join() === [f, d, c, b, a, e].map((x) => x.id).join();
})());

// ── Who sees which ticket ─────────────────────────────────────────────────────
const dir: Directory = { adminIds: new Set(["admin1"]), pmIds: new Set(["pmA", "pmB"]), projectPmIds: new Map([["p1", ["pmA"]], ["p2", ["pmB"]]]) };
const tk = T({ assignees: ["dev1"], projectId: "p1" });
ok("assignees see only their own tickets", (() => {
  const a = audienceFor(tk, { recipientRoles: ["assignees"], recipientProfileIds: [] }, dir);
  return a.size === 1 && a.has("dev1");
})());
ok("project PMs: only the PMs who are members of the ticket's project", (() => {
  const a = audienceFor(tk, { recipientRoles: ["project_pm"], recipientProfileIds: [] }, dir);
  return a.size === 1 && a.has("pmA");
})());
ok("a ticket with no project reaches admins, all PMs and named people, not project PMs", (() => {
  const noProject = T({ projectId: null, projectName: null });
  return audienceFor(noProject, { recipientRoles: ["project_pm"], recipientProfileIds: [] }, dir).size === 0
    && audienceFor(noProject, { recipientRoles: ["all_pm", "admins"], recipientProfileIds: ["x1"] }, dir).size === 4;
})());
ok("all PMs and admins see every ticket; named people see every ticket", (() => {
  const a = audienceFor(tk, { recipientRoles: ["all_pm", "admins"], recipientProfileIds: ["named"] }, dir);
  return ["pmA", "pmB", "admin1", "named"].every((id) => a.has(id)) && !a.has("dev1");
})());
ok("default recipients: assignees + project PMs + admins", (() => {
  const a = audienceFor(tk, DEFAULT_SETTINGS, dir);
  return a.has("dev1") && a.has("pmA") && a.has("admin1") && !a.has("pmB");
})());
ok("groupByRecipient: each person gets only the tickets they may see, once each", (() => {
  const t1 = T({ assignees: ["dev1"], projectId: "p1", severity: null });
  const t2 = T({ assignees: ["dev2"], projectId: "p2", severity: null });
  const g = groupByRecipient(flagTickets([t1, t2], S, NOW), DEFAULT_SETTINGS, dir);
  return g.get("dev1")!.length === 1 && g.get("dev2")!.length === 1 && g.get("pmA")!.length === 1 && g.get("pmB")!.length === 1 && g.get("admin1")!.length === 2;
})());
ok("nobody picked: nobody is told", groupByRecipient(flagTickets([T({ assignees: [] })], S, NOW), { recipientRoles: [], recipientProfileIds: [] }, dir).size === 0);

pending.push((async () => {
  const r = await (async () => {
  const flagged = flagTickets([T({ assignees: ["dev1"], projectId: "p1", severity: null }), T({ assignees: ["dev2"], projectId: "p2", severity: null }), T({ assignees: ["dev1"], projectId: null, projectName: null, severity: null })], S, NOW);
  const calls: string[] = [];
  const g = await groupTestByRecipient(flagged, DEFAULT_SETTINGS, dir, async (ids, pid) => { calls.push(pid); return ids.filter((id) => id === "pmA" || id === "dev2"); });
  let threw = false;
  try { await groupTestByRecipient(flagged, DEFAULT_SETTINGS, dir, async () => { throw new Error("lookup failed"); }); } catch { threw = true; }
  return calls.join() === "p1,p2" && g.size === 2 && g.get("pmA")!.length === 1 && g.get("dev2")!.length === 1 && !g.has("dev1") && !g.has("admin1") && threw;
  })();
  ok("F1: test tickets' recipients go through the per-project filter; a throw fails closed; no project = nobody", r);
})());

okAsync("D1: a test CUSTOMER's unflagged project: filterRecipientsForProject lets everyone through, testUsersOnly keeps only Test Users", async () => {
  const t = T({ assignees: ["dev1"], projectId: "p1", severity: null, isTest: true }); // isTest from the test customer; the project itself is not flagged
  const g = await groupTestByRecipient(flagTickets([t], S, NOW), DEFAULT_SETTINGS, dir, async (ids) => ids); // what filterRecipientsForProject returns for an unflagged project
  const who = new Map([["dev1", { isTest: false }], ["pmA", { isTest: true }], ["admin1", { isTest: false }]]); // run.ts' roleOf; pmA is a Test User; a client is absent
  const gated = testUsersOnly(g, who);
  return g.size === 3 && gated.size === 1 && gated.has("pmA") && gated.get("pmA")!.length === 1 && g.size === 3 /* input untouched */ && testUsersOnly(g, new Map()).size === 0;
});

// ── The once-a-day guard, run days and the claim ──────────────────────────────
ok("runDue: never run, or last run before today's Manila midnight", runDue(null, NOW) && runDue(D("2026-12-14T15:59:00Z"), NOW) && !runDue(D("2026-12-14T16:00:00Z"), NOW) && !runDue(NOW, NOW));
ok("isRunDay: weekdays skip Sat and Sun in Manila; daily never skips", isRunDay("weekdays", D("2026-12-14T21:00:00Z")) /* Tue */ && isRunDay("weekdays", D("2026-12-13T21:00:00Z")) /* Mon 05:00 */
  && !isRunDay("weekdays", D("2026-12-12T21:00:00Z")) /* Sun 05:00 */ && !isRunDay("weekdays", D("2026-12-11T21:00:00Z")) /* Sat 05:00 */ && isRunDay("weekdays", D("2026-12-10T21:00:00Z")) /* Fri 05:00 */ && isRunDay("daily", D("2026-12-12T21:00:00Z")));
ok("skipReason: off, not a run day, already sent today, else go", skipReason({ ...S, enabled: false }, NOW) === "off"
  && skipReason(S, D("2026-12-12T21:00:00Z")) === "not a run day" && skipReason({ ...S, lastRunAt: "2026-12-14T20:00:00Z" }, NOW) === "already sent today"
  && skipReason({ ...S, lastRunAt: "2026-12-13T21:00:00Z" }, NOW) === null);
ok("settings row: defaults, clamps, unknown roles dropped, missing row = default (Off)", (() => {
  const p = parseSettingsRow({ enabled: true, run_days: "daily", stale_days: 999, on_hold_days: "x", checks: { stale: false, bogus: false }, recipient_roles: ["admins", "evil"], recipient_profile_ids: ["a", 1], ai_suggestions: false });
  return parseSettingsRow(null).enabled === false && p.enabled && p.runDays === "daily" && p.staleDays === 60 && p.onHoldDays === 7 && !p.checks.stale && p.checks.unassigned
    && p.recipientRoles.join() === "admins" && p.recipientProfileIds.join() === "a" && !p.aiSuggestions;
})());
ok("PATCH validation: known keys only, ranges, recipient kinds, profile ids", validatePatch({ stale_days: 0 }).ok === false && validatePatch({ stale_days: 61 }).ok === false && validatePatch({ stale_days: 5 }).ok
  && validatePatch({ run_days: "monthly" }).ok === false && validatePatch({ recipient_roles: ["admins", "x"] }).ok === false && validatePatch({ checks: { nope: true } }).ok === false
  && validatePatch({ checks: { stale: "yes" } }).ok === false && validatePatch({ recipient_profile_ids: ["not-a-uuid"] }).ok === false
  && validatePatch({ recipient_profile_ids: ["123e4567-e89b-12d3-a456-426614174000"] }).ok && validatePatch({}).ok === false && validatePatch(null).ok === false && validatePatch({ enabled: "on" }).ok === false);

// ── AI suggestions ────────────────────────────────────────────────────────────
ok("pickForAi: only no-severity / stale / on-hold-long tickets, never a test ticket, at most 30", (() => {
  const many = Array.from({ length: 40 }, () => T({ severity: null, projectId: "p1" }));
  const picked = pickForAi(flagTickets([...many, T({ severity: null, isTest: true }), T({ assignees: [] })], S, NOW));
  return picked.length === MAX_AI_TICKETS && picked.every((f) => !f.ticket.isTest) && pickForAi(flagTickets([T({ assignees: [] })], S, NOW)).length === 0;
})());
ok("suggestion: severity only from the list and only for a ticket with none; 'needed' one line, clamped", (() => {
  const a = cleanSuggestion({ severity: "major", needed: "  Waiting\nfor DNS  " }, { severity: null });
  const b = cleanSuggestion({ severity: "Critical", needed: "x".repeat(500) }, { severity: "Minor" });
  const c = cleanSuggestion({ severity: "Catastrophic", needed: 5 }, { severity: "" });
  return a.severity === "Major" && a.needed === "Waiting for DNS" && b.severity === null && b.needed!.length === 120 && c.severity === null && c.needed === null && cleanSuggestion(null, { severity: null }).needed === null;
})());

// ── The digest ────────────────────────────────────────────────────────────────
ok("digest: counts per check, a capped list with a 'more' count, names for assignees", (() => {
  const flagged = flagTickets(Array.from({ length: LIST_CAP + 5 }, () => T({ assignees: ["dev1"], severity: null })), S, NOW);
  const d = buildDigest(flagged, { names: new Map([["dev1", "Dana"]]) });
  return d.tickets === LIST_CAP + 5 && d.lines.length === LIST_CAP && d.more === 5 && d.byCheck.no_severity === LIST_CAP + 5 && d.lines[0].assignees[0] === "Dana";
})());
ok("notification: type text, list link for admins/PMs, the ticket's own page for a developer", (() => {
  const d = buildDigest(flagTickets([T({ assignees: [], href: "/projects/v2/P-9/tickets/TKT-9" })], S, NOW));
  return digestNotification(d, true).url === "/desk/tickets" && digestNotification(d, false).url === "/projects/v2/P-9/tickets/TKT-9" && /1 ticket needs a look: 1 unassigned/.test(digestNotification(d, true).body)
    && digestNotification(d, true, "Tickets daily check (test data)").title.endsWith("(test data)");
})());
ok("email: every line links to its own ticket page; AI lines marked; HTML is escaped", (() => {
  const f = flagTickets([T({ title: "<b>x</b> & y", severity: null, href: "/projects/v2/P-1/tickets/TKT-1" })], S, NOW);
  const m = renderDigestEmail(buildDigest(f, { suggestions: new Map([[f[0].ticket.id, { severity: "Major", needed: "Waiting for DNS" }]]) }), "https://hub.test", false);
  return m.text.includes("https://hub.test/projects/v2/P-1/tickets/TKT-1") && m.text.includes("AI suggests: Major") && m.text.includes("Needed: Waiting for DNS")
    && m.html.includes("&lt;b&gt;x&lt;/b&gt; &amp; y") && !m.html.includes("<b>x</b>") && !m.text.includes("/desk/tickets") && m.subject === "Tickets daily check: 1 ticket";
})());
ok("labels cover every check", Object.keys(CHECK_LABEL).length === 7);

// ── The run (source rules that live outside the pure builder) ─────────────────
const run = readFileSync("src/app/api/cron/ticket-daily-check/run.ts", "utf8");
const route = readFileSync("src/app/api/cron/ticket-daily-check/route.ts", "utf8");
const sql = readFileSync("supabase/migrations/245_ticket_daily_check.sql", "utf8");
const ai = readFileSync("src/lib/desk/ticket-check-ai.ts", "utf8");
const api = readFileSync("src/app/api/v2/settings/ticket-check/route.ts", "utf8");
ok("route: x-cron-secret or staff session (authorizeCronOrStaff), maxDuration, POST", route.includes("authorizeCronOrStaff(req)") && route.includes("export const maxDuration") && route.includes("export async function POST"));
ok("run (H): the claim is a compare-and-set on last_run_at, taken before any delivery; a staff call goes through it too", /update\(\{ last_run_at: nowIso \}\)/.test(run)
  && run.includes('claim.eq("last_run_at", lastIso)') && run.includes('claim.is("last_run_at", null)') && run.indexOf("claimed?.length") < run.indexOf("createNotification(") && run.indexOf("claimed?.length") < run.indexOf("sendEmails(")
  && !route.includes("isCron"));
ok("run: a load failure puts the marker back; delivery failures never do (a retry must not send twice)", run.includes("await restore();") && (run.match(/await restore\(\)/g) ?? []).length === 2 && run.indexOf("// 7. Deliver") > run.lastIndexOf("await restore()"));
ok("run: migration 245 missing (42P01 / 42703 / PGRST205 / PGRST204) sends nothing", run.includes('"migration 245 not applied"') && /MISSING = new Set\(\["42P01", "42703", "PGRST205", "PGRST204"\]\)/.test(run));
ok("run: never throws (outer try/catch returns ok:false)", /catch \(err\) \{\s*return fail\("run", err\);/.test(run));
ok("run: tickets are paged with .range, via fetchAll", run.includes("fetchAll<TicketDb>") && run.includes("fetchAll<ProjectDb>") && !/\.limit\(/.test(run));
ok("run: every non-closed status (neq closed + not-null guard, no fixed list); deleted projects dropped; unknown project dropped; no-project tickets kept", run.includes('.not("status", "is", null).neq("status", "closed")') && !run.includes("OPEN_STATUSES") && run.includes('p?.status === "deleted"') && run.includes("if (r.project_id && !p) continue;"));
ok("run: test scope fails closed (loadTestScope throws) and test tickets are split from the main digest", run.includes("await loadTestScope(); // fails closed") && run.includes("f.ticket.isTest") && run.includes("testScope") === false);
ok("run (F1): test tickets reach Test Users only through filterRecipientsForProject, in-app only, never the model", run.includes("filterRecipientsForProject(ids.filter") && run.includes("groupTestByRecipient(test") && run.includes("testUsersOnly(testBy, roleOf)") && run.indexOf("groupTestByRecipient(test") < run.indexOf("testUsersOnly(testBy, roleOf)") && !run.includes("is_test_user === true && ") && run.includes('"Tickets daily check (test data)"') && run.includes("suggestFor(main)") && !/suggestFor\(\s*(flagged|test)/.test(run));
ok("run: a recipient lookup error fails closed (nothing sent, marker restored)", /catch \(err\) \{\s*await restore\(\);\s*return fail\("recipients", err\);/.test(run));
ok("run: deactivated staff and clients get nothing", run.includes("getInactiveHubUserIds()") && run.includes('r.role !== "client"'));
ok("run: in-app type ticket_daily_check, push off", run.includes('type: "ticket_daily_check"') && run.includes("{ push: false }"));
ok("run: email follows the 615 rule (loadEmailDelivery, off sends nothing, dry run logs, redirect marks)", run.includes("loadEmailDelivery(") && run.includes('mode === "off"') && run.includes('mode === "dry_run"') && run.includes("sendErrorForConsole(err, redirectTo)") && !/console\.\w+\([^)]*redirectTo\b(?!\))/.test(run.replace(/sendErrorForConsole\(err, redirectTo\)/g, "")));
ok("run: on-hold age from status_events; updated_at only when the table or column is missing", run.includes('loadStatusEvents("ticket"') && run.includes("instanceof MeasureUnavailable") && run.includes('onHoldSource = "updated_at"'));
ok("run: it never writes to tickets", !/from\("tickets"\)[\s\S]{0,200}\.(update|insert|delete|upsert)\(/.test(run + ai));
ok("ai: layer ticket_check via getModelConfig + getLanguageModel (617 reasoning-off path), logged, timeout, no retries, never writes to a ticket", ai.includes('LAYER = "ticket_check"') && ai.includes("getLanguageModel(") && ai.includes("logLLMInvocation(") && ai.includes("AbortSignal.timeout(") && ai.includes("maxRetries: 0") && !/model_id:\s*"/.test(ai));
ok("ai: comments from ticket_comments, then inbox_messages through source_inbox_id, then the description", ai.indexOf('from("ticket_comments")') < ai.indexOf('from("inbox_messages")') && ai.includes("sourceInboxId"));
ok("settings API: admin only, session client (RLS second gate), 409 not_migrated, validated", api.includes("getSettingsViewer(user.id)).isAdmin") && api.includes('error: "not_migrated"') && api.includes("validatePatch(") && !api.includes("adminClient"));
ok("migration 245: singleton, RLS by get_my_role(), cron 0 21 * * * from Vault, both layer CHECKs, rollback header, written-not-applied", /id\s+boolean primary key default true check \(id\)/.test(sql) && sql.includes("(select get_my_role()) in ('admin', 'super_admin')")
  && sql.includes("'0 21 * * *'") && sql.includes("vault.decrypted_secrets") && !/https?:\/\//.test(sql.replace(/--.*$/gm, "")) && (sql.match(/'email_triage','ticket_check'/g) ?? []).length === 2 && sql.includes("-- ─── Rollback (verbatim)") && sql.includes("WRITTEN, NOT APPLIED"));
ok("migration 245: no SECURITY DEFINER function, no anon grant", !/security definer/i.test(sql.replace(/--.*$/gm, "")) && sql.includes("revoke all on public.ticket_check_settings from public, anon, authenticated;"));

void Promise.all(pending).then(() => {
  if (fails) { console.log(`${fails} failed`); process.exit(1); }
  console.log("all ok");
});
