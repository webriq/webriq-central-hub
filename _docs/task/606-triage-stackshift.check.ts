// Task 606 — AI triage of NEW StackShift help desk tickets: checks. Run with `npx tsx _docs/task/606-triage-stackshift.check.ts`.
// No database and no model call: the poll's after-insert triage runs with injected fakes, the both-paths rule runs on a tiny in-memory
// store, and the last block reads the route / create / sync source for the order rules that live outside the pure module.
import { readFileSync } from "node:fs";
import {
  STACKSHIFT_TRIAGE_MAX_AGE_MS, directTriageSkip, keepsAiPriority, pollTriageSkip, triageStoredTicket, type StoredTriageDeps, type StoredTriageTicket,
} from "../../src/lib/desk/triage-stackshift";
import { routeTriage, type Triage, type TriageMode } from "../../src/lib/desk/triage";
import { buildDigest, channelLabel, renderDigestEmail, type DigestItem } from "../../src/lib/desk/triage-digest";
import type { ThreadTriage } from "../../src/lib/desk/triage-server";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const NOW = Date.parse("2026-12-10T02:00:00Z");

// ── Which poll tickets are triaged ───────────────────────────────────────────
const fresh = { mode: "dry_run" as TriageMode, openingInserted: true, hasDirectTwin: false, hasMailDuplicate: false, status: "open", createdAt: "2026-12-09T21:50:00Z", nowMs: NOW };
ok("new poll ticket (opening thread stored this run) → triaged", pollTriageSkip(fresh) === null);
ok("live mode too", pollTriageSkip({ ...fresh, mode: "live" }) === null);
ok("off → skipped before anything else", pollTriageSkip({ ...fresh, mode: "off" }) === "off");
ok("reply / update (opening thread already stored) → not triaged", pollTriageSkip({ ...fresh, openingInserted: false }) === "not new");
ok("Desk copy of a ticket the direct API already holds → not triaged again", pollTriageSkip({ ...fresh, hasDirectTwin: true }) === "direct twin");
ok("Desk copy of an email-poll ticket (task 441 duplicate) → not triaged again", pollTriageSkip({ ...fresh, hasMailDuplicate: true }) === "email duplicate");
ok("closed when first seen → not triaged", pollTriageSkip({ ...fresh, status: "closed" }) === "closed");
ok("on hold is still triaged", pollTriageSkip({ ...fresh, status: "on_hold" }) === null);
ok("created more than 7 days before the Hub saw it → not triaged", pollTriageSkip({ ...fresh, createdAt: new Date(NOW - STACKSHIFT_TRIAGE_MAX_AGE_MS - 60_000).toISOString() }) === "older than 7 days");
ok("4 days old (Desk search lag) → still triaged", pollTriageSkip({ ...fresh, createdAt: new Date(NOW - 4 * 86_400_000).toISOString() }) === null);
ok("no createdTime → triaged (age unknown)", pollTriageSkip({ ...fresh, createdAt: null }) === null);

ok("direct path: off → nothing", directTriageSkip("off", false) === "off");
ok("direct path: Desk copy already in the Hub → skipped", directTriageSkip("live", true) === "desk twin");
ok("direct path: no Desk copy yet → triaged", directTriageSkip("dry_run", false) === null);

ok("re-upsert keeps the AI priority only when inbox_triage.applied", keepsAiPriority(true) && !keepsAiPriority(false) && !keepsAiPriority(undefined) && !keepsAiPriority(null));

async function main(): Promise<void> {
// ── The after-insert triage (poll, and the direct path's after()), with fakes ───────────────────────────────
const answer = (o: Partial<Triage> = {}): Triage => ({
  ticket: "TICKET", reason: null, severity: "HIGH", mood: "IRATE", confidence: 95, evidence: { ticket: "x", severity: "x", mood: "x" }, ...o,
} as Triage);
const thread = (mode: TriageMode, t: Triage | null, skipped: string | null = null): ThreadTriage => ({
  mode, triage: t, route: routeTriage(t, mode), model: "m", skipped, log: { model: "m", inputTokens: 1, outputTokens: 1, durationMs: 1, status: "success" }, customerId: null,
});

function fakes(opts: { mode?: TriageMode; result?: Triage | null; classifyThrows?: boolean; recordThrows?: boolean } = {}) {
  const mode = opts.mode ?? "dry_run";
  const calls: string[] = [];
  const store = new Set<string>();
  let priority: string | null = null;
  const deps: StoredTriageDeps = {
    alreadyTriaged: async (id) => { calls.push("alreadyTriaged"); return store.has(id); },
    classify: async () => {
      calls.push("classify");
      if (opts.classifyThrows) throw new Error("boom");
      return thread(mode, opts.result === undefined ? answer() : opts.result);
    },
    log: async () => { calls.push("log"); },
    record: async (id) => { calls.push("record"); if (opts.recordThrows) throw new Error("db down"); store.add(id); },
    setPriority: async (_id, p) => { calls.push("priority"); priority = p; },
    alert: async () => { calls.push("alert"); },
  };
  return { deps, calls, store, priority: () => priority };
}
const ticket: StoredTriageTicket = { inboxId: "I1", ticketNumber: 21289, subject: "Form not sending", requesterEmail: "ops@valve.example", customerId: "WRQ-CLIENT-0001", openingHtml: "<p>The contact form stopped sending.</p>" };
const count = (xs: string[], x: string) => xs.filter((y) => y === x).length;

{
  const f = fakes();
  const r = await triageStoredTicket(f.deps, ticket, pollTriageSkip(fresh));
  ok("dry run: classified once, logged, stored, alert step reached", r === null && count(f.calls, "classify") === 1 && f.calls.includes("log") && f.store.has("I1") && f.calls.includes("alert"));
  ok("dry run: priority untouched", !f.calls.includes("priority"));
  ok("order: classify → log → record → alert", f.calls.join(",") === "alreadyTriaged,classify,log,record,alert");
  const again = await triageStoredTicket(f.deps, ticket, pollTriageSkip(fresh));
  ok("seen again (overlap window / created pass) → already triaged, no second model call", again === "already triaged" && count(f.calls, "classify") === 1);
}
{
  const f = fakes({ mode: "live" });
  await triageStoredTicket(f.deps, ticket, null);
  ok("live ticket: the AI severity becomes the priority", f.priority() === "high" && f.calls.indexOf("priority") > f.calls.indexOf("record"));
}
{
  const f = fakes({ mode: "live", result: answer({ ticket: "NON_TICKET", reason: "spam", severity: null, mood: "NEUTRAL", confidence: 95 }) });
  await triageStoredTicket(f.deps, ticket, null);
  ok("live confident non-ticket: stored (594 tag via record), priority normal", f.store.has("I1") && f.priority() === "normal");
}
{
  const f = fakes();
  const r = await triageStoredTicket(f.deps, ticket, pollTriageSkip({ ...fresh, openingInserted: false }));
  ok("reply → nothing called at all", r === "not new" && f.calls.length === 0);
}
{
  const f = fakes({ mode: "off" });
  const r = await triageStoredTicket(f.deps, ticket, pollTriageSkip({ ...fresh, mode: "off" }));
  ok("off → nothing called at all (no read, no model, no log)", r === "off" && f.calls.length === 0);
}
{
  const f = fakes({ classifyThrows: true });
  let threw = false;
  let r: string | null = null;
  try { r = await triageStoredTicket(f.deps, ticket, null); } catch { threw = true; }
  ok("model failure → never throws, nothing stored (the ticket stays as inserted)", !threw && r === "error" && f.store.size === 0 && !f.calls.includes("priority"));
}
{
  const f = fakes({ recordThrows: true });
  let threw = false;
  try { await triageStoredTicket(f.deps, ticket, null); } catch { threw = true; }
  ok("store failure → never throws", !threw);
}
{
  const f = fakes({ result: null });
  const r = await triageStoredTicket(f.deps, ticket, null);
  ok("no usable answer (timeout / budget / bad JSON) → logged, nothing stored", r !== null && f.calls.includes("log") && !f.calls.includes("record"));
}

// ── Both paths see one ticket → one triage ───────────────────────────────────
// A tiny model of the two paths: the poll knows the direct twin by inbox.desk_ticket_id, the direct API knows the Desk copy by external_id.
type Row = { id: string; channel: "api" | "stackshift"; externalId?: string; deskTicketId?: string };
function simulate(order: ("poll" | "direct")[]): number {
  const rows: Row[] = [];
  let triaged = 0;
  const DESK = "12345";
  for (const path of order) {
    if (path === "poll") {
      const directTwin = rows.some((r) => r.channel === "stackshift" && r.deskTicketId === DESK);
      const isNew = !rows.some((r) => r.channel === "api" && r.externalId === DESK);
      if (isNew) rows.push({ id: "D", channel: "api", externalId: DESK });
      if (pollTriageSkip({ ...fresh, openingInserted: isNew, hasDirectTwin: directTwin }) === null) triaged++;
    } else {
      const deskRow = rows.some((r) => r.channel === "api" && r.externalId === DESK);
      if (rows.some((r) => r.channel === "stackshift")) continue; // a retried create is answered as deduped before triage
      rows.push({ id: "S", channel: "stackshift", deskTicketId: DESK });
      if (directTriageSkip("dry_run", deskRow) === null) triaged++;
    }
  }
  return triaged;
}
ok("poll first, then the direct create → triaged once (by the poll)", simulate(["poll", "direct"]) === 1);
ok("direct first, then the poll → triaged once (by the direct path)", simulate(["direct", "poll"]) === 1);
ok("poll, direct, poll again, direct retry → still once", simulate(["poll", "direct", "poll", "direct"]) === 1);

// ── Digest shows the channel ─────────────────────────────────────────────────
ok("channel labels: api and stackshift → StackShift; email → none", channelLabel("api") === "StackShift" && channelLabel("stackshift") === "StackShift" && channelLabel("email") === undefined && channelLabel(null) === undefined);
const item = (o: Partial<DigestItem>): DigestItem => ({
  inboxId: "x", ticketNumber: 1, subject: "S", senderDomain: "valve.example", isTest: false, ticket: "NON_TICKET", reason: "spam", severity: null,
  mood: "NEUTRAL", moodCurrent: "NEUTRAL", confidence: 95, mode: "dry_run", applied: false, classifiedAt: "2026-12-09T22:00:00Z", alertedAt: null,
  moodOverrideAt: null, kind: null, kindSource: null, kindAt: null, ...o,
});
const dg = buildDigest([item({ inboxId: "a", ticketNumber: 21289, channel: "api" }), item({ inboxId: "b", ticketNumber: 21290, channel: "email", senderDomain: "acme.example" })],
  { start: new Date("2026-12-09T00:00:00Z"), end: new Date("2026-12-10T00:00:00Z"), threshold: 80 });
const mail = renderDigestEmail(dg, "https://hub.example");
ok("digest text: StackShift line says so", mail.text.includes("[valve.example · StackShift]"));
ok("digest text: email line unchanged", mail.text.includes("[acme.example] —"));
ok("digest html: StackShift line says so", mail.html.includes("[valve.example · StackShift]"));
ok("email review line has no `via` key (603 objects unchanged)", dg.hidden.some((l) => l.inboxId === "b" && !("via" in l)));

// ── Source order ─────────────────────────────────────────────────────────────
const read = (p: string) => readFileSync(p, "utf8"); // run from the repo root
const route = read("src/app/api/cron/desk-ticket-poll/route.ts");
const proc = route.slice(route.indexOf("async function processTicket("), route.indexOf("async function setAttachmentFailStamp"));
ok("poll: the upsert comes before the triage", proc.indexOf(`.from("inbox")\n    .upsert(`) > 0 && proc.indexOf(`.from("inbox")\n    .upsert(`) < proc.indexOf("triageStoredTicket("));
ok("poll: triage sits in `finally` after the message sync", proc.indexOf("syncTicketMessages(") < proc.indexOf("} finally {") && proc.indexOf("} finally {") < proc.indexOf("triageStoredTicket("));
ok("poll: new = the opening thread was inserted this run", proc.includes("onOpeningThread") && proc.includes("first?.inserted"));
ok("poll: priority left out of the re-upsert when the AI priority applies", proc.includes("...(keepPriority ? {} : { priority: mapPriority("));
ok("poll: the search pass and the created pass share one triage run (settings + budget)", (route.match(/processTicket\([^)]*, triageRun\)/g) ?? []).length === 2);
ok("poll: settings are read lazily (no read on a run without a new ticket)", route.includes("lazyTriageSettings()") && proc.includes("await triageRun.settings()"));

const sync = read("src/lib/desk/stackshift-message-sync.ts");
ok("sync: the opening-thread callback fires before the comments are stored", sync.indexOf("onOpeningThread?.(") > 0 && sync.indexOf("onOpeningThread?.(") < sync.indexOf('zohoSource: "comment"'));

const create = read("src/lib/stackshift-support/create-ticket.ts");
const at = (s: string) => create.indexOf(s);
ok("direct: triage runs in after(), once the ticket, its first message and files exist", at("after(async () => {") > at("insertAttachmentRows(") && at("after(async () => {") < at("status: 201") && at("triageStoredTicket(") > at("after(async () => {"));
ok("direct: no model call before the response (StackShift times out at 10 s)", !create.includes("triageNewThread(") && at("loadTriageSettings()") > at("after(async () => {"));
ok("direct: skipped when the Desk copy is in the Hub", create.includes("directTriageSkip(settings.mode, hasDeskTwin)") && create.includes("const hasDeskTwin = !!deskRow;"));
ok("direct: insert priority and dueAt unchanged (StackShift's priority)", create.includes("const priority = mapPriority(input.priority);"));
ok("direct: the tickets route gives after() room", read("src/app/api/webhooks/stackshift-support/v1/tickets/route.ts").includes("export const maxDuration = 60;"));

const server = read("src/lib/desk/triage-server.ts");
ok("609: StackShift classify goes through triageNewThread, so its routing (never hide misdirected / staff senders) is the email one", server.includes("classify: (input: TriageInput) => triageNewThread(input, settings, budget)") && server.includes("{ senderIsStaff: isStaffDomain(domain), aiPriority: settings.aiPriority, moodAlerts: settings.moodAlerts }"));

const pure = read("src/lib/desk/triage-stackshift.ts");
ok("triage-stackshift.ts has type-only imports (pure)", !/^import (?!type )/m.test(pure));

}

void main().then(() => {
if (fails) { console.error(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\n606: all checks passed");
});
