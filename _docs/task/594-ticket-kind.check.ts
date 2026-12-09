// Task 594 — ticket type tag: pure checks. Run with `npx tsx _docs/task/594-ticket-kind.check.ts`.
// loadTicketFacts (SLA, On-time and the spot-check draw all read it) and the escalation run both filter through these helpers; the last block
// asserts the two files really use them.
import { readFileSync } from "node:fs";
import { shouldAlert } from "../../src/lib/scorecard/escalation";
import { isKind, isKindColumnMissing, kindPatch, levelForKind, parseKind, withKindFallback, withoutNonTickets } from "../../src/lib/desk/ticket-kind";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };

// parse / patch
ok("parseKind accepts the five kinds and null", ["spam", "marketing", "automated", "misdirected", "appreciation"].every((k) => parseKind(k) === k) && parseKind(null) === null);
ok("parseKind rejects other values", parseKind("other") === undefined && parseKind("") === undefined && parseKind(3) === undefined && parseKind(undefined) === undefined);
ok("isKind", isKind("spam") && !isKind(null) && !isKind("request"));
const now = new Date("2026-12-09T01:00:00Z");
const set = kindPatch("marketing", { source: "ai", by: null, now });
ok("kindPatch sets all four columns", set.not_a_ticket_kind === "marketing" && set.not_a_ticket_source === "ai" && set.not_a_ticket_by === null && set.not_a_ticket_at === now.toISOString());
const clear = kindPatch(null, { source: "manual", by: "u1", now });
ok("kindPatch(null) clears all four", Object.values(clear).every((v) => v === null) && Object.keys(clear).length === 4);

// scoring: facts / SLA / On-time / draw (one shared filter)
type Row = { id: string; not_a_ticket_kind?: string | null };
const rows: Row[] = [{ id: "req" }, { id: "req2", not_a_ticket_kind: null }, { id: "spam", not_a_ticket_kind: "spam" }, { id: "news", not_a_ticket_kind: "marketing" }];
ok("tagged tickets are left out", withoutNonTickets(rows).map((r) => r.id).join() === "req,req2");
ok("rows without the column (before 233) all count", withoutNonTickets<Row>([{ id: "a" }, { id: "b" }]).length === 2);
const cleared = rows.map((r) => (r.id === "spam" ? { ...r, not_a_ticket_kind: null } : r));
ok("clearing the tag brings the ticket back", withoutNonTickets(cleared).map((r) => r.id).join() === "req,req2,spam");
ok("composes with another row filter (597)", withoutNonTickets(rows).filter((r) => r.id !== "req").map((r) => r.id).join() === "req2");

// escalation
ok("a tagged ticket holds no level", levelForKind("spam", "critical") === null && levelForKind("appreciation", "overdue") === null);
ok("a request keeps its level", levelForKind(null, "critical") === "critical" && levelForKind(undefined, "stale") === "stale" && levelForKind(null, null) === null);

ok("clearing a level (next null) never alerts", !shouldAlert("critical", null) && !shouldAlert("overdue", null));

// 42703 fallback
const missing = { code: "42703", message: "column inbox.not_a_ticket_kind does not exist" };
ok("isKindColumnMissing recognises the 233 error", isKindColumnMissing(missing) && isKindColumnMissing(new Error("inbox: column inbox.not_a_ticket_kind does not exist")));
ok("isKindColumnMissing ignores other errors", !isKindColumnMissing({ code: "42703", message: "column inbox.deleted_at does not exist" }) && !isKindColumnMissing(null) && !isKindColumnMissing(new Error("boom")));
async function fallback() {
  const calls: boolean[] = [];
  const r = await withKindFallback(async (withKind) => { calls.push(withKind); if (withKind) throw new Error("inbox: column inbox.not_a_ticket_kind does not exist"); return "rows"; });
  ok("withKindFallback retries without the column", r === "rows" && calls.join() === "true,false");
  let thrown = false;
  try { await withKindFallback(async () => { throw new Error("inbox: connection reset"); }); } catch { thrown = true; }
  ok("withKindFallback rethrows other errors", thrown);
  const calls2: boolean[] = [];
  await withKindFallback(async (w) => { calls2.push(w); return 1; });
  ok("withKindFallback runs once when the column exists", calls2.join() === "true");
}

// the loaders really use the helpers
const facts = readFileSync("src/lib/scorecard/measures/inbox-facts.ts", "utf8");
const run = readFileSync("src/lib/escalation/run.ts", "utf8");
ok("inbox-facts filters tagged rows with the fallback", facts.includes("withoutNonTickets(all)") && facts.includes("withKindFallback") && facts.includes("not_a_ticket_kind"));
ok("the draw reads loadTicketFacts", readFileSync("src/lib/scorecard/spot-check-draw.ts", "utf8").includes("loadTicketFacts("));
ok("the escalation run clears tagged tickets and skips their overdue digest", run.includes("levelForKind(r.not_a_ticket_kind") && run.includes("!nonTicket && due != null") && run.includes("withKindFallback"));

fallback().then(() => { if (fails) { console.log(`${fails} failed`); process.exit(1); } console.log("all ok"); });
