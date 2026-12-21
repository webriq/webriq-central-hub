// Task 641 — Desk morning "due today" reminder checks. Run: node_modules/.bin/tsx _docs/task/641-due-today.check.ts
// No database, no AI, no email, made-up data only: an in-memory stand-in for adminClient (641-fake-db.ts) and stubs for the bell, the email and the permission lookup.
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fake, tables, errors, reset, type Row } from "./641-fake-db";
import { groupDue, hasContent, manilaYmd, parseSettingsRow, filterDeskRecipients, recipientLists, reminderNotification, renderReminderEmail, skipReason, validatePatch, LIST_CAP, type DueItem, type DueTodaySettings } from "../../src/lib/desk/due-today";
import { buildCard } from "../../src/lib/scorecard/ticket-sla-card";
import { pickVersion, type SlaVersion } from "../../src/lib/scorecard/sla-versions";
import { ticketFacts, runningHold, type SlaRulesFor, type TicketSlaRow } from "../../src/lib/scorecard/ticket-sla";
import type { SlaSeverity } from "../../src/lib/scorecard/severity";

let n = 0;

/** Task 649 PR3: pickRecipients was replaced by recipientLists + filterDeskRecipients; this is the same question asked the new way (roles and named people → ids). */
const pickRecipients = (s: { recipientRoles: string[]; recipientProfileIds: string[] }, staff: { id: string; role: string | null }[], inactive: ReadonlySet<string>, canView: (r: string) => boolean) =>
  filterDeskRecipients(recipientLists([], s as never, { pmIds: staff.filter((p) => p.role === "pm").map((p) => p.id), adminIds: staff.filter((p) => p.role === "admin" || p.role === "super_admin").map((p) => p.id), projectPmIds: new Map() }, { mode: "all_pm", profileIds: [] }).keys(), staff, inactive, canView);
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("PASS", name); };

// ── Stubs for the modules that touch the outside world ──
const W = path.resolve(__dirname, "../..");
const notes: { id: string; payload: { type: string; title: string; body: string; url?: string }; opts?: { push?: boolean } }[] = [];
const emails: { to: string; subject: string; total: number; test: unknown }[] = [];
const failNotify = new Set<string>();
const inactive = new Set<string>();
let delivery: { mode: string; redirect: { to: string[] } | null } = { mode: "live", redirect: null };
function stub(rel: string, exports: Record<string, unknown>) {
  const file = path.join(W, rel);
  const m = new Module(file); m.filename = file; m.loaded = true; m.exports = exports;
  (Module as unknown as { _cache: Record<string, unknown> })._cache[file] = m;
}
stub("src/lib/supabase/admin.ts", { adminClient: fake });
stub("src/lib/notifications/index.ts", { createNotification: async (id: string, payload: (typeof notes)[number]["payload"], opts?: { push?: boolean }) => { if (failNotify.has(id)) throw new Error("bell down"); notes.push({ id, payload, opts }); } });
stub("src/lib/email/desk-due-today-email.ts", { sendDueTodayEmail: async (to: string, g: { total: number }, _ymd: string, test: unknown) => { emails.push({ to, subject: "", total: g.total, test }); } });
stub("src/lib/supabase/server.ts", { createClient: async () => { throw new Error("no cookie session on the cron path"); } });
stub("src/lib/escalation/email-delivery.ts", { loadEmailDelivery: async () => delivery, loadFullNames: async () => new Map<string, string | null>() });

// ── made-up tickets ──
let vid = 1;
const ver = (severity: SlaSeverity, reply: number, close: number): SlaVersion => ({ id: vid++, severity, reply_days: reply, close_days: close, effective_from: "2026-01-01T00:00:00Z", set_by: null, set_at: "2026-01-01T00:00:00Z", based_on: null });
const VERSIONS = [ver("critical", 0, 0), ver("high", 0, 1), ver("normal", 1, 3), ver("low", 1, 5)];
const forTicket: SlaRulesFor = (sev, at) => { const v = pickVersion(VERSIONS, sev, at)!; return { response: { value: v.reply_days, unit: "business_days" }, resolution: { value: v.close_days, unit: "business_days" }, window: { startMinute: 420, endMinute: 1140 } }; };
const row = (id: string, o: Partial<TicketSlaRow> = {}): TicketSlaRow => ({ id, ticket_id: `TKT-${id}`, subject: `Made-up subject ${id}`, priority: "normal", status: "open", created_at: "2026-12-17T02:00:00Z", updated_at: "2026-12-17T02:00:00Z", first_response_at: null, resolved_at: null, ...o });
type Ev = { at: string; to_status: string | null; reason: string | null };
const item = (r: TicketSlaRow, now: string, events: Ev[] = [], customer: string | null = "Made-up Co"): DueItem => ({ facts: ticketFacts({ row: r, events, forTicket, holidays: new Set(), nowIso: now, lastReply: null, override: null }), customerName: customer });
const ids = (l: { id: string }[]) => l.map((x) => x.id);

async function main() {
  const FRI = "2026-12-18T00:05:00Z"; // 08:05 Manila, Friday 18 Dec
  await ok("grouping: reply due today, close due today, overdue; one group per ticket; the other open leg is named", () => {
    const items = [
      item(row("a"), FRI),                                                                            // created Dec 17: reply due Dec 18, close Dec 20
      item(row("b", { created_at: "2026-12-15T02:00:00Z" }), FRI),                                    // reply due Dec 16 (overdue 2 days), close Dec 18 (today)
      item(row("c", { created_at: "2026-12-15T02:00:00Z", first_response_at: "2026-12-15T05:00:00Z" }), FRI), // replied; close due Dec 18
      item(row("d", { priority: "high" }), FRI),                                                      // reply due Dec 17: overdue 1 day
      item(row("e", { created_at: "2026-12-18T01:00:00Z" }), FRI),                                    // created today: nothing due
      item(row("f", { priority: "critical", created_at: "2026-12-18T00:01:00Z" }), FRI),               // critical: reply and close both due today
    ];
    const g = groupDue(items, FRI);
    assert.deepEqual(ids(g.reply_today).sort(), ["a", "f"]);
    assert.deepEqual(ids(g.close_today), ["c"]);
    assert.deepEqual(ids(g.overdue).sort(), ["b", "d"]);
    assert.equal(g.total, 5);
    const by = (k: "reply_today" | "close_today" | "overdue", id: string) => g[k].find((l) => l.id === id)!;
    assert.equal(by("reply_today", "a").detail, "First reply due today. Close due Dec 20, 2026");
    assert.equal(by("overdue", "b").detail, "First reply overdue by 2 days. Close due today");
    assert.equal(by("close_today", "c").detail, "Close due today");
  });
  await ok("every line carries number, subject, customer, severity, due date and a /desk/inbox link", () => {
    const g = groupDue([item(row("a"), FRI, [], "Made-up Co")], FRI);
    const l = g.reply_today[0];
    assert.deepEqual({ ...l }, { id: "a", displayId: "TKT-a", subject: "Made-up subject a", customer: "Made-up Co", severity: "Normal", dueDate: "2026-12-18", detail: "First reply due today. Close due Dec 20, 2026", href: "/desk/inbox/a" });
  });
  await ok("high priority created Dec 17: reply overdue and close due today, as one Overdue line", () => {
    const g = groupDue([item(row("d", { priority: "high" }), FRI)], FRI);
    assert.equal(g.overdue.length, 1); assert.equal(g.overdue[0].detail, "First reply overdue by 1 day. Close due Dec 18, 2026".replace("Dec 18, 2026", "today"));
  });
  await ok("sorted by severity, then due date, then ticket number", () => {
    const g = groupDue([item(row("2", { priority: "low", created_at: "2026-12-12T02:00:00Z", first_response_at: "2026-12-12T03:00:00Z" }), FRI), item(row("10", { priority: "critical", created_at: "2026-12-10T02:00:00Z" }), FRI), item(row("9", { priority: "critical", created_at: "2026-12-10T02:00:00Z" }), FRI)], FRI);
    assert.deepEqual(ids(g.overdue), ["9", "10", "2"]);
  });
  await ok("Manila midnight: 15:59:59Z is still Dec 17 (due today), 16:00:00Z is Dec 18 (overdue)", () => {
    const t = row("m", { created_at: "2026-12-16T02:00:00Z" }); // reply due end of Dec 17
    assert.deepEqual(ids(groupDue([item(t, "2026-12-17T15:59:59Z")], "2026-12-17T15:59:59Z").reply_today), ["m"]);
    const late = groupDue([item(t, "2026-12-17T16:00:00Z")], "2026-12-17T16:00:00Z");
    assert.deepEqual(ids(late.overdue), ["m"]); assert.equal(late.reply_today.length, 0);
    assert.equal(manilaYmd("2026-12-17T16:00:00Z"), "2026-12-18");
  });
  await ok("weekends count: the same list on a Saturday and a Sunday", () => {
    const t = row("w", { created_at: "2026-12-16T02:00:00Z", first_response_at: "2026-12-16T03:00:00Z" }); // close due Dec 19 (Sat)
    const sat = "2026-12-19T00:05:00Z";
    assert.deepEqual(ids(groupDue([item(t, sat)], sat).close_today), ["w"]);
    const sun = "2026-12-20T00:05:00Z"; // Sunday: now overdue by 1
    assert.deepEqual(ids(groupDue([item(t, sun)], sun).overdue), ["w"]);
  });
  await ok("an empty list has no content (nothing is sent)", () => {
    const g = groupDue([item(row("e", { created_at: "2026-12-18T01:00:00Z" }), FRI)], FRI);
    assert.equal(hasContent(g), false); assert.equal(g.total, 0);
    assert.equal(hasContent(groupDue([], FRI)), false);
  });
  await ok("a waiting_on_client hold that moves the deadline keeps the ticket out; the lines agree with the ticket card's dates and states", () => {
    const ev: Ev[] = [{ at: "2026-12-16T02:00:00Z", to_status: "on_hold", reason: "waiting_on_client" }];
    const held = item(row("h", { status: "on_hold", created_at: "2026-12-15T02:00:00Z", first_response_at: "2026-12-15T03:00:00Z" }), FRI, ev);
    assert.equal(groupDue([held], FRI).total, 0, "the hold moved the close from Dec 18 to Dec 20: not due today");
    const card = buildCard({ facts: held.facts, nowIso: FRI, replyValue: 1, replyUnit: "business_days", closeValue: 3, closeUnit: "business_days", hold: runningHold({ status: "on_hold", events: ev, createdAt: "2026-12-15T02:00:00Z", rule: { value: 3, unit: "business_days" }, window: { startMinute: 0, endMinute: 1 }, holidays: new Set(), nowIso: FRI }) }, "2026-12-trial");
    assert.equal(card.close.dueDate, "2026-12-20");
  });
  await ok("agreement with the ticket card: for 3,000 random tickets the group follows the card's two legs and the dates are the card's dates", () => {
    let seed = 641;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const sev = ["critical", "high", "normal", "low"] as const;
    for (let i = 0; i < 3000; i++) {
      const created = new Date(Date.parse("2026-12-01T00:00:00Z") + Math.floor(rnd() * 25 * 86_400_000)).toISOString();
      const replied = rnd() < 0.5 ? new Date(Date.parse(created) + Math.floor(rnd() * 5 * 86_400_000)).toISOString() : null;
      const now = new Date(Date.parse("2026-12-10T00:00:00Z") + Math.floor(rnd() * 20 * 86_400_000)).toISOString();
      const r = row(String(i), { priority: sev[Math.floor(rnd() * 4)], created_at: created, first_response_at: replied && Date.parse(replied) <= Date.parse(now) ? replied : null });
      const it = item(r, now);
      const g = groupDue([it], now);
      const c = buildCard({ facts: it.facts, nowIso: now, replyValue: 0, replyUnit: "business_days", closeValue: 0, closeUnit: "business_days", hold: null }, "2026-12-trial");
      const replyOpen = !it.facts.first_response_at;
      const expected = (replyOpen && c.reply.state === "overdue") || c.close.state === "overdue" ? "overdue" : replyOpen && c.reply.state === "due_today" ? "reply_today" : c.close.state === "due_today" ? "close_today" : null;
      const got = g.overdue.length ? "overdue" : g.reply_today.length ? "reply_today" : g.close_today.length ? "close_today" : null;
      assert.equal(got, expected, `${r.priority} created ${created} replied ${replied} now ${now}`);
      const line = [...g.overdue, ...g.reply_today, ...g.close_today][0];
      if (line && got === "reply_today") assert.equal(line.dueDate, c.reply.dueDate);
      if (line && got === "close_today") assert.equal(line.dueDate, c.close.dueDate);
    }
  });
  await ok("more than the cap: each group is cut at 25 and says how many more", () => {
    const many = Array.from({ length: 30 }, (_, i) => item(row(String(i + 100), { created_at: "2026-12-10T02:00:00Z" }), FRI));
    const g = groupDue(many, FRI);
    assert.equal(g.overdue.length, LIST_CAP); assert.equal(g.more.overdue, 5); assert.equal(g.total, 30);
    assert.match(renderReminderEmail(g, "https://hub.example", "2026-12-18").text, /and 5 more in Desk › Inbox/);
  });
  await ok("the bell and the email: wording, links, phone-friendly html", () => {
    const g = groupDue([item(row("a"), FRI), item(row("b", { created_at: "2026-12-15T02:00:00Z" }), FRI)], FRI);
    const bell = reminderNotification(g);
    assert.equal(bell.title, "Desk tickets due today"); assert.equal(bell.body, "Reply due today: 1 · Overdue: 1 (Manila time)");
    assert.equal(reminderNotification(groupDue([item(row("b", { created_at: "2026-12-15T02:00:00Z" }), FRI)], FRI)).title, "Desk tickets overdue"); assert.equal(bell.url, "/desk/inbox/a");
    const m = renderReminderEmail(g, "https://hub.example", "2026-12-18");
    assert.equal(m.subject, "Desk reminder: 2 tickets due today or overdue (Dec 18, 2026)");
    assert.match(m.text, /REPLY DUE TODAY \(1\)[\s\S]*https:\/\/hub\.example\/desk\/inbox\/a/); assert.match(m.text, /OVERDUE \(1\)/);
    assert.match(m.html, /max-width:560px/); assert.match(m.html, /font-size:16px/); assert.ok(!/<table/i.test(m.html));
    assert.match(m.html, /<a href="https:\/\/hub\.example\/desk\/inbox\/b" style="display:inline-block;padding:13px 0[^"]*">Open TKT-b<\/a>/);
    assert.ok(m.html.includes("<strong>TKT-b</strong>"), "the number stays text");
    assert.ok(m.html.includes("Due means by the end of the day, Manila time. You get this because you&#39;re picked".replace("&#39;", "'")) && m.html.includes("Settings › Desk reminder."));
    assert.ok(m.text.endsWith("\n\nDue means by the end of the day, Manila time. You get this because you're picked in Settings › Desk reminder.\n"), "the plain-text part has the footer on its own lines");
    const html = renderReminderEmail(groupDue([{ ...item(row("x", { subject: "<b>bad</b> & \"q\"" }), FRI), customerName: "A&B" }], FRI), "https://hub.example", "2026-12-18").html;
    assert.ok(html.includes("&lt;b&gt;bad&lt;/b&gt; &amp; &quot;q&quot;") && html.includes("A&amp;B"));
  });

  // ── settings and the once-a-day guard ──
  await ok("settings row parsing and validation", () => {
    assert.deepEqual(parseSettingsRow(null), { enabled: false, recipientRoles: [], recipientProfileIds: [], lastRunAt: null });
    assert.deepEqual(parseSettingsRow({ enabled: true, recipient_roles: ["admins", "bogus", "admins"], recipient_profile_ids: ["u1", 7], last_run_at: "2026-12-18T00:00:00Z" }), { enabled: true, recipientRoles: ["admins"], recipientProfileIds: ["u1"], lastRunAt: "2026-12-18T00:00:00Z" });
    const U = "11111111-1111-4111-8111-111111111111";
    assert.deepEqual(validatePatch({ enabled: true, recipient_roles: ["all_pm"], recipient_profile_ids: [U, U] }), { ok: true, set: { enabled: true, recipient_roles: ["all_pm"], recipient_profile_ids: [U] } });
    for (const bad of [null, [], {}, { enabled: "yes" }, { recipient_roles: ["developer"] }, { recipient_profile_ids: ["nope"] }, { run_days: "daily" }, { recipient_profile_ids: Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }]) assert.equal(validatePatch(bad).ok, false, JSON.stringify(bad)?.slice(0, 40));
  });
  await ok("once a day on the Manila calendar, every day of the week", () => {
    const on: DueTodaySettings = { enabled: true, recipientRoles: [], recipientProfileIds: [], lastRunAt: null };
    assert.equal(skipReason({ ...on, enabled: false }, new Date(FRI)), "off");
    assert.equal(skipReason(on, new Date(FRI)), null);
    for (const d of ["2026-12-19T00:05:00Z", "2026-12-20T00:05:00Z"]) assert.equal(skipReason(on, new Date(d)), null, `runs on ${d}`);
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-18T00:05:10Z" }, new Date("2026-12-18T00:06:00Z")), "already sent today");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T00:00:05Z" }, new Date("2026-12-18T00:05:00Z")), null, "yesterday's claim does not block today");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T16:00:00Z" }, new Date("2026-12-18T00:05:00Z")), "already sent today", "a claim at Manila midnight is today's");
  });

  // Task 643: the job moved to 06:00 Manila = 22:00 UTC the day before. The claim is by Manila calendar day, so nothing in the code changes; prove the edges.
  await ok("task 643: the 06:00 Manila run (22:00 UTC) is the next Manila day, and still once a day around both midnights", () => {
    const on: DueTodaySettings = { enabled: true, recipientRoles: [], recipientProfileIds: [], lastRunAt: null };
    assert.equal(manilaYmd("2026-12-17T21:59:59Z"), "2026-12-18");
    assert.equal(manilaYmd("2026-12-17T22:00:00Z"), "2026-12-18", "a 22:00 UTC run counts as the next Manila day");
    assert.equal(manilaYmd("2026-12-17T15:59:59.999Z"), "2026-12-17");
    assert.equal(manilaYmd("2026-12-17T16:00:00Z"), "2026-12-18");
    // yesterday's 06:00 run (Dec 16 22:00Z = Dec 17 Manila) never blocks today's (Dec 17 22:00Z = Dec 18 Manila)
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-16T22:00:00Z" }, new Date("2026-12-17T22:00:00Z")), null, "the next day's 06:00 run goes ahead");
    // two runs in one Manila day send once: 21:59:59Z and 22:00:00Z are both Dec 18 Manila
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T21:59:59Z" }, new Date("2026-12-17T22:00:00Z")), "already sent today");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T22:00:00Z" }, new Date("2026-12-17T22:00:30Z")), "already sent today", "a retry 30 s later");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T22:00:00Z" }, new Date("2026-12-18T15:59:59.999Z")), "already sent today", "same Manila day up to its last millisecond");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T22:00:00Z" }, new Date("2026-12-18T16:00:00Z")), null, "Manila midnight starts a new day");
    assert.equal(skipReason({ ...on, lastRunAt: "2026-12-17T15:59:59.999Z" }, new Date("2026-12-17T16:00:00Z")), null, "a claim in the last ms of Dec 17 does not block Dec 18");
    // at 22:00Z Dec 17 it is already Dec 18 in Manila: a ticket due at the end of Dec 18 is "due today" (not yet overdue), one due Dec 17 is overdue
    const now = "2026-12-17T22:00:00Z";
    const due18 = groupDue([item(row("t18", { created_at: "2026-12-17T02:00:00Z" }), now)], now);
    const over = groupDue([item(row("t17", { created_at: "2026-12-15T02:00:00Z" }), now)], now);
    assert.deepEqual(ids(due18.reply_today), ["t18"], "reply due Dec 18 Manila is due today at 22:00Z Dec 17");
    assert.deepEqual(ids(over.overdue), ["t17"], "reply due Dec 16 is overdue");
  });

  // ── who gets it ──
  await ok("recipients: admins, PMs and named people; never clients, inactive staff or roles without Desk Inbox access", () => {
    const staff = [
      { id: "adm", role: "admin" }, { id: "sup", role: "super_admin" }, { id: "pm1", role: "pm" }, { id: "dev", role: "developer" }, { id: "hr1", role: "hr" },
      { id: "cli", role: "client" }, { id: "gone", role: "pm" }, { id: "norole", role: null },
    ];
    const can = (r: string) => ({ admin: true, super_admin: true, pm: true, developer: true, hr: false })[r as "admin"] === true;
    const all = pickRecipients({ recipientRoles: ["admins", "all_pm"], recipientProfileIds: ["dev", "hr1", "cli", "norole"] }, staff, new Set(["gone"]), can);
    assert.deepEqual(all.ids.sort(), ["adm", "dev", "pm1", "sup"]);
    assert.equal(all.skippedNoAccess, 1, "hr1 is named but has no Desk Inbox access");
    assert.deepEqual(pickRecipients({ recipientRoles: [], recipientProfileIds: [] }, staff, new Set(), can).ids, []);
    assert.deepEqual(pickRecipients({ recipientRoles: ["all_pm"], recipientProfileIds: [] }, staff, new Set(["gone"]), can).ids, ["pm1"]);
  });

  // ── the run, end to end against the stand-in ──
  const dataMod = await import("../../src/lib/desk/due-today-data");
  let override: ((now: Date) => Promise<DueItem[]>) | null = null;
  stub("src/lib/desk/due-today-data.ts", { loadOpenDueItems: (now: Date) => (override ? override(now) : dataMod.loadOpenDueItems(now)) });
  const { runDueToday } = await import("../../src/app/api/cron/desk-due-today/run");
  const ADM = "00000000-0000-4000-8000-0000000000a1", PM1 = "00000000-0000-4000-8000-0000000000b1", DEV = "00000000-0000-4000-8000-0000000000c1", HR = "00000000-0000-4000-8000-0000000000d1", CLI = "00000000-0000-4000-8000-0000000000e1", OFF = "00000000-0000-4000-8000-0000000000f1";
  const setup = (s: Partial<Row> = {}) => {
    reset(); notes.length = 0; emails.length = 0; failNotify.clear(); inactive.clear(); override = null; delivery = { mode: "live", redirect: null };
    tables.role_permissions = [{ role: "developer", action: "desk.view_inbox", scope: "all", params: null }]; // Settings gave developers the Inbox (catalog default is none)
    tables.desk_due_today_settings = [{ id: true, enabled: true, recipient_roles: ["admins"], recipient_profile_ids: [], last_run_at: null, ...s }];
    tables.profiles = [{ id: ADM, role: "admin" }, { id: PM1, role: "pm" }, { id: DEV, role: "developer" }, { id: HR, role: "hr" }, { id: CLI, role: "client" }, { id: OFF, role: "pm" }];
    tables.hub_users = [ADM, PM1, DEV, HR, CLI, OFF].map((id) => ({ id, email: `${id.slice(-2)}@example.test`, status: inactive.has(id) ? "inactive" : "active" }));
    override = async (now) => [item(row("a"), now.toISOString()), item(row("b", { created_at: "2026-12-15T02:00:00Z" }), now.toISOString())];
  };
  const NOW = new Date(FRI);
  await ok("run: sends one bell (no push) and one email per recipient with the same full list", async () => {
    setup({ recipient_roles: ["admins", "all_pm"], recipient_profile_ids: [DEV, HR, CLI] });
    inactive.add(OFF); tables.hub_users.forEach((u) => { if (inactive.has(u.id as string)) u.status = "inactive"; });
    const r = await runDueToday(NOW);
    assert.equal(r.ok, true); assert.equal(r.sent, true); assert.equal(r.tickets, 2);
    assert.deepEqual(notes.map((x) => x.id).sort(), [ADM, DEV, PM1].sort());
    assert.ok(notes.every((x) => x.payload.type === "desk_due_today" && x.opts?.push === false && x.payload.url === "/desk/inbox/a"));
    assert.equal(new Set(notes.map((x) => x.payload.body)).size, 1, "everyone gets the same list");
    assert.equal(emails.length, 3); assert.ok(emails.every((e) => e.total === 2));
    assert.equal(r.skippedNoAccess, 1, "hr has no Desk Inbox access");
    assert.equal(notes.some((x) => [CLI, HR, OFF].includes(x.id)), false);
  });
  await ok("run: permissions come from role_permissions through the service client on the cron path (Settings changes count)", async () => {
    setup({ recipient_roles: ["all_pm"], recipient_profile_ids: [DEV] });
    tables.role_permissions = [{ role: "pm", action: "desk.view_inbox", scope: "none", params: null }, { role: "developer", action: "desk.view_inbox", scope: "all", params: null }];
    const r = await runDueToday(NOW);
    assert.deepEqual(notes.map((x) => x.id), [DEV], "pm switched to none is skipped; the developer given the Inbox gets it");
    assert.equal(r.skippedNoAccess, 2, "both PMs skipped");
    setup({ recipient_roles: ["all_pm"], recipient_profile_ids: [DEV] }); tables.role_permissions = [];
    await runDueToday(NOW);
    assert.deepEqual(notes.map((x) => x.id).sort(), [PM1, OFF].sort(), "with no rows the catalog defaults apply: pm yes, developer no");
  });
  await ok("run: a failed read of inactive users is a load failure: claim restored, nothing sent", async () => {
    setup(); errors.hub_users = { code: "XX000", message: "down" };
    const r = await runDueToday(NOW);
    assert.deepEqual([r.ok, r.sent, r.reason], [false, false, "load failed"]);
    assert.equal(notes.length + emails.length, 0); assert.equal((tables.desk_due_today_settings[0] as Row).last_run_at, null);
    delete errors.hub_users; assert.equal((await runDueToday(NOW)).sent, true, "the next call retries");
  });
  await ok("run: called twice (and in parallel) it sends once; the next Manila day sends again", async () => {
    setup();
    const [r1, r2] = await Promise.all([runDueToday(NOW), runDueToday(NOW)]);
    assert.equal([r1, r2].filter((r) => r.sent).length, 1, "exactly one of two parallel calls sends");
    assert.ok([r1, r2].some((r) => r.reason === "already claimed" || r.reason === "already sent today"));
    const again = await runDueToday(new Date("2026-12-18T01:00:00Z"));
    assert.equal(again.sent, false); assert.equal(again.reason, "already sent today");
    assert.equal(notes.length, 1);
    const next = await runDueToday(new Date("2026-12-19T00:05:00Z")); // Saturday
    assert.equal(next.sent, true); assert.equal(notes.length, 2);
  });
  await ok("run: an empty list sends nothing; the day's claim stays (one run a day), so a second call also sends nothing", async () => {
    setup(); override = async () => [];
    const r = await runDueToday(NOW);
    assert.equal(r.sent, false); assert.equal(r.reason, "nothing due"); assert.equal(notes.length + emails.length, 0);
    const s = tables.desk_due_today_settings[0] as Row; assert.equal(typeof s.last_run_at, "string");
    override = async (now) => [item(row("a"), now.toISOString())];
    assert.equal((await runDueToday(new Date("2026-12-18T02:00:00Z"))).reason, "already sent today");
    assert.equal((await runDueToday(new Date("2026-12-19T00:05:00Z"))).sent, true, "the next Manila day runs again");
  });
  await ok("run: off, no row, migration missing", async () => {
    setup({ enabled: false }); assert.equal((await runDueToday(NOW)).reason, "off");
    setup(); tables.desk_due_today_settings = []; assert.equal((await runDueToday(NOW)).reason, "no settings row");
    setup(); errors.desk_due_today_settings = { code: "42P01", message: "x" }; const m = await runDueToday(NOW);
    assert.deepEqual([m.ok, m.sent, m.reason], [true, false, "migration 260 not applied"]);
    assert.equal(notes.length, 0);
  });
  await ok("run: a failure while loading puts the day's claim back and sends nothing, so the next call retries", async () => {
    setup(); override = async () => { throw new Error("read failed"); };
    const r = await runDueToday(NOW);
    assert.deepEqual([r.ok, r.sent], [false, false]);
    assert.equal((tables.desk_due_today_settings[0] as Row).last_run_at, null);
    override = async (now) => [item(row("a"), now.toISOString())];
    assert.equal((await runDueToday(NOW)).sent, true);
  });
  await ok("run: one recipient's bell failing does not stop the others", async () => {
    setup({ recipient_roles: ["admins", "all_pm"] }); failNotify.add(ADM);
    const r = await runDueToday(NOW);
    assert.equal(r.inAppFailed, 1); assert.deepEqual(notes.map((x) => x.id).sort(), [PM1, OFF].sort());
  });
  await ok("run: email follows the escalation mode: off sends none, dry run sends none, test redirect is passed through", async () => {
    setup(); delivery = { mode: "off", redirect: null }; await runDueToday(NOW); assert.equal(emails.length, 0); assert.equal(notes.length, 1);
    setup(); delivery = { mode: "dry_run", redirect: null }; await runDueToday(NOW); assert.equal(emails.length, 0);
    setup(); delivery = { mode: "live", redirect: { to: ["qa@example.test"] } }; await runDueToday(NOW);
    assert.equal(emails.length, 1); assert.deepEqual((emails[0].test as { to: string[] }).to, ["qa@example.test"]);
  });
  await ok("run: nobody picked, or nobody with access: nothing sent, and the day is still used", async () => {
    setup({ recipient_roles: [] }); const r = await runDueToday(NOW);
    assert.equal(r.sent, false); assert.equal(r.reason, "no recipients");
    setup({ recipient_roles: [], recipient_profile_ids: [HR] }); assert.equal((await runDueToday(NOW)).reason, "no recipients");
  });

  // ── the data loader: the SLA page's exclusions, test tickets and agreement with the card ──
  await ok("loader: open, counted tickets only; test, deleted, tagged, outside Projects that count and Counted-as-Met tickets are left out", async () => {
    reset(); override = null;
    const T = (id: string, o: Row = {}): Row => ({ id, ticket_id: `TKT-${id}`, subject: `s${id}`, priority: "normal", status: "open", created_at: "2026-12-17T02:00:00Z", updated_at: "2026-12-17T02:00:00Z", first_response_at: null, resolved_at: null, customer_id: "C1", deleted_at: null, not_a_ticket_kind: null, ...o });
    tables.inbox = [T("ok1"), T("closed", { status: "closed" }), T("del", { deleted_at: "2026-12-17T05:00:00Z" }), T("tag", { not_a_ticket_kind: "spam" }), T("test", { customer_id: "CT" }),
      T("outside", { customer_id: "C2" }), T("nocust", { customer_id: null }), T("met", { customer_id: "C1", created_at: "2026-12-15T02:00:00Z" })];
    tables.customers = [{ customer_id: "C1", company_name: "Counted Co", is_test: false }, { customer_id: "C2", company_name: "Uncounted Co", is_test: false }, { customer_id: "CT", company_name: "Test Co", is_test: true }];
    tables.projects = [{ id: "P1", project_id: "WRQ-1", name: "p1", customer_id: "C1", kickoff_confirmed_at: null, external_project_id: null, is_test: false }, { id: "P2", project_id: "WRQ-2", name: "p2", customer_id: "C2", kickoff_confirmed_at: null, external_project_id: null, is_test: false }];
    tables.performance_project_scope = [{ quarter: "2026-12-trial", project_id: "P1", counts: true }, { quarter: "2026-12-trial", project_id: "P2", counts: false }];
    tables.performance_ticket_override = [{ quarter: "2026-12-trial", inbox_id: "met", reason: "Made-up reason text", set_by: null }];
    tables.sla_policy_versions = VERSIONS as unknown as Row[];
    tables.sla_policies = [];
    tables.status_events = []; tables.profiles = [];
    const items = await dataMod.loadOpenDueItems(NOW);
    assert.deepEqual(items.map((i) => i.facts.id).sort(), ["nocust", "ok1"]);
    assert.equal(items.find((i) => i.facts.id === "ok1")!.customerName, "Counted Co");
    assert.ok(!tables.status_events.length);
  });
  await ok("loader: no list for the quarter means every customer counts; a hold from status_events moves the deadline exactly as on the card", async () => {
    tables.performance_project_scope = []; tables.performance_ticket_override = [];
    tables.inbox = [{ id: "held", ticket_id: "TKT-held", subject: "s", priority: "normal", status: "on_hold", created_at: "2026-12-15T02:00:00Z", updated_at: "2026-12-15T02:00:00Z", first_response_at: "2026-12-15T03:00:00Z", resolved_at: null, customer_id: "C2", deleted_at: null, not_a_ticket_kind: null },
      { id: "plain", ticket_id: "TKT-plain", subject: "s", priority: "normal", status: "open", created_at: "2026-12-15T02:00:00Z", updated_at: "2026-12-15T02:00:00Z", first_response_at: "2026-12-15T03:00:00Z", resolved_at: null, customer_id: "C2", deleted_at: null, not_a_ticket_kind: null }];
    tables.status_events = [{ entity_type: "inbox", entity_id: "held", to_status: "on_hold", reason: "waiting_on_client", at: "2026-12-16T02:00:00Z" }];
    const items = await dataMod.loadOpenDueItems(NOW);
    const g = groupDue(items, NOW.toISOString());
    assert.deepEqual(ids(g.close_today), ["plain"]); assert.equal(g.total, 1);
    const held = items.find((i) => i.facts.id === "held")!;
    assert.equal(manilaYmd(held.facts.resolutionDeadline), "2026-12-20");
  });
  await ok("loader: a read error throws (the run then restores its claim and sends nothing); the calendar-day rule only", async () => {
    errors.status_events = { code: "XX000", message: "boom" };
    await assert.rejects(dataMod.loadOpenDueItems(NOW), /boom/);
    delete errors.status_events;
    const src = readFileSync("src/lib/desk/due-today-data.ts", "utf8");
    assert.ok(src.includes('SLA_DEADLINE_MODE !== "calendar_days"'));
  });
  await ok("source: cron route, authorization, migration and the Settings wiring", () => {
    const route = readFileSync("src/app/api/cron/desk-due-today/route.ts", "utf8");
    assert.ok(route.includes("authorizeCronOrStaff(req)") && route.includes("runDueToday(new Date())"));
    const sql = readFileSync("supabase/migrations/260_desk_due_today_reminder.sql", "utf8");
    assert.ok(sql.includes("'0 0 * * *'") && sql.includes("'app_base_url'") && sql.includes("'cron_secret_key'") && sql.includes("/api/cron/desk-due-today"));
    assert.ok(sql.includes("where s.url is not null and s.secret is not null"), "cron does nothing quietly when a Vault secret is gone");
    assert.ok(/revoke all on public\.desk_due_today_settings from public, anon, authenticated/.test(sql) && /get_my_role\(\)\) in \('admin', 'super_admin'\)/.test(sql));
    // 261 (task 643): schedule only, guarded, no command; the rollback goes back to 08:00; the wording says 06:00
    const m261 = readFileSync("supabase/migrations/261_desk_reminder_0600.sql", "utf8");
    assert.ok(m261.includes("schedule := '0 22 * * *'") && !/command\s*:=/.test(m261) && !m261.includes("net.http_post") && m261.includes("raise notice") && m261.includes("jobname = 'desk-due-today'"));
    assert.ok(!m261.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n").includes("0 0 * * *"), "261's code sets 06:00 only (08:00 appears only in comments)");
    const d261 = readFileSync("supabase/rollbacks/261_down.sql", "utf8");
    assert.ok(d261.includes("schedule := '0 0 * * *'") && !/command\s*:=/.test(d261));
    assert.ok(readFileSync("src/lib/desk/due-today.ts", "utf8").includes('RUN_TIME_TEXT = "06:00 Manila, every day"'));
    assert.ok(readFileSync("supabase/rollbacks/260_down.sql", "utf8").includes("drop table if exists public.desk_due_today_settings"));
    const api = readFileSync("src/app/api/v2/settings/desk-due-today/route.ts", "utf8");
    assert.ok(api.includes("isAdmin") && api.includes("status: 403") && api.includes("not_migrated"));
    assert.ok(!/adminClient/.test(api), "the Settings API uses the session client (RLS is the second gate)");
  });
  console.log(`641 due-today check: ${n} ok`);
}
main().catch((e) => { console.error(e); process.exit(1); });
