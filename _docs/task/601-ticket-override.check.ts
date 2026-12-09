// Task 601 — per-ticket "count as Met" override (December 2026 trial). Run with `npx tsx _docs/task/601-ticket-override.check.ts`.
import { readFileSync } from "node:fs";
import { withoutNonTickets } from "../../src/lib/desk/ticket-kind";
import {
  MIN_REASON, OVERRIDE_QUARTER, canSetOverride, ontimeVerdictWith, overrideApplies, overrideNote, planOverride, reasonOk, slaMetWith,
} from "../../src/lib/scorecard/ticket-override";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const src = (p: string) => readFileSync(p, "utf8");

const ov = { reason: "Trial month: the team was not aware of it yet", by: "Dana" };
const id = "11111111-2222-3333-4444-555555555555";

// the override flips a Missed ticket to Met / on time
ok("SLA: a missed ticket (late response and resolution) is Met with an override", slaMetWith(false, false, ov) === true);
ok("SLA: without an override nothing changes", slaMetWith(false, false, null) === false && slaMetWith(false, true, undefined) === false && slaMetWith(true, true, null) === true);
ok("On-time: a late ticket is on time with an override", ontimeVerdictWith("late", ov) === "good");
ok("On-time: without an override nothing changes", ontimeVerdictWith("late", null) === "late" && ontimeVerdictWith("good", null) === "good");
ok("On-time: a pending ticket stays pending (nothing is due yet)", ontimeVerdictWith("pending", ov) === "pending");

// scope: trial only, and never for escalation / the spot-check draw (they pass no period key)
ok("only the trial period reads overrides", overrideApplies({ key: OVERRIDE_QUARTER }) && !overrideApplies({ key: "2027-Q1" }) && !overrideApplies({}));
ok("escalation passes no period key", /loadTicketFacts\(\{ start: today, end: today \}, now, \{ projectScope: false \}\)/.test(src("src/lib/escalation/run.ts")));
ok("the table's quarter is the trial key", OVERRIDE_QUARTER === "2026-12-trial");

// not-a-ticket (594) wins: tagged rows are removed before overrides are looked up, and the route refuses to set one
type Row = { id: string; not_a_ticket_kind?: string | null };
ok("a tagged ticket is out of scoring before any override can apply", withoutNonTickets<Row>([{ id: "a", not_a_ticket_kind: "spam" }, { id: "b", not_a_ticket_kind: null }]).map((r) => r.id).join() === "b");
const facts = src("src/lib/scorecard/measures/inbox-facts.ts");
ok("facts: overrides are looked up for the trial only, after the 600 rule, keyed per ticket", /overrideApplies\(period\) \? await loadTicketOverrides\(\)/.test(facts) && /override: overrides\.get\(r\.id\) \?\? null/.test(facts) && facts.indexOf("withoutNonTickets(all)") < facts.indexOf("loadTicketOverrides()"));
ok("facts: an escalation or non-trial read carries no override", /new Map<string, TicketOverride>\(\)/.test(facts));

// notes
ok("note: who and why", overrideNote(ov) === `Counted as Met (trial override by Dana): ${ov.reason}` && overrideNote({ reason: "x".repeat(12), by: null }).includes("by an admin"));
ok("SLA and On-time rows carry the note and the override", src("src/lib/scorecard/measures/sla.ts").includes("overrideNote(t.override)") && src("src/lib/scorecard/measures/ontime.ts").includes("overrideNote(t.override)") && src("src/lib/scorecard/measures/sla.ts").includes("override: t.override") && src("src/lib/scorecard/measures/ontime.ts").includes("override: t.override"));

// the request
ok("set needs a reason of at least 10 characters", MIN_REASON === 10 && !reasonOk("too short") && !reasonOk("          ") && reasonOk("ten chars!!"));
ok("plan: a valid set", JSON.stringify(planOverride({ inbox_id: id, action: "set", reason: "  A good enough reason  " })) === JSON.stringify({ ok: true, inboxId: id, action: "set", reason: "A good enough reason" }));
ok("plan: a clear needs no reason", JSON.stringify(planOverride({ inbox_id: id, action: "clear" })) === JSON.stringify({ ok: true, inboxId: id, action: "clear" }));
ok("plan: refusals", (planOverride({ inbox_id: id, action: "set", reason: "short" }) as { error?: string }).error === "reason_required" && (planOverride({ inbox_id: "nope", action: "clear" }) as { error?: string }).error === "bad_ticket" && (planOverride({ inbox_id: id, action: "delete" }) as { error?: string }).error === "bad_action" && (planOverride({ inbox_id: id, action: "set" }) as { error?: string }).error === "reason_required");
ok("only admin and super_admin write", canSetOverride("admin") && canSetOverride("super_admin") && !canSetOverride("pm") && !canSetOverride("developer") && !canSetOverride("hr") && !canSetOverride("client") && !canSetOverride(null));

// the route: admin gate first, then cache cleared only after a write succeeded
const route = src("src/app/api/performance/ticket-override/route.ts");
const patch = route.slice(route.indexOf("export async function PATCH"));
ok("PATCH: refuses non-admins before anything is read or written", patch.indexOf("guard.canEdit") > -1 && patch.indexOf("guard.canEdit") < patch.indexOf("createClient()"));
ok("PATCH: uses the session client, not adminClient", route.includes('from "@/lib/supabase/server"') && !route.includes("adminClient"));
ok("PATCH: refuses a not-a-ticket ticket", /not_a_ticket_kind\) return NextResponse\.json\(\{ error: "not_a_ticket" \}, \{ status: 409 \}\)/.test(patch));
const calls = patch.match(/revalidateTag\("scorecard", \{ expire: 0 \}\)/g) ?? [];
ok("PATCH: revalidates in exactly two places (set and clear), GET never", calls.length === 2 && !route.slice(0, route.indexOf("export async function PATCH")).includes("revalidateTag("));
const setAt = patch.lastIndexOf('revalidateTag("scorecard"');
ok("set: the call comes after the upsert and after every error return", setAt > patch.indexOf("upsert(") && setAt > patch.indexOf('"Failed to save the override", ').valueOf() - 1 && setAt > patch.lastIndexOf('{ status: 500 }', setAt - 1));
const clearAt = patch.indexOf('revalidateTag("scorecard"');
ok("clear: the call comes after its error returns and only when a row was removed", clearAt > patch.indexOf('"Failed to remove the override"') && /\(data \?\? \[\]\)\.length > 0\) revalidateTag/.test(patch));
ok("measures API: the control is offered to admins in the trial on SLA (and On-time only if tickets are counted there)", /can_override: \(measure\.key === "sla" \|\| \(measure\.key === "ontime" && ONTIME_COUNTS_TICKETS\)\) && overrideApplies\(period\) && canSetOverride\(guard\.role\)/.test(src("src/app/api/performance/measures/[key]/route.ts")));

// migration
const mig = src("supabase/migrations/237_performance_ticket_override.sql");
ok("migration: written, not applied; reason and quarter CHECKs; policies via get_my_role()", mig.includes("WRITTEN, NOT APPLIED") && mig.includes("char_length(btrim(reason)) >= 10") && mig.includes("quarter = '2026-12-trial'") && (mig.match(/get_my_role\(\)/g) ?? []).length >= 6);
ok("migration: SECURITY DEFINER trigger has the revoke/grant pair", /revoke all on function public\.performance_ticket_override_log_row\(\) from public, anon;/.test(mig) && /grant execute on function public\.performance_ticket_override_log_row\(\) to authenticated, service_role;/.test(mig));

console.log(fails === 0 ? "all ok" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);
