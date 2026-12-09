// Task 524 — run with `npx tsx src/lib/escalation/plan.check.ts`.
import { buildCustomerPmIds, DEFAULT_TICKET_PM_FALLBACK, digestRecipients, isNotMigrated, itemsWithAllInAppFailed, dropLostDigests, emailAction, planDelivery, resolveRecipients, type AlertEvent, type Directory, type Rule } from "./plan";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const dir: Directory = {
  pmIds: ["pm1", "pm2"], developerIds: ["dev1", "dev2"],
  projectPmIds: new Map([["P", ["pm1"]]]), projectOwnerIds: new Map([["P", ["own"]]]),
  customerPmIds: new Map([["C1", ["pm2", "pm1"]], ["C2", ["pm2"]]]),
};
const rule = (o: Partial<Rule>): Rule => ({ level: "critical", recipient_roles: [], recipient_profile_ids: [], channels: ["in_app"], is_active: true, ...o });

eq("assignees + assigned_pm on a task", resolveRecipients(rule({ recipient_roles: ["assignees", "assigned_pm"] }), { projectId: "P", assignees: ["dev1"] }, dir), ["dev1", "pm1"]);
eq("project_owner_pm is the owner only", resolveRecipients(rule({ recipient_roles: ["project_owner_pm"] }), { projectId: "P", assignees: [] }, dir), ["own"]);
eq("all_pm and all_developers", resolveRecipients(rule({ recipient_roles: ["all_pm", "all_developers"] }), { projectId: null, assignees: [] }, dir), ["dev1", "dev2", "pm1", "pm2"]);
eq("named people are added", resolveRecipients(rule({ recipient_profile_ids: ["jun"] }), { projectId: null, assignees: [] }, dir), ["jun"]);
eq("duplicates collapse", resolveRecipients(rule({ recipient_roles: ["assignees", "all_pm"], recipient_profile_ids: ["pm1"] }), { projectId: null, assignees: ["pm1"] }, dir), ["pm1", "pm2"]);
// Task 592: a ticket's assigned_pm is the PMs of its customer's projects; project_owner_pm still reaches nobody for a ticket.
eq("ticket (no project): project_owner_pm reaches nobody", resolveRecipients(rule({ recipient_roles: ["project_owner_pm"] }), { projectId: null, assignees: ["staff1"] }, dir), []);
eq("ticket: assignees = staff thread authors", resolveRecipients(rule({ recipient_roles: ["assignees"] }), { projectId: null, assignees: ["staff1"] }, dir), ["staff1"]);
eq("an inactive rule reaches nobody", resolveRecipients(rule({ is_active: false, recipient_roles: ["all_pm"] }), { projectId: null, assignees: [] }, dir), []);
eq("a missing rule reaches nobody", resolveRecipients(undefined, { projectId: null, assignees: [] }, dir), []);

// ── Task 592: tickets reach the customer's PMs; no PM → the fallback (only when the rule includes assigned_pm) ──
const apm = rule({ recipient_roles: ["assigned_pm"] });
const t = (customerId: string | null | undefined) => ({ projectId: null, customerId, assignees: [] as string[] });
eq("ticket: assigned_pm = exactly the customer's PMs (sorted, no fallback)", resolveRecipients(apm, t("C1"), dir), ["pm1", "pm2"]);
eq("ticket: another customer's PMs only", resolveRecipients(apm, t("C2"), dir), ["pm2"]);
eq("ticket, customer without a PM: default fallback = all PMs", resolveRecipients(apm, t("C9"), dir), ["pm1", "pm2"]);
eq("ticket with no customer: default fallback = all PMs", resolveRecipients(apm, t(null), dir), ["pm1", "pm2"]);
eq("ticket, no customer map at all: all PMs", resolveRecipients(apm, t("C1"), { ...dir, customerPmIds: undefined }), ["pm1", "pm2"]);
eq("fallback none: nobody extra", resolveRecipients(apm, t("C9"), dir, { mode: "none", profileIds: [] }), []);
eq("fallback named: the list, sorted and deduped", resolveRecipients(apm, t("C9"), dir, { mode: "named", profileIds: ["z", "a", "z"] }), ["a", "z"]);
eq("fallback named + empty list: nobody", resolveRecipients(apm, t("C9"), dir, { mode: "named", profileIds: [] }), []);
eq("fallback is not used when the customer has PMs", resolveRecipients(apm, t("C1"), dir, { mode: "named", profileIds: ["z"] }), ["pm1", "pm2"]);
eq("fallback only when the rule includes assigned_pm", resolveRecipients(rule({ recipient_roles: ["assignees"] }), { ...t("C9"), assignees: ["s1"] }, dir), ["s1"]);
eq("fallback keeps the rule's named people and assignees", resolveRecipients(rule({ recipient_roles: ["assignees", "assigned_pm"], recipient_profile_ids: ["jun"] }), { ...t("C9"), assignees: ["s1"] }, dir, { mode: "none", profileIds: [] }), ["jun", "s1"]);
eq("task: unchanged (project PMs, never the fallback or customer PMs)", resolveRecipients(apm, { projectId: "P", customerId: "C1", assignees: [] }, dir, { mode: "named", profileIds: ["z"] }), ["pm1"]);
eq("task in a project with no PM: nobody, no fallback", resolveRecipients(apm, { projectId: "Q", assignees: [] }, dir), []);
eq("the default fallback is all_pm", DEFAULT_TICKET_PM_FALLBACK, { mode: "all_pm", profileIds: [] });
eq("buildCustomerPmIds: only PMs of that customer's projects", [...buildCustomerPmIds([{ id: "P1", customer_id: "C1" }, { id: "P2", customer_id: "C1" }, { id: "P3", customer_id: "C2" }, { id: "P4", customer_id: null }], [{ project_id: "P1", user_id: "pm2" }, { project_id: "P2", user_id: "pm1" }, { project_id: "P2", user_id: "dev1" }, { project_id: "P3", user_id: "pm1" }, { project_id: "P4", user_id: "pm2" }, { project_id: "PX", user_id: "pm2" }], new Set(["pm1", "pm2"]))], [["C1", ["pm1", "pm2"]], ["C2", ["pm1"]]]);
eq("test ticket (no real projects) → fallback; the R15 filter narrows it afterwards", resolveRecipients(apm, t("CT"), { ...dir, customerPmIds: new Map() }), ["pm1", "pm2"]);
eq("the cap is unchanged by a fallback of about 3 PMs", emailAction("live", 3, 30), "send");

const ev = (o: Partial<AlertEvent>): AlertEvent => ({ entityType: "task", id: "t1", title: "T", href: null, level: "critical", digest: false, recipients: ["a"], channels: ["in_app", "email"], isTest: false, push: true, ...o });
const p1 = planDelivery([ev({}), ev({ id: "t2", level: "high_risk" })]);
eq("one in-app message per raised item per recipient", p1.inApp.length, 2);
eq("one email per recipient listing both items", [...p1.email].map(([k, v]) => [k, v.length]), [["a", 2]]);
const p2 = planDelivery([ev({ id: "o1", level: "overdue", digest: true }), ev({ id: "o2", level: "overdue", digest: true }), ev({ id: "c1" })]);
eq("overdue digest folds into one in-app message", p2.inApp.filter((m) => m.digest).map((m) => m.events.length), [2]);
eq("digest + raise: 2 in-app messages, 1 email with 3 lines", [p2.inApp.length, p2.email.get("a")?.length], [2, 3]);
const p3 = planDelivery([ev({ isTest: true, channels: ["in_app", "email"] })]);
eq("test item: in-app yes, email never", [p3.inApp.length, p3.email.size], [1, 0]);
const p4 = planDelivery([ev({ channels: ["email"] })]);
eq("email-only rule: no in-app", [p4.inApp.length, p4.email.size], [0, 1]);
eq("stale push flag carries", planDelivery([ev({ level: "stale", push: false })]).inApp[0].push, false);
eq("no recipients → nothing", planDelivery([ev({ recipients: [] })]).inApp.length, 0);

eq("mode off: none", emailAction("off", 5, 30), "none");
eq("no emails: none", emailAction("live", 0, 30), "none");
eq("dry_run within cap", emailAction("dry_run", 5, 30), "dry_run");
eq("live within cap", emailAction("live", 30, 30), "send");
eq("live over cap: nothing sent", emailAction("live", 31, 30), "cap_exceeded");
eq("dry_run over cap also reports cap_exceeded", emailAction("dry_run", 31, 30), "cap_exceeded");

const d1 = ev({ id: "o1", level: "overdue", digest: true, recipients: ["a", "b"] });
const r1 = ev({ id: "c1", recipients: ["a"] });
eq("digestRecipients lists each digest recipient once", digestRecipients([d1, ev({ id: "o2", digest: true, recipients: ["b", "c"] }), r1]), ["a", "b", "c"]);
eq("digestRecipients ignores plain raises", digestRecipients([r1]), []);
eq("a lost digest claim drops only that recipient's digest line", dropLostDigests([d1, r1], new Set(["a"])).map((e) => [e.id, e.recipients]), [["o1", ["b"]], ["c1", ["a"]]]);
eq("a raise is never dropped by a lost digest", dropLostDigests([r1], new Set(["a"])).length, 1);
eq("a digest left with nobody is removed", dropLostDigests([d1], new Set(["a", "b"])).length, 0);
eq("nothing lost: unchanged", dropLostDigests([d1, r1], new Set()).length, 2);

eq("not migrated: undefined column / table / PostgREST cache codes", ["42703", "42P01", "PGRST204", "PGRST205"].map(isNotMigrated), [true, true, true, true]);
eq("a real DB error is not 'not migrated'", ["23505", "40001", "57014", "42501", "PGRST301", "", null, undefined].map(isNotMigrated), [false, false, false, false, false, false, false, false]);
const k = (key: string, o: Partial<AlertEvent> = {}) => ({ ...ev({ id: key, ...o }), key });
eq("all in-app recipients failed → reverted", itemsWithAllInAppFailed([k("task:1", { recipients: ["a", "b"] })], new Set(["a|task:1", "b|task:1"])), ["task:1"]);
eq("partial failure keeps the level", itemsWithAllInAppFailed([k("task:1", { recipients: ["a", "b"] })], new Set(["a|task:1"])), []);
eq("a failure on another item does not count", itemsWithAllInAppFailed([k("task:1", { recipients: ["a"] })], new Set(["a|task:2"])), []);
eq("email-only rule: no in-app recipient, not reverted", itemsWithAllInAppFailed([k("task:1", { channels: ["email"] })], new Set(["a|task:1"])), []);
eq("nobody to tell: not reverted", itemsWithAllInAppFailed([k("task:1", { recipients: [] })], new Set()), []);
eq("digest lines never revert a level", itemsWithAllInAppFailed([k("task:1", { digest: true })], new Set(["a|task:1"])), []);
eq("two items: only the fully failed one", itemsWithAllInAppFailed([k("task:1", { recipients: ["a"] }), k("task:2", { recipients: ["a", "b"] })], new Set(["a|task:1", "a|task:2"])), ["task:1"]);

if (failed) { console.log(`escalation plan: ${failed} FAILED`); process.exit(1); }
console.log("escalation plan: all checks passed");
