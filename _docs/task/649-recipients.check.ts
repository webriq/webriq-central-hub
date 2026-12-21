// Task 649 — the Desk recipient roles (PR1: shared resolver + Ticket check). Run with `npx tsx _docs/task/649-recipients.check.ts`.
// Synthetic fixtures only. The last blocks read the run / route / migration source for the rules that live outside the pure code.
import { readFileSync } from "node:fs";
import { resolveRecipients, type Rule } from "../../src/lib/escalation/plan";
import {
  DESK_RECIPIENT_ROLES, TICKET_SCOPED_ROLES, buildCustomerOwnerIds, isAcceptedRole, normalizeRoles, resolveDeskRecipients, type DeskDirectory,
} from "../../src/lib/desk/recipients";
import { DEFAULT_SETTINGS, audienceFor, groupByRecipient, groupTestByRecipient, parseSettingsRow, testUsersOnly, validatePatch, type Flagged, type TicketRow } from "../../src/lib/desk/ticket-check";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const same = (a: Iterable<string>, b: string[]) => { const x = [...a].sort(); const y = [...b].sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };

const dir: DeskDirectory = {
  pmIds: ["pmA", "pmB", "pmC"], adminIds: ["admin1", "admin2"], developerIds: ["dev1", "dev2"],
  projectPmIds: new Map([["p1", ["pmA"]], ["p2", ["pmB"]], ["p3", []]]),
  projectOwnerIds: new Map([["p1", ["ownerA"]], ["p2", ["pmB"]]]),
  customerPmIds: new Map([["C1", ["pmA", "pmB"]]]),
  customerOwnerIds: new Map([["C1", ["ownerA"]], ["C2", ["ownerZ"]]]),
};
const proj = (projectId: string | null, assignees: string[] = []) => ({ projectId, assignees });
const R = (roles: string[], named: string[] = []) => ({ roles, named });

// ── The six roles ────────────────────────────────────────────────────────────
ok("six roles: Escalation's five plus admins, in that order", DESK_RECIPIENT_ROLES.join() === "assignees,project_owner_pm,assigned_pm,all_pm,all_developers,admins");
ok("ticket-scoped roles are exactly assignees, assigned_pm, project_owner_pm", same(TICKET_SCOPED_ROLES, ["assignees", "assigned_pm", "project_owner_pm"]));
ok("normalizeRoles: project_pm → assigned_pm, unknown dropped, duplicates removed, order kept", normalizeRoles(["admins", "project_pm", "assigned_pm", "nope", 7, "admins"]).join() === "admins,assigned_pm");
ok("isAcceptedRole takes the six and the legacy project_pm, nothing else", DESK_RECIPIENT_ROLES.every(isAcceptedRole) && isAcceptedRole("project_pm") && !isAcceptedRole("everyone") && !isAcceptedRole(1));

// ── Project ticket (Ticket check) ─────────────────────────────────────────────
const P1 = proj("p1", ["dev1"]);
ok("project: assignees → that ticket's assignees only", same(resolveDeskRecipients(["assignees"], [], P1, dir), ["dev1"]));
ok("project: assigned_pm → the project's PM members only", same(resolveDeskRecipients(["assigned_pm"], [], P1, dir), ["pmA"]));
ok("project: project_owner_pm → the project's owners only", same(resolveDeskRecipients(["project_owner_pm"], [], P1, dir), ["ownerA"]));
ok("project: all_pm / all_developers / admins → the whole group", same(resolveDeskRecipients(["all_pm"], [], P1, dir), ["pmA", "pmB", "pmC"])
  && same(resolveDeskRecipients(["all_developers"], [], P1, dir), ["dev1", "dev2"]) && same(resolveDeskRecipients(["admins"], [], P1, dir), ["admin1", "admin2"]));
ok("project: named people always, with the roles", same(resolveDeskRecipients(["assignees"], ["named1"], P1, dir), ["dev1", "named1"]));
ok("project with no PM: assigned_pm reaches nobody (the PM fallback never applies to a project ticket)", resolveDeskRecipients(["assigned_pm"], [], proj("p3"), dir).length === 0);
ok("ticket with no project: project-scoped roles reach nobody, group roles and named people still do",
  resolveDeskRecipients(["assigned_pm", "project_owner_pm"], [], proj(null, ["dev1"]), dir).length === 0
  && same(resolveDeskRecipients(["all_pm", "admins"], ["x1"], proj(null), dir), ["pmA", "pmB", "pmC", "admin1", "admin2", "x1"]));
ok("no roles and no people → nobody", resolveDeskRecipients([], [], P1, dir).length === 0);

// ── The legacy alias keeps the audience ───────────────────────────────────────
const legacyRow = { enabled: true, recipient_roles: ["assignees", "project_pm"], recipient_profile_ids: [] };
const legacy = parseSettingsRow(legacyRow);
const tk = (over: Partial<TicketRow> = {}): TicketRow => ({
  id: "t1", displayId: "TKT-1", title: "T", projectId: "p1", projectName: "Acme", severity: "Major", status: "open", assignees: ["dev1"], dueDate: null, dueTime: null,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", onHoldSince: null, href: null, description: null, sourceInboxId: null, isTest: false, ...over,
});
ok("a saved {assignees, project_pm} reads as {assignees, assigned_pm}", legacy.recipientRoles.join() === "assignees,assigned_pm");
ok("the alias audience equals the old project_pm audience on a project ticket (assignees + the project's PMs)", same(audienceFor(tk(), legacy, dir), ["dev1", "pmA"]));
ok("the alias still reaches nobody extra when the ticket has no project (was nobody before 649; it does not hit the all-PM fallback)",
  same(audienceFor(tk({ projectId: null }), legacy, dir), ["dev1"]));
ok("audienceFor accepts a raw legacy project_pm too (the old 625 call shape)", same(audienceFor(tk(), { recipientRoles: ["project_pm"], recipientProfileIds: [] }, dir), ["pmA"]));
ok("the default settings keep today's audience: assignees, project PMs, admins", same(audienceFor(tk(), DEFAULT_SETTINGS, dir), ["dev1", "pmA", "admin1", "admin2"]));
ok("a pre-263 row with only old values parses unchanged", parseSettingsRow({ recipient_roles: ["all_pm", "admins"] }).recipientRoles.join() === "all_pm,admins");
ok("an unknown role in a saved row is dropped, not thrown", parseSettingsRow({ recipient_roles: ["all_pm", "zzz"] }).recipientRoles.join() === "all_pm");

// ── The Settings PATCH ───────────────────────────────────────────────────────
const patch = (roles: unknown) => validatePatch({ recipient_roles: roles });
ok("PATCH: the six roles are accepted", (() => { const v = patch([...DESK_RECIPIENT_ROLES]); return v.ok && (v.set.recipient_roles as string[]).length === 6; })());
ok("PATCH: a posted project_pm is saved as assigned_pm (once)", (() => { const v = patch(["project_pm", "assigned_pm"]); return v.ok && (v.set.recipient_roles as string[]).join() === "assigned_pm"; })());
ok("PATCH: an unknown role is a 400", !patch(["assignees", "everyone"]).ok && !patch("all_pm").ok);

// ── Per-ticket digests (each person gets only their tickets; group roles and named people get all) ──
const f = (id: string, over: Partial<TicketRow>): Flagged => ({ ticket: tk({ id, ...over }), checks: ["unassigned"], rank: 0 });
const flagged = [f("a", { projectId: "p1", assignees: ["dev1"] }), f("b", { projectId: "p2", assignees: ["dev2"] }), f("c", { projectId: "p1", assignees: [] })];
const by = (roles: string[], named: string[] = []) => groupByRecipient(flagged, { recipientRoles: roles as never, recipientProfileIds: named }, dir);
const ids = (m: Map<string, Flagged[]>, who: string) => (m.get(who) ?? []).map((x) => x.ticket.id).sort().join("");
ok("digests: an assignee gets only their ticket", ids(by(["assignees"]), "dev1") === "a" && ids(by(["assignees"]), "dev2") === "b" && !by(["assignees"]).has("pmA"));
ok("digests: an assigned PM gets the tickets on their projects", ids(by(["assigned_pm"]), "pmA") === "ac" && ids(by(["assigned_pm"]), "pmB") === "b");
ok("digests: a project owner gets the tickets of the projects they own", ids(by(["project_owner_pm"]), "ownerA") === "ac" && ids(by(["project_owner_pm"]), "pmB") === "b");
ok("digests: group roles and named people get every ticket", ids(by(["all_developers"], ["n1"]), "dev2") === "abc" && ids(by(["all_developers"], ["n1"]), "n1") === "abc" && ids(by(["admins"]), "admin1") === "abc");

// ── Desk ticket (inbox): the loaders for reminder / digest / alerts (PR2/PR3) use the same resolver ──
const D1 = { projectId: null, assignees: ["staffX"], customerId: "C1" };
ok("desk: assignees → the thread's staff authors", same(resolveDeskRecipients(["assignees"], [], D1, dir), ["staffX"]));
ok("desk: assigned_pm → the customer's PMs", same(resolveDeskRecipients(["assigned_pm"], [], D1, dir), ["pmA", "pmB"]));
ok("desk: project_owner_pm → owners of the customer's projects (Desk wrapper only)", same(resolveDeskRecipients(["project_owner_pm"], [], D1, dir), ["ownerA"]));
ok("desk: assigned_pm with a customer that has no PM → the Escalation fallback (all PMs by default)", same(resolveDeskRecipients(["assigned_pm"], [], { ...D1, customerId: "C2" }, dir), ["pmA", "pmB", "pmC"]));
ok("desk: the fallback setting 'none' reaches nobody; 'named' reaches the named people",
  resolveDeskRecipients(["assigned_pm"], [], { ...D1, customerId: "C2" }, dir, { mode: "none", profileIds: [] }).length === 0
  && same(resolveDeskRecipients(["assigned_pm"], [], { ...D1, customerId: "C2" }, dir, { mode: "named", profileIds: ["fb1"] }), ["fb1"]));
ok("desk: a ticket with no customer never uses the fallback", resolveDeskRecipients(["assigned_pm"], [], { projectId: null, assignees: [], customerId: null }, dir).length === 0);
ok("desk: a non-ticket (spam) never uses the fallback, even with a customer", resolveDeskRecipients(["assigned_pm"], [], { ...D1, customerId: "C2", noFallback: true }, dir).length === 0);
ok("desk: group roles and named people still reach a ticket with no customer", same(resolveDeskRecipients(["all_pm"], ["n1"], { projectId: null, assignees: [] }, dir), ["pmA", "pmB", "pmC", "n1"]));
ok("desk: Escalation's own resolver is unchanged (project_owner_pm still reaches nobody for an inbox ticket)", (() => {
  const rule: Rule = { level: "critical", recipient_roles: ["project_owner_pm"], recipient_profile_ids: [], channels: ["in_app"], is_active: true };
  return resolveRecipients(rule, { projectId: null, assignees: [], customerId: "C1" }, { pmIds: [], developerIds: [], projectPmIds: new Map(), projectOwnerIds: new Map(), customerPmIds: new Map() }).length === 0;
})());
ok("buildCustomerOwnerIds: customer → owners of its projects, sorted, no duplicates", (() => {
  const m = buildCustomerOwnerIds([{ id: "p1", customer_id: "C1" }, { id: "p2", customer_id: "C1" }, { id: "p9", customer_id: null }], new Map([["p1", ["o2", "o1"]], ["p2", ["o1"]], ["p9", ["zz"]]]));
  return m.size === 1 && m.get("C1")!.join() === "o1,o2";
})());

// ── Test data and inactive people ────────────────────────────────────────────
(async () => {
  const testFlagged = [f("t", { projectId: "p1", assignees: ["dev1"], isTest: true })];
  const testUsers = new Set(["pmA", "dev1"]);
  const by2 = await groupTestByRecipient(testFlagged, { recipientRoles: ["assignees", "assigned_pm", "all_pm", "admins"], recipientProfileIds: [] }, dir, async (cands) => cands.filter((c) => testUsers.has(c)));
  ok("test data: a test ticket reaches only the Test Users among its audience", same(by2.keys(), ["dev1", "pmA"]));
  ok("test data: testUsersOnly drops anyone who is not a Test User or not a known staff profile", same(testUsersOnly(by2, { get: (id: string) => (id === "pmA" ? { isTest: true } : id === "dev1" ? { isTest: false } : undefined) }).keys(), ["pmA"]));
  let threw = false;
  try { await groupTestByRecipient(testFlagged, DEFAULT_SETTINGS, dir, async () => { throw new Error("lookup"); }); } catch { threw = true; }
  ok("test data: a failed test-scope lookup propagates (the run then fails closed)", threw);

  // ── Source rules that live outside the pure code ──────────────────────────
  const run = readFileSync("src/app/api/cron/ticket-daily-check/run.ts", "utf8");
  ok("run: uses the shared directory and fails closed (the load step restores the marker and sends nothing)", run.includes("loadDeskDirectory(projectIds)") && /catch \(err\) \{\s*await restore\(\);\s*return fail\("load"/.test(run));
  ok("run: deactivated staff and clients are dropped from the recipients", run.includes("getInactiveHubUserIds") && run.includes("filter((id) => !inactive.has(id))") && run.includes('r.role !== "client"'));
  const route = readFileSync("src/app/api/v2/settings/ticket-check/route.ts", "utf8");
  ok("route: a CHECK violation on recipient_roles is a 409 'Needs migration 263', not a 500", route.includes('"23514"') && route.includes("Needs migration 263") && /CHECK_VIOLATION && "recipient_roles" in set\) return NextResponse\.json\(\{ error: NEEDS_263 \}, \{ status: 409 \}\)/.test(route));
  const mig = readFileSync("supabase/migrations/263_desk_recipient_roles.sql", "utf8");
  ok("migration 263: finds each CHECK in pg_constraint and fails loudly on none or several", mig.includes("pg_constraint") && mig.includes("cardinality(names) <> 1") && mig.includes("raise exception"));
  ok("migration 263: keeps project_pm allowed for ticket_check_settings, and the alert columns default to NULL / empty", mig.split("\n").filter((l) => l.trimStart().startsWith("('") && l.includes("'project_pm'")).map((l) => l.includes("ticket_check_settings")).join() === "true" && mig.includes("add column if not exists alert_recipient_roles text[]") && mig.includes("alert_recipient_profile_ids uuid[] not null default '{}'"));
  ok("migration 263: has a rollback file", readFileSync("supabase/rollbacks/263_down.sql", "utf8").includes("alert_recipient_roles"));
  const plan = readFileSync("src/lib/escalation/plan.ts", "utf8");
  ok("Escalation's role list is still the five roles (plan.ts untouched)", plan.includes('["assignees", "project_owner_pm", "assigned_pm", "all_pm", "all_developers"] as const'));

  console.log(fails ? `\n${fails} FAILED` : "\nall ok");
  process.exit(fails ? 1 : 0);
})();
