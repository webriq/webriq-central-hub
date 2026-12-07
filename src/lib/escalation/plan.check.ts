// Task 524 — run with `npx tsx src/lib/escalation/plan.check.ts`.
import { digestRecipients, isNotMigrated, itemsWithAllInAppFailed, dropLostDigests, emailAction, planDelivery, resolveRecipients, type AlertEvent, type Directory, type Rule } from "./plan";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const dir: Directory = {
  pmIds: ["pm1", "pm2"], developerIds: ["dev1", "dev2"],
  projectPmIds: new Map([["P", ["pm1"]]]), projectOwnerIds: new Map([["P", ["own"]]]),
};
const rule = (o: Partial<Rule>): Rule => ({ level: "critical", recipient_roles: [], recipient_profile_ids: [], channels: ["in_app"], is_active: true, ...o });

eq("assignees + assigned_pm on a task", resolveRecipients(rule({ recipient_roles: ["assignees", "assigned_pm"] }), { projectId: "P", assignees: ["dev1"] }, dir), ["dev1", "pm1"]);
eq("project_owner_pm is the owner only", resolveRecipients(rule({ recipient_roles: ["project_owner_pm"] }), { projectId: "P", assignees: [] }, dir), ["own"]);
eq("all_pm and all_developers", resolveRecipients(rule({ recipient_roles: ["all_pm", "all_developers"] }), { projectId: null, assignees: [] }, dir), ["dev1", "dev2", "pm1", "pm2"]);
eq("named people are added", resolveRecipients(rule({ recipient_profile_ids: ["jun"] }), { projectId: null, assignees: [] }, dir), ["jun"]);
eq("duplicates collapse", resolveRecipients(rule({ recipient_roles: ["assignees", "all_pm"], recipient_profile_ids: ["pm1"] }), { projectId: null, assignees: ["pm1"] }, dir), ["pm1", "pm2"]);
eq("ticket (no project): assigned_pm and project_owner_pm reach nobody", resolveRecipients(rule({ recipient_roles: ["assigned_pm", "project_owner_pm"] }), { projectId: null, assignees: ["staff1"] }, dir), []);
eq("ticket: assignees = staff thread authors", resolveRecipients(rule({ recipient_roles: ["assignees"] }), { projectId: null, assignees: ["staff1"] }, dir), ["staff1"]);
eq("an inactive rule reaches nobody", resolveRecipients(rule({ is_active: false, recipient_roles: ["all_pm"] }), { projectId: null, assignees: [] }, dir), []);
eq("a missing rule reaches nobody", resolveRecipients(undefined, { projectId: null, assignees: [] }, dir), []);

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
